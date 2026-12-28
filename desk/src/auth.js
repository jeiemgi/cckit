// Who is calling. Two kinds of caller:
//   agent  - `Authorization: Bearer dsk_<random>`; only the SHA-256 of the token is stored. Or an MCP sign-in
//            access token, `dsa_<random>` (src/oauth.js): an agent named after the client, with the person
//            who approved it recorded as `person`.
//   person - `Authorization: Bearer <OIDC ID token>`, RS256 or ES256, checked against the issuer's JWKS.

import { HttpError } from './http.js';
import { ROLES } from './roles.js';

// Loaded on demand to keep the module graph acyclic: oauth.js imports sha256Hex from here.
const oauthAgent = async (env, deps, token) => (await import('./oauth.js')).agentFromAccessToken(env, deps, token);

const SKEW_SECONDS = 60;
const JWKS_TTL_MS = 10 * 60 * 1000;
const JWKS_REFETCH_MIN_MS = 30 * 1000;

const encoder = new TextEncoder();
const jwksCache = new Map(); // url -> { keys, at }

export const clearJwksCache = () => jwksCache.clear();

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64urlToBytes(value) {
  const pad = '='.repeat((4 - (value.length % 4)) % 4);
  const bin = atob(value.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const b64urlToJson = (value) => JSON.parse(new TextDecoder().decode(b64urlToBytes(value)));

async function loadJwks(url, deps, force) {
  const now = deps.now().getTime();
  const hit = jwksCache.get(url);
  if (hit && !force && now - hit.at < JWKS_TTL_MS) return hit.keys;
  if (hit && force && now - hit.at < JWKS_REFETCH_MIN_MS) return hit.keys;
  const res = await deps.fetch(url);
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
  const body = await res.json();
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(url, { keys, at: now });
  return keys;
}

// The issuer's discovery document, cached like the JWKS. Returns the two endpoints sign-in needs.
export async function oidcEndpoints(env, deps) {
  const issuer = env.OIDC_ISSUER;
  const key = `discovery:${issuer}`;
  const now = deps.now().getTime();
  const hit = jwksCache.get(key);
  if (hit && now - hit.at < JWKS_TTL_MS) return hit.keys;
  let base = issuer;
  while (base.endsWith('/')) base = base.slice(0, -1);
  const res = await deps.fetch(`${base}/.well-known/openid-configuration`);
  if (!res.ok) throw new HttpError(502, `issuer discovery failed: ${res.status}`);
  const doc = await res.json();
  const https = (u) => typeof u === 'string' && u.startsWith('https://');
  if (doc.issuer !== issuer || !https(doc.authorization_endpoint) || !https(doc.token_endpoint)) {
    throw new HttpError(502, 'issuer discovery document is not usable');
  }
  const endpoints = { authorization_endpoint: doc.authorization_endpoint, token_endpoint: doc.token_endpoint };
  // Optional: without it, sign-out ends only the desk's own session.
  if (https(doc.end_session_endpoint)) endpoints.end_session_endpoint = doc.end_session_endpoint;
  jwksCache.set(key, { keys: endpoints, at: now });
  return endpoints;
}

const ALGS = {
  RS256: {
    kty: 'RSA',
    import: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    verify: { name: 'RSASSA-PKCS1-v1_5' },
    jwk: (k) => ({ kty: 'RSA', n: k.n, e: k.e, ext: true }),
  },
  ES256: {
    kty: 'EC',
    import: { name: 'ECDSA', namedCurve: 'P-256' },
    verify: { name: 'ECDSA', hash: 'SHA-256' },
    jwk: (k) => ({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y, ext: true }),
  },
};

function pickKey(keys, header, alg) {
  const candidates = keys.filter(
    (k) => k.kty === alg.kty && (!k.use || k.use === 'sig') && (!k.alg || k.alg === header.alg),
  );
  if (header.kid) return candidates.find((k) => k.kid === header.kid);
  return candidates.length === 1 ? candidates[0] : undefined;
}

const unauthorized = (why) => new HttpError(401, `invalid token: ${why}`);

// Verifies the signature and the registered claims. Returns the claims.
export async function verifyIdToken(token, env, deps) {
  if (!env.OIDC_ISSUER || !env.OIDC_AUDIENCE || !env.OIDC_JWKS_URL) {
    throw unauthorized('sign-in is not configured on this desk');
  }
  const parts = token.split('.');
  if (parts.length !== 3) throw unauthorized('not a JWT');
  let header;
  let claims;
  try {
    header = b64urlToJson(parts[0]);
    claims = b64urlToJson(parts[1]);
  } catch {
    throw unauthorized('not a JWT');
  }
  const alg = Object.hasOwn(ALGS, header.alg) ? ALGS[header.alg] : null;
  if (!alg) throw unauthorized('unsupported algorithm');

  let jwk;
  let signature;
  try {
    let keys = await loadJwks(env.OIDC_JWKS_URL, deps, false);
    jwk = pickKey(keys, header, alg);
    if (!jwk) {
      keys = await loadJwks(env.OIDC_JWKS_URL, deps, true);
      jwk = pickKey(keys, header, alg);
    }
    signature = b64urlToBytes(parts[2]);
  } catch {
    throw unauthorized('signing keys unavailable');
  }
  if (!jwk) throw unauthorized('unknown signing key');

  let valid = false;
  try {
    const key = await crypto.subtle.importKey('jwk', alg.jwk(jwk), alg.import, false, ['verify']);
    valid = await crypto.subtle.verify(alg.verify, key, signature, encoder.encode(`${parts[0]}.${parts[1]}`));
  } catch {
    valid = false;
  }
  if (!valid) throw unauthorized('bad signature');

  const now = Math.floor(deps.now().getTime() / 1000);
  if (claims.iss !== env.OIDC_ISSUER) throw unauthorized('wrong issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(env.OIDC_AUDIENCE)) throw unauthorized('wrong audience');
  if (typeof claims.exp !== 'number' || claims.exp + SKEW_SECONDS < now) throw unauthorized('expired');
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf - SKEW_SECONDS > now)) {
    throw unauthorized('not yet valid');
  }
  return claims;
}

// Returns { type: 'agent', id, name, desk?, person? } or { type: 'person', id, role }. `desk` is a hand-minted token's own desk.
export async function authenticate(request, env, deps) {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
  if (!match) throw new HttpError(401, 'missing bearer token');
  const token = match[1];

  if (token.startsWith('dsk_')) {
    const hash = await sha256Hex(token);
    const row = await env.DB.prepare(
      'SELECT id, name, desk_id FROM agent_tokens WHERE token_sha256 = ? AND revoked_at IS NULL',
    )
      .bind(hash)
      .first();
    if (!row) throw new HttpError(401, 'unknown or revoked agent token');
    return { type: 'agent', id: row.id, name: row.name, desk: row.desk_id || 'main' };
  }
  if (token.startsWith('dsa_')) {
    const agent = await oauthAgent(env, deps, token);
    if (!agent) throw new HttpError(401, 'unknown, expired or revoked access token');
    return agent;
  }

  const claims = await verifyIdToken(token, env, deps);
  const role = claims[env.OIDC_ROLE_CLAIM || 'desk_role'];
  if (!ROLES.includes(role)) throw new HttpError(403, 'the token carries no desk role');
  const id = String(claims.email || claims.sub || '');
  if (!id) throw unauthorized('no subject');
  return { type: 'person', id, role };
}

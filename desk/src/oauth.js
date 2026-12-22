// MCP sign-in: the desk is the OAuth 2.1 authorization server for its own /mcp endpoint (MCP authorization,
// RFC 9728 resource metadata, RFC 8414 server metadata, RFC 7591 dynamic registration, PKCE S256 only).
// A person approves a client on the desk page with their desk session; the token the client gets acts as an
// agent named after the client, with the person recorded. It never answers cards (roles.js).
//
// Tokens: access `dsa_<random>` for 1 hour, refresh `dsr_<random>` for 30 days, rotated on every refresh.
// Codes live 10 minutes and work once. Only SHA-256 hashes are stored.

import { sha256Hex } from './auth.js';
import { HttpError, json } from './http.js';
import { b64url, randomToken } from './session.js';

export const ACCESS_SECONDS = 60 * 60;
export const REFRESH_SECONDS = 30 * 24 * 60 * 60;
export const CODE_SECONDS = 10 * 60;
const MAX_CLIENTS = 1000;
const MAX_REDIRECTS = 5;
const MAX_NAME = 64;
const MAX_FORM_BYTES = 16 * 1024;

export const ACCESS_PREFIX = 'dsa_';
const REFRESH_PREFIX = 'dsr_';

const iso = (deps, plusSeconds = 0) => new Date(deps.now().getTime() + plusSeconds * 1000).toISOString();

// Open to any origin: these routes read no cookie, so a browser-based client may call them.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version',
};
const withCors = (res) => {
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
  res.headers.set('cache-control', 'no-store');
  return res;
};

// RFC 6749 errors: {error, error_description}.
const oauthError = (status, error, description) => withCors(json({ error, error_description: description }, status));

export const resourceUrl = (origin) => `${origin}/mcp`;
export const resourceMetadataUrl = (origin) => `${origin}/.well-known/oauth-protected-resource`;

// The header a 401 from /mcp carries, so a client finds the metadata and starts sign-in.
export const wwwAuthenticate = (origin) => `Bearer resource_metadata="${resourceMetadataUrl(origin)}"`;

export const isOauthApiPath = (pathname) =>
  pathname === '/oauth/register' ||
  pathname === '/oauth/token' ||
  pathname.startsWith('/.well-known/oauth-protected-resource') ||
  pathname.startsWith('/.well-known/oauth-authorization-server');

function protectedResource(origin) {
  return {
    resource: resourceUrl(origin),
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    resource_name: 'Review desk',
  };
}

function serverMetadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['desk'],
  };
}

// A redirect URI a client may register: https, or http on this machine only (native and CLI clients).
function redirectOk(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

async function register(request, env, deps) {
  let data;
  try {
    const text = await request.text();
    if (text.length > MAX_FORM_BYTES) return oauthError(413, 'invalid_client_metadata', 'request body too large');
    data = JSON.parse(text);
  } catch {
    return oauthError(400, 'invalid_client_metadata', 'body must be JSON');
  }
  const uris = data?.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECTS || !uris.every(redirectOk)) {
    return oauthError(400, 'invalid_redirect_uri', `redirect_uris: 1 to ${MAX_REDIRECTS} https URLs, or http on localhost`);
  }
  const method = data.token_endpoint_auth_method ?? 'none';
  if (method !== 'none') return oauthError(400, 'invalid_client_metadata', 'token_endpoint_auth_method must be none');
  const grants = data.grant_types ?? ['authorization_code', 'refresh_token'];
  if (!Array.isArray(grants) || !grants.every((g) => g === 'authorization_code' || g === 'refresh_token')) {
    return oauthError(400, 'invalid_client_metadata', 'grant_types: authorization_code and refresh_token only');
  }
  let name = typeof data.client_name === 'string' ? data.client_name.trim() : '';
  name = name.replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, MAX_NAME) || 'MCP client';

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_clients').first();
  if (count.n >= MAX_CLIENTS) return oauthError(429, 'temporarily_unavailable', 'too many registered clients');

  const id = `dsc_${randomToken(16)}`;
  const createdAt = iso(deps);
  await env.DB.prepare('INSERT INTO oauth_clients (id, name, redirect_uris_json, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, name, JSON.stringify(uris), createdAt)
    .run();
  return withCors(
    json(
      {
        client_id: id,
        client_id_issued_at: Math.floor(new Date(createdAt).getTime() / 1000),
        client_name: name,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      201,
    ),
  );
}

export async function loadClient(env, id) {
  if (typeof id !== 'string' || id.length > 100) return null;
  const row = await env.DB.prepare('SELECT * FROM oauth_clients WHERE id = ?').bind(id).first();
  return row ? { ...row, redirect_uris: JSON.parse(row.redirect_uris_json) } : null;
}

// Checks an authorization request. Errors that must not go back to the redirect URI (unknown client, a
// redirect URI not registered) throw an HttpError for the page; the rest are returned as `error` so the
// caller redirects with them.
export async function checkAuthorize(params, env, origin) {
  const client = await loadClient(env, params.get('client_id'));
  if (!client) throw new HttpError(400, 'unknown client');
  const redirectUri = params.get('redirect_uri');
  if (!redirectUri || !client.redirect_uris.includes(redirectUri)) throw new HttpError(400, 'redirect_uri is not registered for this client');
  const state = params.get('state');
  const fail = (error, description) => ({ client, redirectUri, state, error, description });
  if (params.get('response_type') !== 'code') return fail('unsupported_response_type', 'response_type must be code');
  const challenge = params.get('code_challenge');
  if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || params.get('code_challenge_method') !== 'S256') {
    return fail('invalid_request', 'PKCE with S256 is required');
  }
  const resource = params.get('resource');
  if (resource && resource.replace(/\/$/, '') !== resourceUrl(origin)) return fail('invalid_target', 'unknown resource');
  return { client, redirectUri, state, challenge };
}

export function redirectWith(redirectUri, values) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(values)) if (v !== null && v !== undefined) url.searchParams.set(k, v);
  return url.toString();
}

// Stores a one-time code for an approved request and returns it.
export async function issueCode(env, deps, { client, redirectUri, challenge }, personId, personRole = null) {
  const code = randomToken(32);
  await env.DB.prepare(
    'INSERT INTO oauth_codes (code_sha256, client_id, person_id, redirect_uri, code_challenge, expires_at, person_role) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(await sha256Hex(code), client.id, personId, redirectUri, challenge, iso(deps, CODE_SECONDS), personRole)
    .run();
  return code;
}

async function newTokens() {
  const access = `${ACCESS_PREFIX}${randomToken(32)}`;
  const refresh = `${REFRESH_PREFIX}${randomToken(32)}`;
  return { access, refresh, accessHash: await sha256Hex(access), refreshHash: await sha256Hex(refresh) };
}

const tokenResponse = (t) =>
  withCors(json({ access_token: t.access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: t.refresh, scope: 'desk' }));

async function readTokenForm(request) {
  const text = await request.text();
  if (text.length > MAX_FORM_BYTES) throw new HttpError(413, 'request body too large');
  return new URLSearchParams(text);
}

// A sign-in that is tried again registers a new client each time, so the person's Agents page filled with
// copies of one app. The new grant replaces the person's open grants of the same client, and those of another
// client with the same name that were never used. A used grant of the same app stays: a second machine.
async function replaceRetries(env, now, grantId, clientId, personId) {
  await env.DB.prepare(
    `UPDATE oauth_grants SET revoked_at = ?
      WHERE person_id = ? AND id <> ? AND revoked_at IS NULL
        AND (client_id = ?
             OR (last_used_at IS NULL
                 AND client_id IN (SELECT id FROM oauth_clients WHERE name = (SELECT name FROM oauth_clients WHERE id = ?))))`,
  )
    .bind(now, personId, grantId, clientId, clientId)
    .run();
}

async function token(request, env, deps) {
  let form;
  try {
    form = await readTokenForm(request);
  } catch {
    return oauthError(400, 'invalid_request', 'body must be a form');
  }
  const grant = form.get('grant_type');
  const clientId = form.get('client_id');
  const now = iso(deps);

  if (grant === 'authorization_code') {
    const code = form.get('code');
    const verifier = form.get('code_verifier');
    if (!code || !verifier || !clientId) return oauthError(400, 'invalid_request', 'code, code_verifier and client_id are required');
    const hash = await sha256Hex(code);
    const row = await env.DB.prepare('SELECT * FROM oauth_codes WHERE code_sha256 = ?').bind(hash).first();
    if (!row || row.used_at || row.expires_at <= now || row.client_id !== clientId || row.redirect_uri !== form.get('redirect_uri')) {
      return oauthError(400, 'invalid_grant', 'the code is unknown, used, expired or for another client');
    }
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    if (challenge !== row.code_challenge) return oauthError(400, 'invalid_grant', 'code_verifier does not match');
    const used = await env.DB.prepare('UPDATE oauth_codes SET used_at = ? WHERE code_sha256 = ? AND used_at IS NULL').bind(now, hash).run();
    if (!used.meta || used.meta.changes !== 1) return oauthError(400, 'invalid_grant', 'the code was already used');
    const t = await newTokens();
    const grantId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO oauth_grants (id, client_id, person_id, access_sha256, access_expires_at, refresh_sha256, refresh_expires_at, created_at, person_role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(grantId, row.client_id, row.person_id, t.accessHash, iso(deps, ACCESS_SECONDS), t.refreshHash, iso(deps, REFRESH_SECONDS), now, row.person_role)
      .run();
    await replaceRetries(env, now, grantId, row.client_id, row.person_id);
    return tokenResponse(t);
  }

  if (grant === 'refresh_token') {
    const refresh = form.get('refresh_token');
    if (!refresh || !clientId) return oauthError(400, 'invalid_request', 'refresh_token and client_id are required');
    const hash = await sha256Hex(refresh);
    const row = await env.DB.prepare('SELECT * FROM oauth_grants WHERE refresh_sha256 = ?').bind(hash).first();
    if (!row || row.revoked_at || row.refresh_expires_at <= now || row.client_id !== clientId) {
      return oauthError(400, 'invalid_grant', 'the refresh token is unknown, revoked, expired or for another client');
    }
    const t = await newTokens();
    const done = await env.DB.prepare(
      `UPDATE oauth_grants SET access_sha256 = ?, access_expires_at = ?, refresh_sha256 = ?, refresh_expires_at = ?
        WHERE id = ? AND refresh_sha256 = ? AND revoked_at IS NULL`,
    )
      .bind(t.accessHash, iso(deps, ACCESS_SECONDS), t.refreshHash, iso(deps, REFRESH_SECONDS), row.id, hash)
      .run();
    if (!done.meta || done.meta.changes !== 1) return oauthError(400, 'invalid_grant', 'the refresh token was already used');
    return tokenResponse(t);
  }

  return oauthError(400, 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token');
}

// The routes that need no session: metadata, registration, token.
export async function handleOauthApi(request, env, deps) {
  const url = new URL(request.url);
  const { pathname } = url;
  if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }));
  if (pathname.startsWith('/.well-known/oauth-protected-resource') && request.method === 'GET') {
    return withCors(json(protectedResource(url.origin)));
  }
  if (pathname.startsWith('/.well-known/oauth-authorization-server') && request.method === 'GET') {
    return withCors(json(serverMetadata(url.origin)));
  }
  if (pathname === '/oauth/register' && request.method === 'POST') return register(request, env, deps);
  if (pathname === '/oauth/token' && request.method === 'POST') return token(request, env, deps);
  return oauthError(405, 'invalid_request', 'method not allowed');
}

// The agent an access token acts as, or null. Records when the grant was last used, at most once a minute.
export async function agentFromAccessToken(env, deps, accessToken) {
  const hash = await sha256Hex(accessToken);
  const row = await env.DB.prepare(
    `SELECT g.id, g.person_id, g.person_role, g.access_expires_at, g.revoked_at, g.last_used_at, c.id AS client_id, c.name
       FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id
      WHERE g.access_sha256 = ?`,
  )
    .bind(hash)
    .first();
  const now = iso(deps);
  if (!row || row.revoked_at || row.access_expires_at <= now) return null;
  if (!row.last_used_at || deps.now().getTime() - new Date(row.last_used_at).getTime() > 60 * 1000) {
    await env.DB.prepare('UPDATE oauth_grants SET last_used_at = ? WHERE id = ?').bind(now, row.id).run();
  }
  // The person is part of the name: cards are owned by name, so a client cannot take the name of a hand-minted
  // token, or of the same client approved by someone else, and close their cards.
  // `personRole` is what the person could do when they approved the client; it lists their pending cards
  // (drafts.js). It never lets the token answer: the person confirms on the desk with their own session.
  return {
    type: 'agent', id: row.client_id, name: `${row.name} (${row.person_id})`, client: row.name,
    person: row.person_id, personRole: row.person_role, grant: row.id,
  };
}

// A person's approved clients, newest first, for the connections page.
export async function grantsOf(env, personId) {
  const { results } = await env.DB.prepare(
    `SELECT g.id, g.created_at, g.last_used_at, g.revoked_at, g.refresh_expires_at, c.name
       FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id
      WHERE g.person_id = ? ORDER BY g.created_at DESC LIMIT 100`,
  )
    .bind(personId)
    .all();
  return results;
}

export async function revokeGrant(env, deps, personId, grantId) {
  const res = await env.DB.prepare('UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND person_id = ? AND revoked_at IS NULL')
    .bind(iso(deps), grantId, personId)
    .run();
  return res.meta && res.meta.changes === 1;
}

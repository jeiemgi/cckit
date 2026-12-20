// Shared test setup: a desk over an in-memory database, signed ID tokens, a JWKS stub.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { clearJwksCache } from '../src/auth.js';
import { createHandler } from '../src/index.js';
import { createD1 } from './d1-sqlite.mjs';

export const ISSUER = 'https://login.example.com/';
export const AUDIENCE = 'review-desk';
export const JWKS_URL = 'https://login.example.com/jwks.json';
export const TOKEN_URL = 'https://login.example.com/token';
export const AUTHORIZE_URL = 'https://login.example.com/authorize';
export const DISCOVERY_URL = 'https://login.example.com/.well-known/openid-configuration';
export const NOTICE_SECRET = 'example-notice-hmac-key';

const b64url = (data) => Buffer.from(data).toString('base64url');
const enc = (obj) => b64url(JSON.stringify(obj));

export async function makeKey(alg, kid) {
  const params =
    alg === 'RS256'
      ? { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
      : { name: 'ECDSA', namedCurve: 'P-256' };
  const pair = await crypto.subtle.generateKey(params, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid, use: 'sig', alg };
  return { alg, kid, privateKey: pair.privateKey, jwk };
}

export async function signJwt(key, claims, headerOverrides = {}) {
  const header = enc({ alg: key.alg, typ: 'JWT', kid: key.kid, ...headerOverrides });
  const payload = enc(claims);
  const algo = key.alg === 'RS256' ? { name: 'RSASSA-PKCS1-v1_5' } : { name: 'ECDSA', hash: 'SHA-256' };
  const sig = await crypto.subtle.sign(algo, key.privateKey, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(new Uint8Array(sig))}`;
}

// The vendored htmx file, injected the way src/worker.js injects it (Wrangler's Text import is not available in Node).
export const HTMX_PATH = new URL('../vendor/htmx.min.js', import.meta.url);
export const HTMX_TEXT = readFileSync(HTMX_PATH, 'utf8');

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// A desk with one RS256 key and one ES256 key published, and a clock tests can move.
export async function makeDesk({ callbackFetch } = {}) {
  clearJwksCache();
  const db = createD1();
  const rsa = await makeKey('RS256', 'rsa-1');
  const ec = await makeKey('ES256', 'ec-1');
  const clock = { t: Date.UTC(2026, 11, 1, 12, 0, 0) };
  const calls = [];
  const issuer = { nextIdToken: null, tokenRequests: [], tokenStatus: 200 };
  const fetchStub = async (url, init) => {
    if (url === JWKS_URL) {
      return new Response(JSON.stringify({ keys: [rsa.jwk, ec.jwk] }), { status: 200 });
    }
    if (url === DISCOVERY_URL) {
      return new Response(JSON.stringify({ issuer: ISSUER, authorization_endpoint: AUTHORIZE_URL, token_endpoint: TOKEN_URL }));
    }
    if (url === TOKEN_URL) {
      issuer.tokenRequests.push(new URLSearchParams(init.body));
      return new Response(JSON.stringify({ id_token: issuer.nextIdToken }), { status: issuer.tokenStatus });
    }
    calls.push({ url, init });
    if (callbackFetch) return callbackFetch(url, init);
    return new Response('ok', { status: 200 });
  };
  const handler = createHandler({ fetch: fetchStub, now: () => new Date(clock.t), htmx: HTMX_TEXT });
  const env = {
    DB: db,
    OIDC_ISSUER: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: JWKS_URL,
    OIDC_ROLE_CLAIM: 'desk_role',
    OIDC_CLIENT_ID: 'desk-client',
    OIDC_CLIENT_SECRET: 'example-client-secret',
    SESSION_SECRET: 'example-session-secret-key',
    NOTICE_SECRET,
  };
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const settle = async () => {
    await Promise.all(pending.splice(0));
  };

  const nowSec = () => Math.floor(clock.t / 1000);
  const personToken = (role, extra = {}, key = rsa) =>
    signJwt(key, {
      iss: ISSUER, aud: AUDIENCE, sub: `sub-${role}`, email: `${role}@example.com`,
      iat: nowSec(), exp: nowSec() + 3600, desk_role: role, ...extra,
    });

  async function agentToken(name = 'agent-a') {
    const token = `dsk_${crypto.randomUUID().replaceAll('-', '')}`;
    await db
      .prepare('INSERT INTO agent_tokens (id, name, token_sha256, created_at) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), name, sha256(token), new Date(clock.t).toISOString())
      .run();
    return token;
  }

  async function call(method, path, { token, body } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await handler.fetch(
      new Request(`https://desk.example.com${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      ctx,
    );
    return { status: res.status, body: await res.json() };
  }

  return { issuer, db, env, handler, ctx, rsa, ec, clock, calls, settle, personToken, agentToken, call, nowSec };
}

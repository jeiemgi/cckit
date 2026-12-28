// Shared test setup: a desk over an in-memory database, signed ID tokens, a JWKS stub.
import { DESK_THEMES } from '../src/desk-theme.js';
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
export const END_SESSION_URL = 'https://login.example.com/logout';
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

// The annotate script and its helpers, injected the way src/worker.js injects them.
export const ANNOTATE_PATH = new URL('../static/annotate.js', import.meta.url);
export const ANNOTATE_CORE_PATH = new URL('../static/annotate-core.js', import.meta.url);
export const ANNOTATE_TEXT = readFileSync(ANNOTATE_PATH, 'utf8');
export const ANNOTATE_CORE_TEXT = readFileSync(ANNOTATE_CORE_PATH, 'utf8');
export const THEME_PATH = new URL('../static/theme.js', import.meta.url);
export const THEME_TEXT = readFileSync(THEME_PATH, 'utf8');
export const REFRESH_PATH = new URL('../static/refresh.js', import.meta.url);
export const REFRESH_TEXT = readFileSync(REFRESH_PATH, 'utf8');

export const LIVE_PATH = new URL('../static/live.js', import.meta.url);
export const LIVE_TEXT = readFileSync(LIVE_PATH, 'utf8');

export const DAISYUI_DIR = new URL('../static/vendor/daisyui/', import.meta.url);
export const DAISYUI_NAMES = ['themes', 'button', 'badge', 'alert', 'textarea', 'radio', 'tab', 'card', 'navbar', 'dock', 'menu', 'collapse', 'list', 'fieldset', 'label', 'input', 'select', 'checkbox', 'toggle', 'loading', 'divider', 'status', 'link', 'skeleton', 'dropdown'];
const DAISYUI_FILES = DAISYUI_NAMES.map((n) => readFileSync(new URL(`${n}.css`, DAISYUI_DIR), 'utf8'));
export const DAISYUI_TEXT = [DAISYUI_FILES[0], DESK_THEMES, ...DAISYUI_FILES.slice(1)].join('\n');
export const OFFLINE_TEXT = readFileSync(new URL('../static/offline.js', import.meta.url), 'utf8');
export const ICONS = Object.fromEntries([180, 512].map((s) => [s, readFileSync(new URL(`../static/icons/icon-${s}.png`, import.meta.url))]));
export const COPY_PATH = new URL('../static/copy.js', import.meta.url);
export const COPY_TEXT = readFileSync(COPY_PATH, 'utf8');
export const ATTACH_TEXT = readFileSync(new URL('../static/attach.js', import.meta.url), 'utf8');
export const PROTO_NOTES_TEXT = readFileSync(new URL('../static/proto-notes.js', import.meta.url), 'utf8');
export const APP_JS = readFileSync(new URL('../static/app.js', import.meta.url), 'utf8');
export const APP_MODE = readFileSync(new URL('../static/app-mode.js', import.meta.url), 'utf8');
export const APP_CSS = readFileSync(new URL('../static/app.css', import.meta.url), 'utf8');
export const PROTO_PINS_TEXT = readFileSync(new URL('../static/proto-pins.js', import.meta.url), 'utf8');

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// An in-memory R2 bucket: the calls the desk makes (put, head, get, delete one or many keys).
export function fakeR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, body, opts = {}) {
      objects.set(key, { bytes: new Uint8Array(body), opts });
    },
    async head(key) {
      return objects.has(key) ? { key } : null;
    },
    async get(key) {
      const o = objects.get(key);
      if (!o) return null;
      return {
        body: new Blob([o.bytes]).stream(),
        arrayBuffer: async () => o.bytes.buffer.slice(o.bytes.byteOffset, o.bytes.byteOffset + o.bytes.byteLength),
        httpMetadata: o.opts.httpMetadata,
      };
    },
    async list({ prefix = '' } = {}) {
      const found = [...objects].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
      return { objects: found.map(([key, o]) => ({ key, size: o.bytes.length, etag: sha256(Buffer.from(o.bytes)) })), truncated: false };
    },
    async delete(keys) {
      for (const k of [].concat(keys)) objects.delete(k);
    },
  };
}

// Smallest valid-enough headers for each type: what the desk reads, then zero padding.
const pad = (bytes, to = 64) => Uint8Array.from([...bytes, ...new Array(Math.max(0, to - bytes.length)).fill(0)]);
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n) => [(n >>> 8) & 255, n & 255];
const le16 = (n) => [n & 255, (n >>> 8) & 255];
const le24 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const tag = (s) => [...s].map((c) => c.charCodeAt(0));

export const png = (w, h) =>
  pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...tag('IHDR'), ...be32(w), ...be32(h), 8, 2, 0, 0, 0]);
export const jpeg = (w, h) =>
  pad([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...tag('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, 0x00, 0x11, 8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
  ]);
export const webpLossy = (w, h) =>
  pad([...tag('RIFF'), 0, 0, 0, 0, ...tag('WEBP'), ...tag('VP8 '), 0, 0, 0, 0, 0x10, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h)]);
export const webpLossless = (w, h) => {
  const bits = ((w - 1) | ((h - 1) << 14)) >>> 0;
  return pad([...tag('RIFF'), 0, 0, 0, 0, ...tag('WEBP'), ...tag('VP8L'), 0, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
};
export const webpExtended = (w, h) =>
  pad([...tag('RIFF'), 0, 0, 0, 0, ...tag('WEBP'), ...tag('VP8X'), 10, 0, 0, 0, 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

// A desk with one RS256 key and one ES256 key published, and a clock tests can move.
export async function makeDesk({ callbackFetch, makeExecutor, loader, sleep } = {}) {
  clearJwksCache();
  const db = createD1();
  const rsa = await makeKey('RS256', 'rsa-1');
  const ec = await makeKey('ES256', 'ec-1');
  const clock = { t: Date.UTC(2026, 11, 1, 12, 0, 0) };
  const calls = [];
  const issuer = { nextIdToken: null, tokenRequests: [], tokenStatus: 200, endSession: false };
  const fetchStub = async (url, init) => {
    if (url === JWKS_URL) {
      return new Response(JSON.stringify({ keys: [rsa.jwk, ec.jwk] }), { status: 200 });
    }
    if (url === DISCOVERY_URL) {
      return new Response(JSON.stringify({
        issuer: ISSUER, authorization_endpoint: AUTHORIZE_URL, token_endpoint: TOKEN_URL,
        ...(issuer.endSession ? { end_session_endpoint: END_SESSION_URL } : {}),
      }));
    }
    if (url === TOKEN_URL) {
      issuer.tokenRequests.push(new URLSearchParams(init.body));
      return new Response(JSON.stringify({ id_token: issuer.nextIdToken }), { status: issuer.tokenStatus });
    }
    calls.push({ url, init });
    if (callbackFetch) return callbackFetch(url, init);
    return new Response('ok', { status: 200 });
  };
  const handler = createHandler({ fetch: fetchStub, now: () => new Date(clock.t), htmx: HTMX_TEXT, annotate: ANNOTATE_TEXT, annotateCore: ANNOTATE_CORE_TEXT, theme: THEME_TEXT, refresh: REFRESH_TEXT, live: LIVE_TEXT, copyScript: COPY_TEXT, attach: ATTACH_TEXT, offline: OFFLINE_TEXT, protoNotes: PROTO_NOTES_TEXT, protoPins: PROTO_PINS_TEXT, appJs: APP_JS, appMode: APP_MODE, appCss: APP_CSS, icons: ICONS, daisyui: DAISYUI_TEXT, makeExecutor, ...(sleep ? { sleep } : {}) });
  const env = {
    DB: db,
    IMAGES: fakeR2(),
    OIDC_ISSUER: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: JWKS_URL,
    OIDC_ROLE_CLAIM: 'desk_role',
    OIDC_CLIENT_ID: 'desk-client',
    OIDC_CLIENT_SECRET: 'example-client-secret',
    SESSION_SECRET: 'example-session-secret-key',
    NOTICE_SECRET,
    ...(loader ? { LOADER: loader } : {}),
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

  // POST raw bytes to /api/cards/:id/images.
  async function upload(cardId, bytes, { token, type = 'image/png', item = null } = {}) {
    const headers = { 'content-type': type };
    if (token) headers.authorization = `Bearer ${token}`;
    const query = item === null ? '' : `?item=${encodeURIComponent(item)}`;
    const res = await handler.fetch(
      new Request(`https://desk.example.com/api/cards/${cardId}/images${query}`, { method: 'POST', headers, body: bytes }),
      env,
      ctx,
    );
    return { status: res.status, body: await res.json() };
  }

  // GET any path with a bearer token; returns the Response and its bytes.
  async function get(path, { token } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await handler.fetch(new Request(`https://desk.example.com${path}`, { headers }), env, ctx);
    return { res, status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  return { issuer, db, env, handler, ctx, rsa, ec, clock, calls, settle, personToken, agentToken, call, upload, get, nowSec };
}

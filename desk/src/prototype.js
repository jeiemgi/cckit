// Interactive prototypes on cards: static files an agent uploads to R2 and a person tries inside the card.
// The files are untrusted code, so they are served only by PROTO_HOST, a second hostname of this Worker, and
// only under a sandbox CSP. The session cookie is host-only on the desk host and never reaches that host, and
// the sandbox gives the page an opaque origin even there.

import { HttpError } from './http.js';
import { loadCard } from './answers.js';

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_CARD_BYTES = 5 * 1024 * 1024;
export const MAX_FILES = 60;
const MAX_PATH = 200;
const PATH_CHARS = /^[a-zA-Z0-9._/-]+$/;
const CARD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HOST = /^[a-z0-9.-]+(:\d+)?$/;
export const NOT_CONFIGURED = 'prototypes are not enabled on this desk: the PROTO_HOST and DESK_ORIGIN vars must both be set';

const TYPES = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
};

export const validPath = (path) =>
  typeof path === 'string' &&
  path.length <= MAX_PATH &&
  PATH_CHARS.test(path) &&
  !path.includes('..') &&
  path.split('/').every((part) => part !== '' && part !== '.');

const originOf = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
};

// PROTO_HOST as a bare host, or null when unset, malformed, or the desk's own host.
export function protoHost(env) {
  const host = String(env.PROTO_HOST || '').toLowerCase();
  if (!HOST.test(host) || originOf(env.DESK_ORIGIN)?.host === host) return null;
  return host;
}

// What prototypes need to work: the host that serves them and the one origin that may frame them.
export function protoConfig(env) {
  const host = protoHost(env);
  const desk = originOf(env.DESK_ORIGIN);
  return host && desk ? { host, deskOrigin: desk.origin } : null;
}

// Whether a request came in on the prototype host. A trailing dot names the same host.
export const isProtoRequest = (url, env) => {
  const host = protoHost(env);
  return host !== null && url.host.replace(/\.(?=:\d+$|$)/, '') === host;
};

const prefix = (cardId) => `proto/${cardId}/`;
const fileUrl = (config, cardId) => `https://${config.host}/${cardId}/index.html`;

async function listFiles(bucket, cardId) {
  const files = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix: prefix(cardId), cursor });
    for (const o of page.objects) files.push({ path: o.key.slice(prefix(cardId).length), size: o.size, etag: o.etag, key: o.key });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return files;
}

// The frame address of a card's prototype, or null when it has no index.html or prototypes are off.
export async function prototypeUrl(env, cardId) {
  const config = protoConfig(env);
  if (!config || !env.IMAGES) return null;
  return (await env.IMAGES.head(`${prefix(cardId)}index.html`)) ? fileUrl(config, cardId) : null;
}

// Changes when a file of the card's prototype is added, replaced or removed; empty without prototypes.
export async function prototypeStamp(env, cardId) {
  if (!protoConfig(env) || !env.IMAGES) return [];
  return (await listFiles(env.IMAGES, cardId)).map((f) => [f.path, f.size, f.etag]);
}

// The `prototype` field of GET /api/cards/:id: {url, files}, or null.
export async function describePrototype(env, cardId) {
  const url = await prototypeUrl(env, cardId);
  if (!url) return null;
  return { url, files: (await listFiles(env.IMAGES, cardId)).map((f) => f.path) };
}

// Writes are for the agent that made the card, while it is not closed.
async function writableCard(cardId, env, who) {
  if (!protoConfig(env)) throw new HttpError(404, NOT_CONFIGURED);
  if (!env.IMAGES) throw new HttpError(503, 'file storage is not configured');
  const card = await loadCard(env.DB, cardId);
  if (who.type !== 'agent' || card.created_by_kind !== 'agent' || card.created_by !== who.name) {
    throw new HttpError(403, 'only the agent that created this card may change its prototype');
  }
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  return card;
}

// Reads a request body, refusing it as soon as it passes `max` bytes.
async function readCapped(request, max) {
  const tooBig = () => new HttpError(413, 'a prototype file is at most 1 MB');
  if (Number(request.headers.get('content-length') || 0) > max) throw tooBig();
  if (!request.body) return new Uint8Array(0);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > max) throw tooBig();
    chunks.push(chunk);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

// PUT /api/cards/:id/prototype/<path>. The limits are checked against a listing, so uploads that run at the
// same time can overshoot them by a file; they bound storage, not access.
export async function uploadFile(request, cardId, path, env, who) {
  const card = await writableCard(cardId, env, who);
  if (!validPath(path)) {
    throw new HttpError(400, 'path must use a-z A-Z 0-9 . _ / - with no "..", leading or trailing "/", at most 200 characters');
  }
  // The prototype is tried inside one question. An answered card can no longer be edited, so it is not refused.
  const items = JSON.parse(card.items_json || '[]');
  if (card.status === 'open' && items.length > 1 && !items.some((i) => i.prototype)) {
    throw new HttpError(409, `say which question the prototype belongs to: edit the card with prototype: true on one of its items (${items.map((i) => i.id).join(', ')}), then upload`);
  }
  const bytes = await readCapped(request, MAX_FILE_BYTES);
  const others = (await listFiles(env.IMAGES, card.id)).filter((f) => f.path !== path);
  if (others.length >= MAX_FILES) throw new HttpError(409, `a prototype holds at most ${MAX_FILES} files`);
  if (others.reduce((n, f) => n + f.size, bytes.length) > MAX_CARD_BYTES) {
    throw new HttpError(413, 'a prototype is at most 5 MB in total');
  }
  await env.IMAGES.put(`${prefix(card.id)}${path}`, bytes);
  return { path, bytes: bytes.length };
}

// DELETE /api/cards/:id/prototype.
export async function deletePrototype(cardId, env, who) {
  const card = await writableCard(cardId, env, who);
  const files = await listFiles(env.IMAGES, card.id);
  if (files.length) await env.IMAGES.delete(files.map((f) => f.key));
  return { deleted: files.length };
}

// Headers of every answer from the prototype host. The frame is sandboxed without allow-same-origin, so the
// prototype's own requests (htmx, fetch, module scripts, fonts) are cross-origin and need CORS to read the
// reply; `*` never carries credentials, and these files take none. form-action does not fall back to
// default-src, so it is named to keep forms on this host.
function protoHeaders(env) {
  const ancestors = protoConfig(env)?.deskOrigin ?? "'none'";
  return new Headers({
    'content-security-policy': `sandbox allow-scripts allow-forms allow-modals; default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; form-action 'self'; frame-ancestors ${ancestors}`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'access-control-allow-origin': '*',
    'access-control-expose-headers': '*',
    'cache-control': 'no-store',
  });
}

// The hosted pin script (static/proto-pins.js): one path on the prototype host, outside every card's files.
export const PINS_PATH = '/_desk/pins.js';
const PINS_TAG = `<script src="${PINS_PATH}" defer></script>`;
const FULL_PAGE = /<(!doctype|html|body)[\s>]/i;

// Every whole HTML page gets the pin script, so a person can pin notes on any prototype without the agent adding it.
export function withPins(html) {
  const at = html.search(/<\/body\s*>/i);
  return at === -1 ? html + PINS_TAG : html.slice(0, at) + PINS_TAG + html.slice(at);
}

// Everything the prototype host answers: GET /<card_id>/<path> from R2, the pin script, and 404 for all else.
// Other methods return the same file (fixed htmx responses) and write nothing. It never reads a cookie or a token.
export async function serveProto(request, url, env, deps = {}) {
  const headers = protoHeaders(env);
  if (url.pathname === PINS_PATH && typeof deps.protoPins === 'string' && protoConfig(env)) {
    headers.set('content-type', TYPES.js);
    return new Response(request.method === 'HEAD' ? null : deps.protoPins, { headers });
  }
  const notFound = () => {
    headers.set('content-type', TYPES.txt);
    return new Response(request.method === 'HEAD' ? null : 'not found', { status: 404, headers });
  };
  const [, cardId, path] = /^\/([^/]+)\/(.+)$/.exec(url.pathname) ?? [];
  if (!cardId || !CARD_ID.test(cardId) || !validPath(path) || !env.IMAGES || !protoConfig(env)) return notFound();
  const object = await env.IMAGES.get(`${prefix(cardId)}${path}`);
  if (!object) return notFound();
  // htmx sends HX-* headers, so the browser asks first.
  if (request.method === 'OPTIONS') {
    headers.set('access-control-allow-methods', 'GET, HEAD, POST, PUT, PATCH, DELETE');
    headers.set('access-control-allow-headers', '*');
    return new Response(null, { status: 204, headers });
  }
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  headers.set('content-type', Object.hasOwn(TYPES, ext) ? TYPES[ext] : 'application/octet-stream');
  if (request.method === 'HEAD') return new Response(null, { headers });
  if (ext === 'html' && request.method === 'GET' && typeof deps.protoPins === 'string') {
    const html = await new Response(object.body).text();
    // A whole page gets the pins; a fragment (what htmx swaps in) is sent as it is.
    return new Response(FULL_PAGE.test(html) ? withPins(html) : html, { headers });
  }
  return new Response(object.body, { headers });
}

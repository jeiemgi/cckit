// The Board's GitHub App: an installation token for the repository's owner, from the app id and
// its private key (DESK_BOARD_APP_ID, DESK_BOARD_APP_KEY). The token lives an hour; it is kept in
// this isolate until five minutes before it expires. Nothing is stored.

const API = 'https://api.github.com';
const REUSE_MARGIN_MS = 5 * 60 * 1000;
const cache = new Map(); // `${appId}:${owner}` -> {token, expires, permissions}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text64 = (s) => b64url(new TextEncoder().encode(s));

function pemBytes(pem) {
  const body = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

// DER length bytes for n.
function derLen(n) {
  if (n < 0x80) return [n];
  const out = [];
  for (let v = n; v > 0; v >>= 8) out.unshift(v & 0xff);
  return [0x80 | out.length, ...out];
}

// GitHub hands out PKCS#1 keys ("BEGIN RSA PRIVATE KEY"); WebCrypto imports PKCS#8 only, so a
// PKCS#1 key is wrapped in a PrivateKeyInfo with the rsaEncryption algorithm.
export function toPkcs8(pem) {
  const der = pemBytes(pem);
  if (!/BEGIN RSA PRIVATE KEY/.test(pem)) return der;
  const algo = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLen(der.length), ...der];
  const inner = [0x02, 0x01, 0x00, ...algo, ...octet];
  return Uint8Array.from([0x30, ...derLen(inner.length), ...inner]);
}

export async function appJwt(appId, pem, now = Date.now()) {
  const key = await crypto.subtle.importKey('pkcs8', toPkcs8(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const iat = Math.floor(now / 1000) - 60; // GitHub allows for clock drift this way
  const head = text64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = text64(JSON.stringify({ iat, exp: iat + 9 * 60, iss: String(appId) }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claims}`));
  return `${head}.${claims}.${b64url(sig)}`;
}

async function call(fetcher, path, jwt, method = 'GET') {
  const res = await fetcher(`${API}${path}`, {
    method,
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${jwt}`, 'user-agent': 'review-desk', 'x-github-api-version': '2022-11-28' },
  });
  if (!res.ok) {
    const err = new Error(`github app ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// An installation token that reads `repo` (owner/name). Throws with .status on a GitHub refusal.
export async function installationToken({ appId, key, repo }, { fetcher = fetch, now = Date.now() } = {}) {
  const owner = repo.split('/')[0];
  const id = `${appId}:${owner}`;
  const hit = cache.get(id);
  if (hit && hit.expires - REUSE_MARGIN_MS > now) return hit.token;
  const jwt = await appJwt(appId, key, now);
  const inst = await call(fetcher, `/repos/${repo}/installation`, jwt);
  const tok = await call(fetcher, `/app/installations/${inst.id}/access_tokens`, jwt, 'POST');
  cache.set(id, { token: tok.token, expires: Date.parse(tok.expires_at) || now + 3600000, permissions: tok.permissions || {} });
  return tok.token;
}

// The permissions GitHub granted the cached token for `repo`, as "issues:write, metadata:read", or ''.
export function tokenPermissions({ appId, repo }) {
  const hit = cache.get(`${appId}:${repo.split('/')[0]}`);
  return hit ? Object.entries(hit.permissions).map(([k, v]) => `${k}:${v}`).sort().join(', ') : '';
}

export function clearInstallationTokens() {
  cache.clear();
}

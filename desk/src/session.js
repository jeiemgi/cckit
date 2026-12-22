// Signed cookies, the session, and CSRF tokens. All of it is HMAC-SHA-256 with SESSION_SECRET;
// there is no session table. A label per use keeps a value signed for one purpose from passing as another.

import { HttpError } from './http.js';
import { ROLES } from './roles.js';

export const SESSION_COOKIE = 'desk_session';
export const LOGIN_COOKIE = 'desk_login';
export const SESSION_SECONDS = 8 * 60 * 60;
export const LOGIN_SECONDS = 10 * 60;

const encoder = new TextEncoder();

export function b64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(value) {
  const pad = '='.repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + pad), (c) => c.charCodeAt(0));
}

export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

const hmacKey = (secret, usages) =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usages);

async function mac(secret, label, message) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret, ['sign']), encoder.encode(`${label}\n${message}`));
  return b64url(sig);
}

async function macOk(secret, label, message, given) {
  try {
    return await crypto.subtle.verify(
      'HMAC', await hmacKey(secret, ['verify']), fromB64url(given), encoder.encode(`${label}\n${message}`),
    );
  } catch {
    return false;
  }
}

export const sessionConfigured = (env) => typeof env.SESSION_SECRET === 'string' && env.SESSION_SECRET.length >= 16;

function requireSecret(env) {
  if (!sessionConfigured(env)) throw new HttpError(503, 'sign-in is not configured on this desk');
  return env.SESSION_SECRET;
}

// `payload.signature`, where payload is base64url JSON carrying `exp` in Unix seconds.
export async function seal(env, label, data) {
  const payload = b64url(encoder.encode(JSON.stringify(data)));
  return `${payload}.${await mac(requireSecret(env), label, payload)}`;
}

// Returns the data, or null when the value is missing, forged, or past `exp`.
export async function unseal(env, label, value, deps) {
  if (!value || !sessionConfigured(env)) return null;
  const [payload, sig, extra] = value.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  if (!(await macOk(env.SESSION_SECRET, label, payload, sig))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    if (!data || typeof data.exp !== 'number' || data.exp * 1000 <= deps.now().getTime()) return null;
    return data;
  } catch {
    return null;
  }
}

export function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export const setCookie = (name, value, { path = '/', maxAge }) =>
  `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

export const clearCookie = (name, path = '/') => setCookie(name, '', { path, maxAge: 0 });

// The cookie value for a signed-in person: {id, role, sid, exp, idt}. `idt` is the issuer's raw ID token,
// kept only so sign-out can hand it back to the issuer as `id_token_hint`.
export async function newSession(env, person, deps) {
  const exp = Math.floor(deps.now().getTime() / 1000) + SESSION_SECONDS;
  const data = { id: person.id, role: person.role, sid: crypto.randomUUID(), exp };
  if (typeof person.idToken === 'string') data.idt = person.idToken;
  return seal(env, 'session', data);
}

// The signed-in person, or null. `idToken` is absent for sessions made before the token was kept.
export async function getSession(request, env, deps) {
  const data = await unseal(env, 'session', readCookie(request, SESSION_COOKIE), deps);
  if (!data || typeof data.id !== 'string' || typeof data.sid !== 'string' || !ROLES.includes(data.role)) return null;
  const session = { id: data.id, role: data.role, sid: data.sid, exp: data.exp };
  if (typeof data.idt === 'string') session.idToken = data.idt;
  return session;
}

// A form token bound to the session and to what the form acts on (a card id, or 'logout').
export const csrfToken = (env, session, scope) => mac(requireSecret(env), 'csrf', `${session.sid}:${scope}`);
export const csrfOk = (env, session, scope, given) =>
  typeof given === 'string' && macOk(requireSecret(env), 'csrf', `${session.sid}:${scope}`, given);

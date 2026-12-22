// OpenID Connect authorization-code flow with PKCE, for people using the pages.

import { oidcEndpoints, verifyIdToken } from './auth.js';
import { HttpError, redirect } from './http.js';
import { copy } from './lang.js';
import { ROLES } from './roles.js';
import { refreshSlackLinks } from './slack.js';
import {
  LOGIN_COOKIE, LOGIN_SECONDS, SESSION_COOKIE, SESSION_SECONDS,
  b64url, clearCookie, newSession, randomToken, readCookie, seal, sessionConfigured, setCookie, unseal,
} from './session.js';

const CALLBACK_PATH = '/auth/callback';
const LOGIN_PATH = '/auth';
export const SIGNED_OUT_PATH = '/signed-out';

function requireConfigured(env) {
  const ok = env.OIDC_ISSUER && env.OIDC_AUDIENCE && env.OIDC_JWKS_URL && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET;
  if (!ok || !sessionConfigured(env)) throw new HttpError(503, copy.notConfigured);
}

const redirectUri = (request) => `${new URL(request.url).origin}${CALLBACK_PATH}`;

// Where to go after sign-in: a path on this desk only (`/...`, never `//host` or a full URL), else the list.
export function safeNext(value) {
  if (typeof value !== 'string' || value.length > 2000 || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}

export async function login(request, env, deps) {
  requireConfigured(env);
  const endpoints = await oidcEndpoints(env, deps);
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const exp = Math.floor(deps.now().getTime() / 1000) + LOGIN_SECONDS;

  const target = new URL(endpoints.authorization_endpoint);
  target.searchParams.set('response_type', 'code');
  target.searchParams.set('client_id', env.OIDC_CLIENT_ID);
  target.searchParams.set('redirect_uri', redirectUri(request));
  target.searchParams.set('scope', 'openid email');
  target.searchParams.set('state', state);
  target.searchParams.set('nonce', nonce);
  target.searchParams.set('code_challenge', challenge);
  target.searchParams.set('code_challenge_method', 'S256');

  const next = safeNext(new URL(request.url).searchParams.get('next'));
  const cookie = await seal(env, 'login', { state, nonce, verifier, exp, next });
  return redirect(target.toString(), {
    cookies: [setCookie(LOGIN_COOKIE, cookie, { path: LOGIN_PATH, maxAge: LOGIN_SECONDS })],
  });
}

export async function callback(request, env, deps) {
  requireConfigured(env);
  const url = new URL(request.url);
  const clearLogin = clearCookie(LOGIN_COOKIE, LOGIN_PATH);
  const fail = (status, message) => {
    const err = new HttpError(status, message);
    err.cookies = [clearLogin];
    return err;
  };

  if (url.searchParams.get('error')) throw fail(401, copy.signInRefused);
  const pending = await unseal(env, 'login', readCookie(request, LOGIN_COOKIE), deps);
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!pending || !state || !code || state !== pending.state) throw fail(400, copy.signInExpired);

  const endpoints = await oidcEndpoints(env, deps);
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(request),
    client_id: env.OIDC_CLIENT_ID,
    client_secret: env.OIDC_CLIENT_SECRET,
    code_verifier: pending.verifier,
  });
  let idToken;
  try {
    const res = await deps.fetch(endpoints.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: form.toString(),
    });
    if (!res.ok) throw new Error(`token endpoint answered ${res.status}`);
    idToken = (await res.json()).id_token;
  } catch {
    throw fail(401, copy.signInFailed);
  }
  if (typeof idToken !== 'string') throw fail(401, copy.signInFailed);

  let claims;
  try {
    claims = await verifyIdToken(idToken, env, deps);
  } catch {
    throw fail(401, copy.signInFailed);
  }
  if (claims.nonce !== pending.nonce) throw fail(401, copy.signInFailed);
  const role = claims[env.OIDC_ROLE_CLAIM || 'desk_role'];
  const id = String(claims.email || claims.sub || '');
  if (!ROLES.includes(role) || !id) throw fail(403, copy.noRole);

  try {
    await refreshSlackLinks(env, id, role, deps);
  } catch (e) {
    console.error('slack link refresh', e && e.message);
  }
  const session = await newSession(env, { id, role, idToken }, deps);
  return redirect(safeNext(pending.next), {
    cookies: [clearLogin, setCookie(SESSION_COOKIE, session, { maxAge: SESSION_SECONDS })],
  });
}

// RP-initiated logout: where to send the browser so the issuer ends its own session too, or null when the
// issuer advertises no end-session endpoint, the session kept no ID token, or discovery is unavailable.
// Without this, the next "Sign in" finds the issuer session alive and signs the person straight back in.
export async function endSessionUrl(request, env, session, deps) {
  if (!session?.idToken || !env.OIDC_ISSUER || !env.OIDC_CLIENT_ID) return null;
  let endpoints;
  try {
    endpoints = await oidcEndpoints(env, deps);
  } catch {
    return null;
  }
  if (!endpoints.end_session_endpoint) return null;
  const target = new URL(endpoints.end_session_endpoint);
  target.searchParams.set('id_token_hint', session.idToken);
  target.searchParams.set('client_id', env.OIDC_CLIENT_ID);
  target.searchParams.set('post_logout_redirect_uri', `${new URL(request.url).origin}${SIGNED_OUT_PATH}`);
  target.searchParams.set('state', randomToken());
  return target.toString();
}

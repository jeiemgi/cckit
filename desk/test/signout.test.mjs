import assert from 'node:assert/strict';
import { test } from 'node:test';
import { END_SESSION_URL, makeDesk } from './helpers.mjs';
import { ORIGIN, csrfIn, send } from './session-helpers.mjs';
import { SESSION_COOKIE, newSession, unseal } from '../src/session.js';

const sessionCookieOf = (res) => {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return raw && raw.split(';')[0].slice(SESSION_COOKIE.length + 1);
};
const cleared = (res) => res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=;`) && /Max-Age=0/.test(c));

// Signs in with an ES256 ID token carrying the claims a real issuer sends; returns the token and the cookie.
async function signInEs256(d, role = 'admin') {
  const start = await send(d, 'GET', '/login');
  const target = new URL(start.res.headers.get('location'));
  const loginCookie = start.res.headers.getSetCookie()[0].split(';')[0].split('=').slice(1).join('=');
  const idToken = await d.personToken(role, {
    nonce: target.searchParams.get('nonce'),
    sub: crypto.randomUUID(),
    email: 'reviewer.with.a.long.name@example.com',
    email_verified: true,
    name: 'Reviewer With A Long Name',
    azp: 'desk-client',
    auth_time: d.nowSec(),
    sid: crypto.randomUUID(),
    at_hash: 'x'.repeat(22),
    jti: crypto.randomUUID(),
  }, d.ec);
  d.issuer.nextIdToken = idToken;
  const back = await send(d, 'GET', `/auth/callback?code=abc&state=${target.searchParams.get('state')}`, {
    jar: { desk_login: loginCookie },
  });
  return { back, idToken, cookie: sessionCookieOf(back.res) };
}

test('the callback keeps the raw ID token in the session, and the cookie stays under 4 KB', async () => {
  const d = await makeDesk();
  const { back, idToken, cookie } = await signInEs256(d);
  assert.equal(back.status, 302);
  const data = await unseal(d.env, 'session', cookie, { now: () => new Date(d.clock.t) });
  assert.equal(data.idt, idToken);
  const header = back.res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  console.log(`session Set-Cookie: ${header.length} bytes (ID token ${idToken.length})`);
  assert.ok(header.length < 4096, `Set-Cookie is ${header.length} bytes`);
});

test('sign-out sends the browser to the issuer end-session endpoint and clears the session', async () => {
  const d = await makeDesk();
  d.issuer.endSession = true;
  const { idToken, cookie } = await signInEs256(d);
  const jar = { desk_session: cookie };
  const csrf = csrfIn((await send(d, 'GET', '/', { jar })).text);
  const out = await send(d, 'POST', '/logout', { jar, form: { csrf } });
  assert.equal(out.status, 303);
  assert.ok(cleared(out.res));
  const to = new URL(out.res.headers.get('location'));
  assert.equal(`${to.origin}${to.pathname}`, END_SESSION_URL);
  assert.equal(to.searchParams.get('id_token_hint'), idToken);
  assert.equal(to.searchParams.get('client_id'), 'desk-client');
  assert.equal(to.searchParams.get('post_logout_redirect_uri'), `${ORIGIN}/signed-out`);
  assert.ok(to.searchParams.get('state').length >= 32);
});

test('sign-out with a bad form token is refused, even when the issuer has an end-session endpoint', async () => {
  const d = await makeDesk();
  d.issuer.endSession = true;
  const { cookie } = await signInEs256(d);
  const out = await send(d, 'POST', '/logout', { jar: { desk_session: cookie }, form: { csrf: 'bad' } });
  assert.equal(out.status, 403);
  assert.equal(out.res.headers.get('location'), null);
});

test('an issuer without an end-session endpoint: sign-out shows the signed-out page as before', async () => {
  const d = await makeDesk();
  const { cookie } = await signInEs256(d);
  const jar = { desk_session: cookie };
  const csrf = csrfIn((await send(d, 'GET', '/', { jar })).text);
  const out = await send(d, 'POST', '/logout', { jar, form: { csrf } });
  assert.equal(out.status, 200);
  assert.ok(cleared(out.res));
  assert.match(out.text, /You are signed out\./);
});

test('a session made before the ID token was kept: sign-out shows the signed-out page', async () => {
  const d = await makeDesk();
  d.issuer.endSession = true;
  const cookie = await newSession(d.env, { id: 'admin@example.com', role: 'admin' }, { now: () => new Date(d.clock.t) });
  const jar = { desk_session: cookie };
  const csrf = csrfIn((await send(d, 'GET', '/', { jar })).text);
  const out = await send(d, 'POST', '/logout', { jar, form: { csrf } });
  assert.equal(out.status, 200);
  assert.ok(cleared(out.res));
  assert.equal(out.res.headers.get('location'), null);
});

test('sign-out with no session shows the signed-out page and does not redirect', async () => {
  const d = await makeDesk();
  d.issuer.endSession = true;
  const out = await send(d, 'POST', '/logout', { form: { csrf: 'anything' } });
  assert.equal(out.status, 200);
  assert.equal(out.res.headers.get('location'), null);
  assert.match(out.text, /You are signed out\./);
});

test('GET /signed-out shows the signed-out page without a session and sets no cookie', async () => {
  const d = await makeDesk();
  const out = await send(d, 'GET', '/signed-out');
  assert.equal(out.status, 200);
  assert.match(out.text, /<h1>Signed out<\/h1>/);
  assert.match(out.text, /You are signed out\./);
  assert.match(out.text, /href="\/login"/);
  assert.deepEqual(out.res.headers.getSetCookie(), []);
});

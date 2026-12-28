import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTHORIZE_URL, makeDesk } from './helpers.mjs';
import { createHash } from 'node:crypto';

const ORIGIN = 'https://desk.example.com';

const cookiesOf = (res) =>
  Object.fromEntries(res.headers.getSetCookie().map((c) => [c.split('=')[0], c.split(';')[0].slice(c.indexOf('=') + 1)]));
const cookieHeader = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

async function page(d, method, path, { jar, form, origin = ORIGIN } = {}) {
  const headers = {};
  if (jar) headers.cookie = cookieHeader(jar);
  let body;
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
    if (origin) headers.origin = origin;
  }
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body, redirect: 'manual' }), d.env, d.ctx);
  return { res, status: res.status, text: await res.text(), cookies: cookiesOf(res) };
}

// Runs /login and /auth/callback against the fake issuer; returns the session cookie jar.
async function signIn(d, role, claims = {}) {
  const start = await page(d, 'GET', '/login');
  const target = new URL(start.res.headers.get('location'));
  d.issuer.nextIdToken = await d.personToken(role, { nonce: target.searchParams.get('nonce'), ...claims });
  const back = await page(d, 'GET', `/auth/callback?code=abc&state=${target.searchParams.get('state')}`, {
    jar: { desk_login: start.cookies.desk_login },
  });
  return { back, jar: { desk_session: back.cookies.desk_session } };
}

async function seedCard(d, over = {}) {
  const agent = await d.agentToken('planner');
  const { body } = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'judge_label', title: 'Label this', body_md: 'Body', options: ['pass', 'fail'], ...over },
  });
  return body;
}

// The last token on the page: the answer form comes after the sign-out form in the header.
const csrfIn = (html) => [...html.matchAll(/name="csrf" value="([^"]+)"/g)].at(-1)[1];

test('login redirects to the issuer with state, S256 PKCE, client id and redirect uri', async () => {
  const d = await makeDesk();
  const { res, status, cookies } = await page(d, 'GET', '/login');
  assert.equal(status, 302);
  const url = new URL(res.headers.get('location'));
  assert.equal(`${url.origin}${url.pathname}`, AUTHORIZE_URL);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('client_id'), 'desk-client');
  assert.equal(url.searchParams.get('redirect_uri'), `${ORIGIN}/auth/callback`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(url.searchParams.get('state').length >= 32);
  assert.ok(cookies.desk_login);
  const setCookie = res.headers.getSetCookie()[0];
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.ok(!setCookie.includes(url.searchParams.get('code_challenge')), 'the cookie holds the verifier, not the challenge');
});

test('the token request carries the PKCE verifier that matches the challenge', async () => {
  const d = await makeDesk();
  const start2 = await page(d, 'GET', '/login');
  const t2 = new URL(start2.res.headers.get('location'));
  d.issuer.nextIdToken = await d.personToken('admin', { nonce: t2.searchParams.get('nonce') });
  await page(d, 'GET', `/auth/callback?code=the-code&state=${t2.searchParams.get('state')}`, { jar: { desk_login: start2.cookies.desk_login } });
  const req = d.issuer.tokenRequests.at(-1);
  assert.equal(req.get('grant_type'), 'authorization_code');
  assert.equal(req.get('code'), 'the-code');
  assert.equal(req.get('client_id'), 'desk-client');
  assert.equal(req.get('client_secret'), 'example-client-secret');
  assert.equal(req.get('redirect_uri'), `${ORIGIN}/auth/callback`);
  const challenge = createHash('sha256').update(req.get('code_verifier')).digest('base64url');
  assert.equal(challenge, t2.searchParams.get('code_challenge'));
});

test('callback refuses a forged state, a missing cookie, a tampered cookie and an issuer error', async () => {
  const d = await makeDesk();
  const start = await page(d, 'GET', '/login');
  const target = new URL(start.res.headers.get('location'));
  const state = target.searchParams.get('state');
  d.issuer.nextIdToken = await d.personToken('admin', { nonce: target.searchParams.get('nonce') });
  const jar = { desk_login: start.cookies.desk_login };

  for (const attempt of [
    await page(d, 'GET', '/auth/callback?code=abc&state=forged', { jar }),
    await page(d, 'GET', `/auth/callback?code=abc&state=${state}`),
    await page(d, 'GET', `/auth/callback?code=abc&state=${state}`, { jar: { desk_login: `${jar.desk_login.slice(0, -3)}AAA` } }),
    await page(d, 'GET', `/auth/callback?error=access_denied&state=${state}`, { jar }),
    await page(d, 'GET', `/auth/callback?state=${state}`, { jar }),
  ]) {
    assert.ok([400, 401].includes(attempt.status), `status ${attempt.status}`);
    assert.equal(attempt.cookies.desk_session, undefined);
  }
  assert.equal(d.issuer.tokenRequests.length, 0, 'no code was exchanged');
});

test('callback refuses an ID token that fails verification, a wrong nonce, and a missing role', async () => {
  const d = await makeDesk();
  const tryToken = async (make) => {
    const start = await page(d, 'GET', '/login');
    const t = new URL(start.res.headers.get('location'));
    d.issuer.nextIdToken = await make(t.searchParams.get('nonce'));
    return page(d, 'GET', `/auth/callback?code=abc&state=${t.searchParams.get('state')}`, { jar: { desk_login: start.cookies.desk_login } });
  };
  const wrongAud = await tryToken((nonce) => d.personToken('admin', { nonce, aud: 'someone-else' }));
  assert.equal(wrongAud.status, 401);
  const expired = await tryToken((nonce) => d.personToken('admin', { nonce, exp: d.nowSec() - 600 }));
  assert.equal(expired.status, 401);
  const wrongNonce = await tryToken((nonce) => d.personToken('admin', { nonce: `${nonce}x` }));
  assert.equal(wrongNonce.status, 401);
  const noRole = await tryToken((nonce) => d.personToken('nobody', { nonce }));
  assert.equal(noRole.status, 403);
  const notAToken = await tryToken(async () => 'not.a.jwt');
  assert.equal(notAToken.status, 401);
  for (const r of [wrongAud, expired, wrongNonce, noRole, notAToken]) assert.equal(r.cookies.desk_session, undefined);

  d.issuer.tokenStatus = 500;
  const failing = await tryToken((nonce) => d.personToken('admin', { nonce }));
  assert.equal(failing.status, 401);
});

test('happy path: the callback sets an HttpOnly, Secure, SameSite=Lax session cookie and goes home', async () => {
  const d = await makeDesk();
  const { back } = await signIn(d, 'trainer');
  assert.equal(back.status, 302);
  assert.equal(back.res.headers.get('location'), '/');
  const raw = back.res.headers.getSetCookie().find((c) => c.startsWith('desk_session='));
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /Secure/);
  assert.match(raw, /SameSite=Lax/);
  assert.match(raw, /Max-Age=28800/);
  assert.ok(back.res.headers.getSetCookie().some((c) => c.startsWith('desk_login=;') && /Max-Age=0/.test(c)));
});

test('an unconfigured desk answers 503, and / without a cookie redirects to /login', async () => {
  const d = await makeDesk();
  assert.deepEqual([(await page(d, 'GET', '/')).status, (await page(d, 'GET', '/')).res.headers.get('location')], [302, '/login']);
  assert.equal((await page(d, 'GET', '/cards/x')).status, 302);
  d.env.OIDC_CLIENT_SECRET = '';
  assert.equal((await page(d, 'GET', '/login')).status, 503);
  d.env.SESSION_SECRET = '';
  assert.equal((await page(d, 'GET', '/')).status, 503);
});

test('the JSON API still takes bearer tokens and ignores the session cookie', async () => {
  const d = await makeDesk();
  const { jar } = await signIn(d, 'admin');
  const res = await d.handler.fetch(new Request(`${ORIGIN}/api/cards`, { headers: { cookie: cookieHeader(jar) } }), d.env, d.ctx);
  assert.equal(res.status, 401);
  assert.equal((await d.call('GET', '/api/cards', { token: await d.personToken('admin') })).status, 200);
});

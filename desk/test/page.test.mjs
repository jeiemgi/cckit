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

test('the inbox lists the cards a role may answer, Other the rest; support gets 403', async () => {
  const d = await makeDesk();
  await seedCard(d, { kind: 'judge_label', title: 'Judge me' });
  await seedCard(d, { kind: 'plan_draft', title: 'Plan me' });
  await seedCard(d, { kind: 'kit_change', title: 'Kit me' });

  const cases = {
    superadmin: { mine: ['Judge me', 'Plan me', 'Kit me'], other: [] },
    admin: { mine: ['Judge me', 'Plan me'], other: ['Kit me'] },
    trainer: { mine: ['Judge me'], other: ['Plan me', 'Kit me'] },
    builder: { mine: [], other: ['Judge me', 'Plan me', 'Kit me'] },
  };
  for (const [role, want] of Object.entries(cases)) {
    const { jar } = await signIn(d, role);
    const inbox = await page(d, 'GET', '/', { jar });
    const other = await page(d, 'GET', '/?view=other', { jar });
    assert.equal(inbox.status, 200, role);
    for (const t of want.mine) assert.ok(inbox.text.includes(t) && !other.text.includes(t), `${role} answers ${t}`);
    for (const t of want.other) assert.ok(other.text.includes(t) && !inbox.text.includes(t), `${role} only reads ${t}`);
  }
  const { jar } = await signIn(d, 'support');
  const denied = await page(d, 'GET', '/', { jar });
  assert.equal(denied.status, 403);
  assert.ok(!denied.text.includes('Judge me'));
  assert.equal((await page(d, 'GET', '/cards/anything', { jar })).status, 403);
});

test('/ lists newest first and groups by kind', async () => {
  const d = await makeDesk();
  await seedCard(d, { kind: 'judge_label', title: 'First' });
  d.clock.t += 60000;
  await seedCard(d, { kind: 'judge_label', title: 'Second' });
  await seedCard(d, { kind: 'plan_draft', title: 'A plan' });
  const { jar } = await signIn(d, 'admin');
  const { text } = await page(d, 'GET', '/', { jar });
  assert.ok(text.indexOf('Second') < text.indexOf('First'));
  assert.ok(text.indexOf('<h3>Plan drafts') < text.indexOf('<h3>Judge labels'));
});

test('the card page escapes a script body, formats its Markdown, quotes in the title and hostile links', async () => {
  const d = await makeDesk();
  const card = await seedCard(d, {
    title: 'He said "hi" & <b>left</b>',
    body_md: '<script>alert(1)</script>\nline two\n**not bold**',
    options: ['<i>yes</i>', 'no"'],
    links: ['https://example.com/plan?a=1&b="2"'],
  });
  const { jar } = await signIn(d, 'admin');
  const { status, text, res } = await page(d, 'GET', `/cards/${card.id}`, { jar });
  assert.equal(status, 200);
  assert.ok(!text.includes('<script>'));
  assert.ok(text.includes('<p>&lt;script&gt;alert(1)&lt;/script&gt;<br>line two<br><strong>not bold</strong></p>'));
  assert.ok(!text.includes('<b>left</b>'));
  assert.ok(text.includes('He said &quot;hi&quot; &amp; &lt;b&gt;left&lt;/b&gt;'));
  assert.ok(text.includes('value="&lt;i&gt;yes&lt;/i&gt;"') && text.includes('value="no&quot;"'));
  assert.ok(text.includes('href="https://example.com/plan?a=1&amp;b=%222%22"'));
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /style-src 'self' 'sha256-/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('a link that is not https is not rendered', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  await d.db.prepare('UPDATE cards SET links_json = ? WHERE id = ?').bind(JSON.stringify(['javascript:alert(1)', 'http://example.com/', 'https://example.com/ok']), card.id).run();
  const { jar } = await signIn(d, 'admin');
  const { text } = await page(d, 'GET', `/cards/${card.id}`, { jar });
  const hrefs = [...text.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((h) => !h.startsWith('/'));
  assert.deepEqual(hrefs, ['https://example.com/ok']);
});

test('every HTML response carries the security headers, errors included', async () => {
  const d = await makeDesk();
  const { jar } = await signIn(d, 'admin');
  for (const res of [(await page(d, 'GET', '/', { jar })).res, (await page(d, 'GET', '/cards/missing', { jar })).res,]) {
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
  assert.equal((await page(d, 'GET', '/cards/missing', { jar })).status, 404);
});

test('the card page shows earlier answers and no form to a role that may only read', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  const admin = await d.personToken('admin');
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: admin, body: { choice: 'pass', note: 'looks <fine>' } });
  const builder = await signIn(d, 'builder');
  const { text } = await page(d, 'GET', `/cards/${card.id}`, { jar: builder.jar });
  assert.ok(text.includes('admin@example.com') && text.includes('looks &lt;fine&gt;'));
  assert.ok(!text.includes('<form method="post" action="/cards/'));
});

test('answering stores the answer append-only, sends the notice and redirects with a saved notice', async () => {
  const d = await makeDesk();
  const card = await seedCard(d, { callback_url: 'https://hooks.example.com/desk' });
  const { jar } = await signIn(d, 'trainer');
  const view = await page(d, 'GET', `/cards/${card.id}`, { jar });
  assert.equal(view.status, 200);
  const csrf = csrfIn(view.text);

  const sent = await page(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, choice: 'pass', note: 'ok' } });
  await d.settle();
  assert.equal(sent.status, 303);
  assert.equal(sent.res.headers.get('location'), '/?done=1');
  d.clock.t += 1000;
  const again = await page(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, note: 'second thought' } });
  assert.equal(again.status, 303);
  assert.equal(again.res.headers.get('location'), `/cards/${card.id}?saved=1`);
  await d.settle();

  const rows = (await d.db.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at').bind(card.id).all()).results;
  assert.deepEqual(rows.map((r) => [r.choice, r.note, r.answered_by, r.answered_by_role]), [
    ['pass', 'ok', 'trainer@example.com', 'trainer'],
    [null, 'second thought', 'trainer@example.com', 'trainer'],
  ]);
  const notices = d.calls.filter((c) => c.url === 'https://hooks.example.com/desk');
  assert.equal(notices.length, 2);
  const first = notices[0];
  const body = JSON.parse(first.init.body);
  assert.equal(body.answered_by, 'trainer@example.com');
  assert.match(first.init.headers['x-desk-signature'], /^sha256=[0-9a-f]{64}$/);

  const saved = await page(d, 'GET', `/cards/${card.id}?saved=1`, { jar });
  assert.ok(saved.text.includes('Your answer was sent to the agent.'));
  assert.ok(saved.text.includes('second thought'));
  assert.ok(!(await page(d, 'GET', `/cards/${card.id}`, { jar })).text.includes('Your answer was sent to the agent.'));
});

test('an answer needs a choice or a note, and the choice must be an option', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  const { jar } = await signIn(d, 'admin');
  const csrf = csrfIn((await page(d, 'GET', `/cards/${card.id}`, { jar })).text);
  assert.equal((await page(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, note: '  ' } })).status, 400);
  assert.equal((await page(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, choice: 'maybe' } })).status, 400);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
});

test('a bad, missing or foreign CSRF token gets 403 and stores nothing', async () => {
  const d = await makeDesk();
  const one = await seedCard(d, { title: 'One' });
  const two = await seedCard(d, { title: 'Two' });
  const { jar } = await signIn(d, 'admin');
  const csrfOne = csrfIn((await page(d, 'GET', `/cards/${one.id}`, { jar })).text);
  const other = await signIn(d, 'admin');

  const attempts = [
    page(d, 'POST', `/cards/${one.id}/answer`, { jar, form: { csrf: 'nope', choice: 'pass' } }),
    page(d, 'POST', `/cards/${one.id}/answer`, { jar, form: { choice: 'pass' } }),
    page(d, 'POST', `/cards/${two.id}/answer`, { jar, form: { csrf: csrfOne, choice: 'pass' } }),
    page(d, 'POST', `/cards/${one.id}/answer`, { jar: other.jar, form: { csrf: csrfOne, choice: 'pass' } }),
    page(d, 'POST', '/logout', { jar, form: { csrf: csrfOne } }),
  ];
  for (const a of await Promise.all(attempts)) assert.equal(a.status, 403);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
  assert.equal((await page(d, 'POST', `/cards/${one.id}/answer`, { jar, form: { csrf: csrfOne, choice: 'pass' } })).status, 303);
});

test('a cross-origin or missing Origin gets 403', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  const { jar } = await signIn(d, 'admin');
  const csrf = csrfIn((await page(d, 'GET', `/cards/${card.id}`, { jar })).text);
  for (const origin of ['https://evil.example.com', 'null', null, 'https://desk.example.com.evil.example.com']) {
    const res = await page(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, choice: 'pass' }, origin });
    assert.equal(res.status, 403, String(origin));
  }
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
});

test('a role that may not answer the kind gets 403, even with a valid token', async () => {
  const d = await makeDesk();
  const card = await seedCard(d, { kind: 'kit_change' });
  const { jar } = await signIn(d, 'admin');
  const csrf = csrfIn((await page(d, 'GET', `/cards/${card.id}`, { jar })).text);
  const res = await page(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, choice: 'pass' } });
  assert.equal(res.status, 403);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
});

test('a closed card shows no form and takes no answer', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  const { jar } = await signIn(d, 'admin');
  const csrf = csrfIn((await page(d, 'GET', `/cards/${card.id}`, { jar })).text);
  await d.call('POST', `/api/cards/${card.id}/close`, { token: await d.personToken('admin') });
  const view = await page(d, 'GET', `/cards/${card.id}`, { jar });
  assert.ok(view.text.includes('This card is closed') && !view.text.includes('Send answer'));
  assert.equal((await page(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, choice: 'pass' } })).status, 409);
});

test('a tampered, forged, expired or wrongly signed session cookie is signed out', async () => {
  const d = await makeDesk();
  const { jar } = await signIn(d, 'superadmin');
  assert.equal((await page(d, 'GET', '/', { jar })).status, 200);

  const [payload, sig] = jar.desk_session.split('.');
  const elevated = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), role: 'support' })).toString('base64url');
  for (const value of [`${elevated}.${sig}`, `${payload}.${sig.slice(0, -3)}AAA`, payload, 'garbage', '']) {
    const res = await page(d, 'GET', '/', { jar: { desk_session: value } });
    assert.equal(res.status, 302, value.slice(0, 12));
    assert.equal(res.res.headers.get('location'), '/login');
  }
  // A cookie sealed under another purpose does not pass as a session.
  const start = await page(d, 'GET', '/login');
  assert.equal((await page(d, 'GET', '/', { jar: { desk_session: start.cookies.desk_login } })).status, 302);
  // The same cookie under a different secret.
  d.env.SESSION_SECRET = 'example-another-session-secret';
  assert.equal((await page(d, 'GET', '/', { jar })).status, 302);
  d.env.SESSION_SECRET = 'example-session-secret-key';

  d.clock.t += 8 * 3600 * 1000 + 1000;
  const expired = await page(d, 'GET', '/', { jar });
  assert.equal(expired.status, 302);
  assert.equal((await page(d, 'POST', '/cards/x/answer', { jar, form: { csrf: 'x' } })).status, 401);
});

test('logout clears the session cookie and needs its token', async () => {
  const d = await makeDesk();
  const { jar } = await signIn(d, 'admin');
  const csrf = csrfIn((await page(d, 'GET', '/', { jar })).text);
  assert.equal((await page(d, 'POST', '/logout', { jar, form: { csrf: 'bad' } })).status, 403);
  const out = await page(d, 'POST', '/logout', { jar, form: { csrf } });
  assert.equal(out.status, 200);
  assert.ok(out.res.headers.getSetCookie().some((c) => c.startsWith('desk_session=;') && /Max-Age=0/.test(c)));
});

test('the JSON API still takes bearer tokens and ignores the session cookie', async () => {
  const d = await makeDesk();
  const { jar } = await signIn(d, 'admin');
  const res = await d.handler.fetch(new Request(`${ORIGIN}/api/cards`, { headers: { cookie: cookieHeader(jar) } }), d.env, d.ctx);
  assert.equal(res.status, 401);
  assert.equal((await d.call('GET', '/api/cards', { token: await d.personToken('admin') })).status, 200);
});

test('the card page has a back link above the title, a theme switch and the status beside the button', async () => {
  const d = await makeDesk();
  const card = await seedCard(d, { title: 'Pick one' });
  const { jar } = await signIn(d, 'admin');
  const { text, res } = await page(d, 'GET', `/cards/${card.id}`, { jar });
  assert.ok(text.indexOf('class="backlink" href="/"') < text.indexOf('<h1>Pick one</h1>'));
  assert.ok(text.includes('<script src="/static/theme.js"></script>'));
  assert.ok(text.includes('data-theme-toggle class="btn btn-ghost" hidden'));
  assert.equal(text.match(/id="feedback"/g).length, 1);
  assert.ok(text.indexOf('>Save answer</button>') < text.indexOf('id="feedback"'));
  assert.ok(text.indexOf('id="feedback"') < text.indexOf('</form>', text.indexOf('id="feedback"')));
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
});

test('a page with no answer form keeps the feedback area under the title', async () => {
  const d = await makeDesk();
  const { jar } = await signIn(d, 'admin');
  const { text } = await page(d, 'GET', '/', { jar });
  assert.equal(text.match(/id="feedback"/g).length, 1);
  assert.ok(!text.includes('class="backlink"'));
});

test('History lists answered and closed cards with the decision and who closed them; Waiting does not', async () => {
  const d = await makeDesk();
  await seedCard(d, { title: 'Still open' });
  const answered = await seedCard(d, { title: 'Was answered' });
  const closed = await seedCard(d, { title: 'Was closed' });
  const { jar } = await signIn(d, 'admin');
  const csrf = csrfIn((await page(d, 'GET', `/cards/${answered.id}`, { jar })).text);
  await page(d, 'POST', `/cards/${answered.id}/answer`, { jar, form: { csrf, choice: 'pass' } });
  await d.call('POST', `/api/cards/${closed.id}/close`, { token: await d.personToken('admin') });
  // Past the few minutes a just-answered card stays in the inbox.
  d.clock.t += 11 * 60 * 1000;

  const waiting = await page(d, 'GET', '/', { jar });
  assert.ok(waiting.text.includes('Still open') && !waiting.text.includes('Was answered') && !waiting.text.includes('Was closed'));
  assert.ok(waiting.text.includes('href="/?view=history"'));

  const history = await page(d, 'GET', '/?view=history', { jar });
  assert.equal(history.status, 200);
  assert.ok(!history.text.includes('Still open'));
  assert.ok(history.text.includes('Was answered') && history.text.includes('<span class="choice">pass</span>'));
  assert.ok(history.text.includes('Was closed') && history.text.includes('Closed by'));
  assert.match(history.text, /aria-current="page"><svg class="icon"[^>]*>.*?<\/svg><span class="label">History/);

  const closedPage = await page(d, 'GET', `/cards/${closed.id}`, { jar });
  assert.ok(closedPage.text.includes('This card is closed and takes no more answers. Closed by'));

  assert.equal((await page(d, 'GET', '/?view=nope', { jar })).status, 400);
});

test('the places are one bar on a phone and one row on a wide screen, with the pending count', async () => {
  const d = await makeDesk();
  const card = await seedCard(d, { title: 'A card' });
  const { jar } = await signIn(d, 'trainer');
  // Icons are drawn beside each place's name; the comparison reads the links without them.
  const noIcons = (html) => html.replace(/<svg class="icon"[^>]*>.*?<\/svg>/g, '').replace(/<span class="label">([^<]*)<\/span>/g, '$1');
  // The phone bar, as in a mail app: a menu holding every place, the search field, and the next pending card.
  const sheet = (text) => noIcons(/<nav class="sheet" aria-label="Main">(.*?)<\/nav>/.exec(text)[1]);
  const places = (current) => [['/', 'Inbox'], ['/?view=history', 'History'], ['/preferences', 'Settings']]
    .map(([href, label]) => `<a href="${href}"${label === current ? ' aria-current="page"' : ''}>${label}${href === '/' ? '<span class="count" id="count-menu"></span>' : ''}</a>`)
    .join('');
  const list = await page(d, 'GET', '/?view=history', { jar });
  assert.ok(list.text.includes('viewport-fit=cover'));
  assert.equal(sheet(list.text), places('History'));
  assert.ok(list.text.includes('<summary class="btn btn-circle" aria-label="Menu">'));
  assert.match(list.text, /<form class="search" method="get" action="\/" role="search">/);
  assert.match(noIcons(list.text), /<a class="act btn btn-circle btn-primary" href="\/next" aria-label="Next pending card"><span class="count" id="count-bar">1<\/span><\/a>/);
  assert.ok(list.text.includes('<span class="where" aria-hidden="true">History</span>'));
  assert.ok(list.text.includes('<script src="/static/refresh.js" defer></script>'));
  assert.ok(list.text.includes('data-l-pull="Pull to refresh"'));
  const cardPage = await page(d, 'GET', `/cards/${card.id}`, { jar });
  assert.equal(sheet(cardPage.text), places('Inbox'));
  assert.ok(noIcons(cardPage.text).includes('<nav class="places" aria-label="Main"><a href="/" aria-current="page">Inbox<span class="count" id="count-top">1</span></a>'));
  assert.ok(cardPage.text.includes('<details class="account"><summary'));
  assert.equal(cardPage.text.includes('class="updown"'), false, 'no other card to move to');
  assert.equal(cardPage.text.includes('/static/refresh.js'), false);
  assert.equal((await page(d, 'GET', '/static/refresh.js')).status, 200);
  // The bar's action opens the first pending card, or the inbox when nothing waits.
  const next = await page(d, 'GET', '/next', { jar });
  assert.equal(next.status, 303);
  assert.equal(next.res.headers.get('location'), `/cards/${card.id}`);
});

test('a card links on to the next pending card, and Settings holds what the account menu does', async () => {
  const d = await makeDesk();
  const first = await seedCard(d, { title: 'First' });
  d.clock.t += 1000; // a later created_at, so the inbox order does not depend on the random ids
  const second = await seedCard(d, { title: 'Second' });
  const { jar } = await signIn(d, 'admin');
  const card = await page(d, 'GET', `/cards/${first.id}`, { jar });
  // Arrows move to the card above and below in the inbox (newest first); the last card has nothing below it.
  assert.ok(card.text.includes(`<a class="btn btn-ghost btn-square" href="/cards/${second.id}" aria-label="Previous card" title="Previous card">`));
  assert.ok(card.text.includes('<span class="btn btn-ghost btn-square btn-disabled" aria-disabled="true" aria-label="Next card">'));
  const above = await page(d, 'GET', `/cards/${second.id}`, { jar });
  assert.ok(above.text.includes(`<a class="btn btn-ghost btn-square" href="/cards/${first.id}" aria-label="Next card" title="Next card">`));
  const prefs = await page(d, 'GET', '/preferences', { jar });
  assert.equal(prefs.status, 200);
  const body = /<main>(.*?)<\/main>/s.exec(prefs.text)[1];
  assert.ok(body.includes('data-theme-toggle') && body.includes('href="/settings"') && body.includes('action="/logout"'));
  assert.equal((await page(d, 'GET', '/preferences')).status, 302);
});

test('the menu shows the project name or logo and the tab its icon when the deployment sets them', async () => {
  const d = await makeDesk();
  const { jar } = await signIn(d, 'superadmin');
  let res = await page(d, 'GET', '/', { jar });
  assert.match(res.text, /<a class="brand" href="\/">Review desk<\/a>/);
  assert.equal(res.text.includes('rel="icon"'), false);
  Object.assign(d.env, { DESK_PROJECT_NAME: 'Acme', DESK_FAVICON: 'https://cdn.example.com/f.png' });
  res = await page(d, 'GET', '/', { jar });
  assert.match(res.text, /<a class="brand" href="\/">Acme<\/a>/);
  assert.ok(res.text.includes('<link rel="icon" href="https://cdn.example.com/f.png">'));
  Object.assign(d.env, { DESK_PROJECT_LOGO: 'https://cdn.example.com/logo.svg' });
  res = await page(d, 'GET', '/preferences', { jar });
  assert.ok(res.text.includes('<img class="brand-logo" src="https://cdn.example.com/logo.svg" alt="Acme">'));
  for (const id of ['project', 'look', 'agents', 'models', 'account']) assert.ok(res.text.includes(`<section class="set-card" id="${id}"`), id);
  Object.assign(d.env, { DESK_PROJECT_LOGO: 'javascript:alert(1)' });
  res = await page(d, 'GET', '/', { jar });
  assert.equal(res.text.includes('javascript:'), false, 'only https addresses are used');
});

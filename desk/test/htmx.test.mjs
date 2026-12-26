import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HTMX_PATH, makeDesk, sha256 } from './helpers.mjs';

const ORIGIN = 'https://desk.example.com';

const cookieHeader = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

async function send(d, method, path, { jar, form, hx = false, origin = ORIGIN, headers: extra = {} } = {}) {
  const headers = { ...extra };
  if (jar) headers.cookie = cookieHeader(jar);
  if (hx) headers['hx-request'] = 'true';
  let body;
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
    if (origin) headers.origin = origin;
  }
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body, redirect: 'manual' }), d.env, d.ctx);
  return { res, status: res.status, text: await res.text() };
}

async function signIn(d, role) {
  const start = await send(d, 'GET', '/login');
  const target = new URL(start.res.headers.get('location'));
  const loginCookie = start.res.headers.getSetCookie()[0].split(';')[0].split('=').slice(1).join('=');
  d.issuer.nextIdToken = await d.personToken(role, { nonce: target.searchParams.get('nonce') });
  const back = await send(d, 'GET', `/auth/callback?code=abc&state=${target.searchParams.get('state')}`, {
    jar: { desk_login: loginCookie },
  });
  const session = back.res.headers.getSetCookie().find((c) => c.startsWith('desk_session='));
  return { desk_session: session.split(';')[0].split('=').slice(1).join('=') };
}

async function seedCard(d, over = {}) {
  const agent = await d.agentToken('planner');
  const { body } = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'judge_label', title: 'Label this', body_md: 'Body', options: ['pass', 'fail'], ...over },
  });
  return body;
}

const csrfIn = (html) => [...html.matchAll(/name="csrf" value="([^"]+)"/g)].at(-1)[1];
const hrefsOf = (html) => [...html.matchAll(/ href="([^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
const titlesIn = (html) => [...html.matchAll(/class="row[^"]*"[^>]*>[\s\S]*?<span class="title">(?:<span class="tag[^"]*">[^<]*<\/span>)*([^<]*)</g)].map((m) => m[1]);

test('/static/htmx.min.js is served with its type, a long cache and the bytes the vendor README names', async () => {
  const d = await makeDesk();
  const { res, text } = await send(d, 'GET', '/static/htmx.min.js');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/javascript');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(sha256(text), sha256(readFileSync(HTMX_PATH)));
  const readme = readFileSync(new URL('../vendor/README.md', import.meta.url), 'utf8');
  const named = [...readme.matchAll(/^\| `htmx\.min\.js`.*`([0-9a-f]{64})`/gm)].map((m) => m[1]);
  assert.deepEqual(named, [sha256(text)]);
  assert.equal(text.length, readFileSync(HTMX_PATH).length, 'the file is ASCII, so text and bytes have one length');
  assert.equal((await send(d, 'POST', '/static/htmx.min.js')).status, 404);
});

test('pages load htmx from the desk, configure it, and the CSP allows no inline script or eval', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'admin');
  const { res, text } = await send(d, 'GET', '/', { jar });
  assert.ok(text.includes('<script src="/static/htmx.min.js" defer></script>'));
  const meta = /<meta name="htmx-config" content='([^']*)'>/.exec(text);
  const config = JSON.parse(meta[1]);
  assert.equal(config.allowEval, false);
  assert.equal(config.selfRequestsOnly, true);
  assert.equal(config.includeIndicatorStyles, false);
  assert.ok(config.responseHandling.some((r) => r.error === true && r.swap === true));
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(text), 'no inline script');
  const csp = res.headers.get('content-security-policy');
  const directives = Object.fromEntries(csp.split(';').map((p) => p.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(directives['script-src'], ["'self'"]);
  assert.ok(!csp.includes("'unsafe-inline'") && !csp.includes("'unsafe-eval'"));
  const error = await send(d, 'GET', '/cards/missing', { jar });
  assert.deepEqual(error.res.headers.get('content-security-policy'), csp);
});

test('the answer form sends itself on a change with htmx and still posts without it', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  const jar = await signIn(d, 'trainer');
  const { text } = await send(d, 'GET', `/cards/${card.id}`, { jar });
  assert.ok(text.includes(`<form class="answer-form" id="answer-form" method="post" action="/cards/${card.id}/answer" hx-post="/cards/${card.id}/answer" hx-trigger="change delay:400ms, desk-send" hx-swap="none"`));
  assert.ok(text.includes('<section id="answers">'));
  // Nothing to press with the script on; the button is there only without it.
  assert.match(text, /<noscript><div class="status"><button type="submit" class="btn btn-primary">Send answer<\/button><\/div><\/noscript>/);
  assert.doesNotMatch(text.replace(/<noscript>[\s\S]*?<\/noscript>/g, ''), /type="submit"[^>]*>Send answer/);
});

test('with htmx each change is sent and stays on the card; a correction is a new answer; both are stored and noticed', async () => {
  const d = await makeDesk();
  const card = await seedCard(d, { callback_url: 'https://hooks.example.com/desk' });
  const jar = await signIn(d, 'trainer');
  const csrf = csrfIn((await send(d, 'GET', `/cards/${card.id}`, { jar })).text);

  const first = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf, choice: 'pass', note: 'fine <b>' } });
  assert.equal(first.status, 200);
  assert.equal(first.res.headers.get('hx-redirect'), null);
  assert.ok(!first.text.includes('<html') && !first.text.includes('<section id="answers">'));
  assert.match(first.text, /id="send-status" role="status" aria-live="polite" hx-swap-oob="true"><b>Sent to the agent · /);
  assert.ok(first.text.includes('<div id="feedback" aria-live="polite" hx-swap-oob="true"></div>'));
  assert.ok(first.text.includes('id="card-meta" hx-swap-oob="true"') && first.text.includes('>answered</span>'));
  assert.equal(first.res.headers.get('vary'), 'HX-Request');
  d.clock.t += 1000;
  const second = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf, choice: 'fail', note: 'fine <b>' } });
  await d.settle();
  assert.equal(second.status, 200);

  const rows = (await d.db.prepare('SELECT choice, note FROM answers WHERE card_id = ? ORDER BY created_at').bind(card.id).all()).results;
  assert.deepEqual(rows.map((r) => [r.choice, r.note]), [['pass', 'fine <b>'], ['fail', 'fine <b>']]);
  assert.equal(d.calls.filter((c) => c.url === 'https://hooks.example.com/desk').length, 2);

  // The timeline shows both answers in order, the second marked corrected, and the form fills from the last.
  const page = (await send(d, 'GET', `/cards/${card.id}`, { jar })).text;
  assert.ok(page.includes('corrected 1×'));
  assert.equal((page.match(/<div class="answer">/g) ?? []).length, 2);
  const timeline = page.slice(page.indexOf('class="timeline-list"'));
  assert.ok(timeline.indexOf('class="choice">pass<') < timeline.indexOf('class="choice">fail<'));
  assert.match(page, /name="choice" value="fail" checked/);
});

test('an answer without HX-Request still redirects', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  const jar = await signIn(d, 'trainer');
  const csrf = csrfIn((await send(d, 'GET', `/cards/${card.id}`, { jar })).text);
  const sent = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { csrf, choice: 'pass' } });
  assert.equal(sent.status, 303);
  assert.equal(sent.res.headers.get('location'), '/?done=1');
});

test('errors for an htmx request are fragments with the right status, aimed at #feedback', async () => {
  const d = await makeDesk();
  const card = await seedCard(d);
  const jar = await signIn(d, 'trainer');
  const csrf = csrfIn((await send(d, 'GET', `/cards/${card.id}`, { jar })).text);
  const check = (r, status) => {
    assert.equal(r.status, status);
    assert.ok(r.text.startsWith('<p class="error alert alert-error alert-soft" role="alert">') && !r.text.includes('<html'));
    assert.equal(r.res.headers.get('hx-retarget'), '#feedback');
    assert.equal(r.res.headers.get('hx-reswap'), 'innerHTML');
  };
  check(await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf: 'nope', choice: 'pass' } }), 403);
  check(await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, origin: 'https://evil.example.com', form: { csrf, choice: 'pass' } }), 403);
  check(await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf, choice: 'maybe' } }), 400);
  check(await send(d, 'GET', '/?kind=nonsense', { jar, hx: true }), 400);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
});

test('an htmx request without a session is told to go to /login', async () => {
  const d = await makeDesk();
  const r = await send(d, 'GET', '/', { hx: true });
  assert.equal(r.status, 401);
  assert.equal(r.res.headers.get('hx-redirect'), '/login');
});

test('GET /?kind= filters, as a page and as a fragment', async () => {
  const d = await makeDesk();
  await seedCard(d, { kind: 'judge_label', title: 'Judge me' });
  await seedCard(d, { kind: 'plan_draft', title: 'Plan me' });
  const jar = await signIn(d, 'admin');

  const full = await send(d, 'GET', '/?kind=plan_draft', { jar });
  assert.ok(full.text.startsWith('<!doctype html>'));
  assert.deepEqual(titlesIn(full.text), ['Plan me']);

  const frag = await send(d, 'GET', '/?kind=plan_draft', { jar, hx: true });
  assert.ok(!frag.text.includes('<html') && !frag.text.includes('<nav'));
  assert.deepEqual(titlesIn(frag.text), ['Plan me']);
  assert.ok(frag.text.includes('<div id="rows"></div>'));
  assert.deepEqual(titlesIn((await send(d, 'GET', '/', { jar, hx: true })).text).sort(), ['Judge me', 'Plan me']);
});

test('paging returns the next page, and an htmx request gets only the rows and the next link', async () => {
  const d = await makeDesk();
  for (const n of [1, 2, 3, 4, 5]) {
    d.clock.t += 1000;
    await seedCard(d, { title: `Card ${n}` });
  }
  d.clock.t += 1000;
  await seedCard(d, { title: 'Card 6' });
  const jar = await signIn(d, 'admin');

  const first = await send(d, 'GET', '/?limit=2', { jar });
  assert.deepEqual(titlesIn(first.text), ['Card 6', 'Card 5']);
  const next = hrefsOf(first.text).find((h) => h.startsWith('/?before='));
  const nextUrl = new URL(next, ORIGIN);
  assert.equal(nextUrl.searchParams.get('limit'), '2');

  const second = await send(d, 'GET', next, { jar, hx: true });
  assert.ok(!second.text.includes('<html') && !second.text.includes('<h2>'));
  assert.deepEqual(titlesIn(second.text), ['Card 4', 'Card 3']);
  assert.ok(second.text.includes('id="more" hx-swap-oob="true"'));
  const third = hrefsOf(second.text).find((h) => h.startsWith('/?before='));
  const last = await send(d, 'GET', third, { jar, hx: true });
  assert.deepEqual(titlesIn(last.text), ['Card 2', 'Card 1']);
  assert.ok(last.text.endsWith('<p id="more" hx-swap-oob="true"></p>'), 'no link after the last page');
});

test('paging does not skip or repeat cards that share a created_at', async () => {
  const d = await makeDesk();
  for (const n of [1, 2, 3, 4, 5]) await seedCard(d, { title: `Same ${n}` });
  const jar = await signIn(d, 'admin');
  const seen = [];
  let path = '/?limit=2';
  for (let i = 0; i < 5 && path; i += 1) {
    const r = await send(d, 'GET', path, { jar, hx: true });
    seen.push(...titlesIn(r.text));
    path = hrefsOf(r.text).find((h) => h.startsWith('/?before=')) ?? null;
  }
  assert.deepEqual(seen.sort(), ['Same 1', 'Same 2', 'Same 3', 'Same 4', 'Same 5']);
});

test('the filter and load-more controls are plain links that work without htmx', async () => {
  const d = await makeDesk();
  for (const n of [1, 2, 3]) await seedCard(d, { title: `Link ${n}` });
  const jar = await signIn(d, 'admin');
  const { text } = await send(d, 'GET', '/?limit=2', { jar });
  // Trace notes ask nothing, so only Other offers a filter for them.
  assert.ok(!text.includes('k-trace_note" href='));
  const other = await send(d, 'GET', '/?view=other', { jar });
  assert.ok(other.text.includes('<a class="k-trace_note only-icon" href="/?kind=trace_note&amp;view=other" title="Trace notes">'));
  assert.ok(hrefsOf(text).some((h) => h.startsWith('/?before=')));
});

test('kind filters are plain links, so the selected filter follows the page you are on', async () => {
  const d = await makeDesk();
  await seedCard(d, { kind: 'judge_label', title: 'Judge me' });
  const jar = await signIn(d, 'admin');
  const page = await send(d, 'GET', '/?kind=judge_label&view=history', { jar });
  const filters = /<nav class="filters"[^>]*>(.*?)<\/nav>/.exec(page.text)[1];
  assert.equal(filters.includes('hx-get'), false);
  // The chosen filter shows its name; the others only their icon, named for a screen reader and on hover.
  assert.match(filters, /<a class="k-judge_label" href="\/\?kind=judge_label&amp;view=history" aria-current="true"><svg[^>]*>.*?<\/svg><span class="label">Judge labels<\/span><\/a>/);
  assert.match(filters, /<a class="all only-icon" href="\/\?view=history" title="All kinds"><svg[^>]*>.*?<\/svg><span class="sr-only">All kinds<\/span><\/a>/);
  assert.match(page.text, /<a href="\/\?view=history" aria-current="page"><svg class="icon"[^>]*>.*?<\/svg><span class="label">History<\/span><\/a>/, 'the navigation marks the place');
});

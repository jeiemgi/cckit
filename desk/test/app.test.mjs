// The desk app at /app: its page, the JSON it reads, and sending rows from it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk, png } from './helpers.mjs';
import { ORIGIN, send, signIn } from './session-helpers.mjs';

const ITEMS = [
  { id: 'a', label: 'First row', options: ['yes', 'no'] },
  { id: 'b', label: 'Second row', body_md: 'Some **text**.', options: [{ label: 'yes', detail: 'Do it.', pros: ['Fast.'] }, 'no'] },
];
const cookie = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

async function desk() {
  const d = await makeDesk();
  const token = await d.agentToken();
  const create = async (extra) => (await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'A card', ...extra } })).body;
  const jar = await signIn(d, 'trainer');
  const get = async (path) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { headers: { cookie: cookie(jar) } }), d.env, d.ctx);
    return { status: res.status, res, body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
  };
  const post = async (id, body, headers = {}) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/cards/${id}/answer`, {
      method: 'POST', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: JSON.stringify(body),
    }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  return { d, token, create, get, post, jar };
}

test('the page loads the app script and stylesheet; signed out, it goes to sign-in', async () => {
  const { d, get } = await desk();
  const page = await get('/app');
  assert.equal(page.status, 200);
  assert.ok(page.body.includes('<script type="module" src="/static/app.js"></script>'));
  assert.ok(page.body.includes('href="/static/app.css"'));
  // The mode script runs before the stylesheet, so <html data-theme> is set before the page paints.
  assert.ok(page.body.indexOf('<script src="/static/app-mode.js"></script>') < page.body.indexOf('href="/static/app.css"'));
  assert.ok(page.body.includes('<script src="/static/app-mode.js"></script>'));
  assert.match(page.res.headers.get('content-security-policy'), /script-src 'self'/);
  const out = await send(d, 'GET', '/app');
  assert.equal(out.status, 302);
  assert.equal(out.res.headers.get('location'), '/login?next=/app');
  const api = await send(d, 'GET', '/app/api/inbox');
  assert.equal(api.status, 401);
  const js = await send(d, 'GET', '/static/app.js');
  assert.equal(js.status, 200);
  assert.equal(js.res.headers.get('content-type'), 'text/javascript');
  const mode = await send(d, 'GET', '/static/app-mode.js');
  assert.equal(mode.status, 200);
  assert.match(mode.text, /root\.dataset\.theme =/);
  const css = await send(d, 'GET', '/static/app.css');
  assert.equal(css.res.headers.get('content-type'), 'text/css; charset=utf-8');
});

test('the inbox lists live cards with their rows, state and the rounds they replaced', async () => {
  const { create, get, post } = await desk();
  const one = await create({ title: 'Round one', items: ITEMS });
  await post(one.id, { choices: { a: 'yes' } });
  const two = await create({ title: 'Round two', items: ITEMS, replaces: one.id });
  const single = await create({ title: 'One choice', options: ['pass', 'fail'] });
  const { body } = await get('/app/api/inbox');
  const byId = Object.fromEntries(body.cards.map((c) => [c.id, c]));
  assert.equal(byId[two.id].status, 'open');
  assert.equal(byId[two.id].state, 'your_turn');
  assert.equal(byId[two.id].pending, 2);
  assert.equal(byId[two.id].topic, one.id);
  assert.equal(byId[two.id].round, 2);
  assert.equal(byId[one.id].status, 'replaced');
  assert.equal(byId[one.id].answers.length, 1);
  // The inbox carries summaries; the card read whole has each row's text and option details.
  const b = (await get(`/app/api/cards/${two.id}`)).body.items[1];
  assert.equal(b.body_html.includes('<strong>text</strong>'), true);
  assert.deepEqual(b.options[0], { label: 'yes', detail: 'Do it.', pros: ['Fast.'], cons: [] });
  // A card without rows is one question.
  assert.deepEqual(byId[single.id].items.map((i) => i.id), ['_']);
});

test('sending one row keeps the rows sent before; the card reports what is left', async () => {
  const { create, post, token, d } = await desk();
  const card = await create({ items: ITEMS });
  let r = await post(card.id, { choices: { a: 'yes' }, version: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.pending, 1);
  r = await post(card.id, { notes: { b: 'Not sure' }, version: 1 });
  assert.equal(r.body.pending, 0);
  assert.equal(r.body.state, 'sent');
  const api = (await d.call('GET', `/api/cards/${card.id}`, { token })).body;
  const last = api.answers.at(-1);
  assert.deepEqual(last.choices, { a: 'yes' });
  assert.deepEqual(last.item_notes, { b: 'Not sure' });
});

test('a one-choice card is answered through its single row', async () => {
  const { create, post, token, d } = await desk();
  const card = await create({ options: ['pass', 'fail'] });
  const r = await post(card.id, { choices: { _: 'pass' }, version: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'sent');
  assert.equal((await d.call('GET', `/api/cards/${card.id}`, { token })).body.answers.at(-1).choice, 'pass');
});

test('a stale version is 409 with the fresh card; a cross-site or non-JSON post is refused', async () => {
  const { create, post, d, token } = await desk();
  const card = await create({ items: ITEMS });
  await d.call('PATCH', `/api/cards/${card.id}`, { token, body: { title: 'Changed', note: 'renamed' } });
  const stale = await post(card.id, { choices: { a: 'yes' }, version: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.card.title, 'Changed');
  assert.equal((await post(card.id, { choices: { a: 'yes' } }, { origin: 'https://evil.example.com' })).status, 403);
  assert.equal((await post(card.id, { choices: { a: 'yes' } }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post(card.id, { choices: { a: 'yes' } }, { 'content-type': 'text/plain' })).status, 415);
});

test('me answers the project name, the role and a sign-out token', async () => {
  const { get, d } = await desk();
  d.env.DESK_PROJECT_NAME = 'Acme';
  const { status, body } = await get('/app/api/me');
  assert.equal(status, 200);
  assert.equal(body.project, 'Acme');
  assert.equal(body.role, 'trainer');
  assert.ok(body.logout_csrf.length > 10);
});

test('several rows go in one answer', async () => {
  const { create, post } = await desk();
  const card = await create({ items: ITEMS });
  const { status, body } = await post(card.id, { choices: { a: 'no', b: 'yes' }, notes: { b: 'ok' }, version: 1 });
  assert.equal(status, 200);
  assert.equal(body.pending, 0);
  assert.equal(body.state, 'sent');
});

test('history lists what waits for nothing, folds replaced rounds, searches and pages', async () => {
  const { create, get, post, d, token } = await desk();
  const half = await create({ title: 'Half answered', items: ITEMS });
  await post(half.id, { choices: { a: 'yes' }, version: 1 });
  const full = await create({ title: 'Fully answered', items: ITEMS });
  await post(full.id, { choices: { a: 'yes', b: 'no' }, version: 1 });
  const one = await create({ title: 'Round one', items: ITEMS });
  const two = await create({ title: 'Round two', items: ITEMS, replaces: one.id });
  await post(two.id, { choices: { a: 'no', b: 'no' }, version: 1 });
  const untouched = await create({ title: 'Nobody answered' });
  const closed = await create({ title: 'Closed by its agent' });
  await d.call('POST', `/api/cards/${closed.id}/close`, { token });
  const { status, body } = await get('/app/api/history');
  assert.equal(status, 200);
  const titles = body.cards.filter((c) => c.status !== 'replaced').map((c) => c.title);
  assert.deepEqual(titles.sort(), ['Closed by its agent', 'Fully answered', 'Round two'].sort());
  assert.ok(body.cards.some((c) => c.id === one.id && c.status === 'replaced'), 'the replaced round comes with its successor');
  assert.ok(!titles.includes(untouched.title) && !titles.includes(half.title));
  assert.equal(body.next, null);
  const found = (await get('/app/api/history?q=round')).body.cards.filter((c) => c.status !== 'replaced');
  assert.deepEqual(found.map((c) => c.title), ['Round two']);
  const none = (await get('/app/api/history?q=%25')).body.cards;
  assert.equal(none.length, 0, 'a % in the search is literal');
});

test('the person confirms that a newer plan replaces an older one', async () => {
  const { create, post, d } = await desk();
  const old = await create({ kind: 'plan_draft', title: 'Plan v1', requested_from: 'Thread A' });
  await post(old.id, { choices: { _: old.options?.[0] ?? 'x' }, version: 1 }).catch(() => {});
  const newer = await create({ kind: 'plan_draft', title: 'Plan v2', requested_from: 'Thread A' });
  const send = async (id, body) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/cards/${id}/replaced`, {
      method: 'POST', headers: { cookie: cookie(await signIn(d, 'admin')), 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body),
    }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await send(newer.id, { by: old.id })).status, 400, 'only a newer card replaces');
  const r = await send(old.id, { by: newer.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'replaced');
  assert.equal(r.body.replaced_by, newer.id);
  assert.equal((await send(old.id, { by: newer.id })).status, 409);
});

test('agents tag a card, the person changes its tags and picks each tag colour', async () => {
  const { create, get, d, token } = await desk();
  const card = await create({ tags: ['Cckit', 'cckit', 'Grok'] });
  assert.deepEqual(card.tags, ['Cckit', 'Grok'], 'a tag repeated in another letter case is dropped');
  assert.equal((await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'x', tags: ['a', 'b', 'c', 'd', 'e', 'f'] } })).status, 400);
  const next = await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'Round two', replaces: card.id } });
  assert.deepEqual(next.body.tags, ['Cckit', 'Grok'], 'a new round keeps the tags of the one it replaces');
  const jar = await signIn(d, 'admin');
  const put = async (path, body) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, {
      method: 'PUT', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body),
    }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  const t = await put(`/app/api/cards/${next.body.id}/tags`, { tags: ['Claude'] });
  assert.equal(t.status, 200);
  assert.deepEqual(t.body.tags, ['Claude']);
  assert.deepEqual((await get(`/app/api/cards/${next.body.id}`)).body.tags, ['Claude']);
  assert.equal((await put('/app/api/tag-colors', { tag: 'Claude', color: 'neon' })).status, 400);
  assert.deepEqual((await put('/app/api/tag-colors', { tag: 'Claude', color: 'purple' })).body.tag_colors, { Claude: 'purple' });
  assert.deepEqual((await get('/app/api/me')).body.tag_colors, { Claude: 'purple' });
  assert.deepEqual((await put('/app/api/tag-colors', { tag: 'Claude', color: null })).body.tag_colors, {});
});

test('settings in the app: project, theme and model scales, each saved by an admin', async () => {
  const { d } = await desk();
  d.env.DESK_PROJECT_NAME = 'From the deployment';
  const jar = await signIn(d, 'admin');
  const call = async (method, path, body) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, {
      method, headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN }, body: body ? JSON.stringify(body) : undefined,
    }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  const s = await call('GET', '/app/api/settings');
  assert.equal(s.status, 200);
  assert.equal(s.body.editable, true);
  assert.equal(s.body.project.name, 'From the deployment');
  assert.ok(s.body.theme.presets.includes('forest'));
  assert.equal((await call('PUT', '/app/api/settings/project', { logo: 'http://x.example/logo.png' })).status, 400);
  const p = await call('PUT', '/app/api/settings/project', { name: 'Acme', favicon: 'https://x.example/f.png' });
  assert.deepEqual(p.body, { name: 'Acme', logo: null, favicon: 'https://x.example/f.png' });
  assert.equal((await call('GET', '/app/api/me')).body.project, 'Acme');
  assert.equal((await call('PUT', '/app/api/settings/project', { name: null })).body.name, null, 'cleared, the desk shows its own name');
  assert.equal((await call('PUT', '/app/api/settings/theme', { preset: 'ocean' })).body.preset, 'ocean');
  const models = (await call('GET', '/app/api/settings/models')).body;
  assert.ok(models.active && models.scales[models.active]);
  assert.equal((await call('PUT', '/app/api/settings/models', { active: models.active, scales: models.scales })).status, 200);
  const page = await d.handler.fetch(new Request(`${ORIGIN}/app`, { headers: { cookie: cookie(jar) } }), d.env, d.ctx);
  assert.doesNotMatch(await page.text(), /DESK_/);
  const trainer = await signIn(d, 'trainer');
  const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/settings/project`, {
    method: 'PUT', headers: { cookie: cookie(trainer), 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ name: 'x' }),
  }), d.env, d.ctx);
  assert.equal(res.status, 403);
});

test('a card carries its links, marks, edits and a note for the whole card', async () => {
  const { d, token, create, get, post } = await desk();
  const card = await create({ title: 'Plan', items: ITEMS, links: ['https://example.com/plan'], irreversible: true, blocking: true });
  await d.call('PATCH', `/api/cards/${card.id}`, { token, body: { title: 'Plan, clearer', note: 'clearer title' } });
  const { body } = await get(`/app/api/cards/${card.id}`);
  assert.deepEqual(body.links, ['https://example.com/plan']);
  assert.equal(body.irreversible, true);
  assert.equal(body.blocking, true);
  assert.deepEqual(body.edits.map((e) => [e.version, e.note]), [[1, 'clearer title']]);
  const earlier = await get(`/app/api/cards/${card.id}/versions/1`);
  assert.equal(earlier.status, 200);
  assert.equal(earlier.body.title, 'Plan');
  assert.deepEqual(earlier.body.items.map((i) => i.id), ['a', 'b']);
  assert.equal((await get(`/app/api/cards/${card.id}/versions/9`)).status, 404);
  // A note for the whole card goes with the rows, and alone.
  const sent = await post(card.id, { choices: { a: 'yes' }, note: 'For all rows.', version: 2 });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.answers.at(-1).note, 'For all rows.');
  const onlyNote = await post(card.id, { note: 'Changed my mind.', version: 2 });
  assert.equal(onlyNote.body.answers.at(-1).note, 'Changed my mind.');
  assert.equal(onlyNote.body.answers.at(-1).choices.a, 'yes');
});

test('an answer an agent drafted shows on the card and the person confirms or discards it', async () => {
  const { d, create, get, jar } = await desk();
  const card = await create({ title: 'Label', options: ['pass', 'fail'] });
  const me = (await get('/app/api/inbox')).body.me;
  const insert = (id, choice) => d.env.DB.prepare(
    "INSERT INTO answer_drafts (id, card_id, grant_id, drafted_by, person_id, card_version, choice, note, created_at, expires_at) VALUES (?, ?, 'g', 'Codex', ?, 1, ?, 'looks fine', '2026-01-01T00:00:00Z', '2999-01-01T00:00:00Z')",
  ).bind(id, card.id, me, choice).run();
  await insert('dr1', 'pass');
  await insert('dr2', 'fail');
  const { body } = await get(`/app/api/cards/${card.id}`);
  assert.deepEqual(body.drafts.map((x) => [x.id, x.by, x.choice, x.stale]), [['dr1', 'Codex', 'pass', false], ['dr2', 'Codex', 'fail', false]]);
  const act = async (id, action, origin = ORIGIN) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/drafts/${id}/${action}`, { method: 'POST', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin }, body: '{}' }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await act('dr1', 'confirm', 'https://evil.example')).status, 403);
  const confirmed = await act('dr1', 'confirm');
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.answers.at(-1).choices._, 'pass');
  assert.deepEqual(confirmed.body.drafts.map((x) => x.id), ['dr2']);
  const discarded = await act('dr2', 'discard');
  assert.deepEqual(discarded.body.drafts, []);
  assert.equal((await act('dr2', 'discard')).status, 409);
});

test('marks, image notes, prototype notes and attached images go with an answer, and a mark can be taken back', async () => {
  const { d, token, create, get, post, jar } = await desk();
  const card = await create({ items: ITEMS });
  const up = (await d.upload(card.id, png(200, 100), { token })).body;
  const img = up.id ?? up.image?.id;
  assert.ok(img, JSON.stringify(up));
  const shown = (await get(`/app/api/cards/${card.id}`)).body;
  assert.equal(shown.images[0].id, img);
  assert.ok(shown.images[0].created_at);

  // JSON: two marks, an image note and a prototype pin, with no row chosen.
  const marks = [{ image_id: img, kind: 'point', x: 0.5, y: 0.5, note: 'Here' }, { image_id: img, kind: 'box', x: 0.1, y: 0.1, w: 0.2, h: 0.3, note: '' }];
  const sent = await post(card.id, { marks, image_notes: { [img]: 'Whole image' }, proto_notes: [{ id: 'n1', page: '/', x: 0.1, y: 0.2, target: 'Button', note: 'Bigger' }] });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const a = sent.body.answers.at(-1);
  assert.deepEqual(a.marks.map((m) => [m.n, m.kind]), [[1, 'point'], [2, 'box']]);
  assert.equal(a.image_notes[img], 'Whole image');
  assert.equal(a.proto_notes[0].note, 'Bigger');

  // A row later keeps the image note and does not send the marks again.
  const later = await post(card.id, { choices: { a: 'yes' } });
  assert.equal(later.body.answers.at(-1).image_notes[img], 'Whole image');
  assert.deepEqual(later.body.answers.at(-1).marks, []);

  // A mark on an image of another card is refused.
  assert.equal((await post(card.id, { marks: [{ image_id: 'nope', kind: 'point', x: 0.1, y: 0.1 }] })).status, 400);

  // Multipart: the same JSON in `data` and an image attached.
  const form = new FormData();
  form.set('data', JSON.stringify({ choices: { b: 'no' } }));
  form.append('images', new Blob([png(10, 10)], { type: 'image/png' }), 'shot.png');
  const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/cards/${card.id}/answer`, { method: 'POST', headers: { cookie: cookie(jar), origin: ORIGIN }, body: form }), d.env, d.ctx);
  assert.equal(res.status, 200);
  const withImage = (await res.json()).answers.at(-1);
  assert.equal(withImage.attached.length, 1);
  assert.match(withImage.attached[0].src, new RegExp(`^/cards/${card.id}/answers/${withImage.id}/images/1$`));
  const file = await d.handler.fetch(new Request(`${ORIGIN}${withImage.attached[0].src}`, { headers: { cookie: cookie(jar) } }), d.env, d.ctx);
  assert.equal(file.status, 200);

  // Taking back a mark hides it; only who placed it may, and only from the same site.
  const withdraw = (body, headers = {}) => d.handler.fetch(new Request(`${ORIGIN}/app/api/cards/${card.id}/marks/withdraw`, { method: 'POST', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: JSON.stringify(body) }), d.env, d.ctx);
  assert.equal((await withdraw({ answer_id: a.id, image_id: img, n: 1 }, { origin: 'https://evil.example' })).status, 403);
  const gone = await withdraw({ answer_id: a.id, image_id: img, n: 1 });
  assert.equal(gone.status, 200);
  const after = (await gone.json()).answers.find((x) => x.id === a.id);
  assert.deepEqual(after.marks.map((m) => m.n), [2]);
  assert.equal((await withdraw({ answer_id: a.id, image_id: img, n: 9 })).status, 404);
  const me = (await get('/app/api/me')).body;
  assert.ok(me.id);
});

test('a form with images from another site, or with no origin, is refused', async () => {
  const { d, create, jar } = await desk();
  const card = await create({ items: ITEMS });
  for (const origin of ['https://evil.example', null]) {
    const form = new FormData();
    form.set('data', JSON.stringify({ choices: { a: 'yes' } }));
    const headers = { cookie: cookie(jar), ...(origin ? { origin } : {}) };
    const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/cards/${card.id}/answer`, { method: 'POST', headers, body: form }), d.env, d.ctx);
    assert.equal(res.status, 403);
  }
});

test('the vault link: only an https DESK_VAULT_URL reaches the app, and the desk reads no secret', async () => {
  const { d, get } = await desk();
  assert.equal((await get('/app/api/me')).body.vault_url, '', 'no vault configured');
  d.env.DESK_VAULT_URL = 'http://vault.example/';
  assert.equal((await get('/app/api/me')).body.vault_url, '', 'plain http is refused');
  d.env.DESK_VAULT_URL = 'javascript:alert(1)';
  assert.equal((await get('/app/api/me')).body.vault_url, '');
  d.env.DESK_VAULT_URL = 'https://vault.example/keys';
  const me = (await get('/app/api/me')).body;
  assert.equal(me.vault_url, 'https://vault.example/keys');
  assert.deepEqual(Object.keys(me).sort(), ['agent', 'desk', 'desks', 'home', 'id', 'logo', 'logout_csrf', 'project', 'role', 'tag_colors', 'tag_suggestions', 'vault_url']);
});

test('an answer with only a note for the whole card counts as sent, as on the desk', async () => {
  const { create, post, get } = await desk();
  const card = await create({ items: ITEMS });
  const r = await post(card.id, { note: 'Let us talk about this instead.', version: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.pending, 0);
  assert.equal(r.body.state, 'sent');
  const inbox = (await get('/app/api/inbox')).body;
  const row = (inbox.cards ?? inbox).find((c) => c.id === card.id);
  assert.ok(!row || row.pending === 0);
});

test('the old addresses open the app: the inbox, a card, the settings', async () => {
  const { d, create, jar } = await desk();
  const card = await create({ items: ITEMS });
  const get = async (path) => d.handler.fetch(new Request(`${ORIGIN}${path}`, { headers: { cookie: cookie(jar) }, redirect: 'manual' }), d.env, d.ctx);
  for (const [path, to] of [['/', '/app'], ['/?classic=1', '/app'], ['/?view=history', '/app'], ['/next', '/app'], [`/cards/${card.id}`, `/app#/c/${card.id}`], ['/settings', '/app#/ajustes'], ['/preferences', '/app#/ajustes'], ['/connections', '/app#/ajustes']]) {
    const res = await get(path);
    assert.ok([302, 303].includes(res.status), `${path} ${res.status}`);
    assert.equal(res.headers.get('location'), to, path);
  }
  // The classic forms are gone.
  const post = await d.handler.fetch(new Request(`${ORIGIN}/cards/${card.id}/answer`, { method: 'POST', headers: { cookie: cookie(jar), origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'choice=a' }), d.env, d.ctx);
  assert.equal(post.status, 404);
});

test('the inbox sends summaries with an ETag; the opened card is read whole', async () => {
  const { create, get, d, jar } = await desk();
  const one = await create({ title: 'Long card', body_md: 'Some **long** text.', items: ITEMS });
  const { body, res } = await get('/app/api/inbox');
  const card = body.cards.find((c) => c.id === one.id);
  assert.equal(card.full, false);
  assert.equal(card.why_html, '');
  assert.equal(card.items.length, 2);
  assert.equal(card.items[1].body_html, '');
  assert.equal(card.items[1].options[0].detail, null);
  assert.deepEqual(card.images, []);
  assert.equal(card.prototype, null);
  const etag = res.headers.get('etag');
  assert.match(etag, /^"[0-9a-f]{24}"$/);
  const again = await d.handler.fetch(new Request(`${ORIGIN}/app/api/inbox`, { headers: { cookie: cookie(jar), 'if-none-match': `W/${etag}` } }), d.env, d.ctx);
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
  const whole = (await get(`/app/api/cards/${one.id}`)).body;
  assert.equal(whole.full, true);
  assert.match(whole.why_html, /<strong>long<\/strong>/);
  assert.match(whole.items[1].body_html, /<strong>text<\/strong>/);
  assert.equal(whole.items[1].options[0].detail, 'Do it.');
});

test('a row answered by marking its image counts as answered, and the agent sees it as no choice', async () => {
  const { d, token, create, get, post } = await desk();
  const card = await create({ items: ITEMS });
  const up = (await d.upload(card.id, png(200, 100), { token, item: 'b' })).body;
  const img = up.id ?? up.image?.id;
  const noted = (await d.upload(card.id, png(200, 100), { token, item: 'a' })).body;
  const notedImg = noted.id ?? noted.image?.id;
  // A mark on row b's image, a blank note on row a's: only b is answered.
  const sent = await post(card.id, { marks: [{ image_id: img, kind: 'point', x: 0.5, y: 0.5, note: 'Too small' }], image_notes: { [notedImg]: '' } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.answers.at(-1).annotated, ['b']);
  assert.equal(sent.body.pending, 1);
  // The inbox summary counts it too.
  const listed = (await get('/app/api/inbox')).body.cards.find((c) => c.id === card.id);
  assert.equal(listed.pending, 1);
  assert.deepEqual(listed.answers.at(-1).annotated, ['b']);
  // An image note alone answers its row as well.
  const both = await post(card.id, { image_notes: { [notedImg]: 'Wrong colour' }, version: card.version });
  assert.equal(both.body.pending, 1, 'the server reads the last answer, which names only row a');
  assert.deepEqual(both.body.answers.at(-1).annotated, ['a']);
  // The agent gets the rows, with no choice for them.
  const read = (await d.call('GET', `/api/cards/${card.id}`, { token })).body;
  assert.deepEqual(read.answers.map((a) => a.annotated_items), [['b'], ['a']]);
  assert.deepEqual(read.answers[0].choices, {});
});

// One press from the inbox (cckit #891): a note that asks nothing is cleared with «Visto», sent as a
// note so it is never read as an approval; a one-question card takes its option directly.
test('a one-press answer clears a note with «Visto» and a one-question card with its option', async () => {
  const { create, post, get } = await desk();
  const note = await create({ kind: 'trace_note', title: 'Vault: signed in' });
  const sent = await post(note.id, { choices: {}, notes: { _: 'Visto' }, version: note.version });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.pending, 0);
  assert.equal(sent.body.answers.at(-1).choices._, undefined);
  assert.equal(sent.body.answers.at(-1).notes._, 'Visto');
  const ask = await create({ title: 'Was it you?', options: ['Fui yo', 'No fui yo'] });
  const picked = await post(ask.id, { choices: { _: 'Fui yo' }, notes: {}, version: ask.version });
  assert.equal(picked.status, 200);
  assert.equal(picked.body.pending, 0);
  assert.equal(picked.body.answers.at(-1).choices._, 'Fui yo');
  const inbox = (await get('/app/api/inbox')).body;
  for (const c of inbox.cards.filter((c) => [note.id, ask.id].includes(c.id))) assert.equal(c.pending, 0);
});

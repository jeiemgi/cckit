// Desks (src/desks.js): one deployment, several organizations. A desk never shows or changes another's cards.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk, png, sha256 } from './helpers.mjs';
import { ORIGIN, send, signIn } from './session-helpers.mjs';
import { deskKey, deskList } from '../src/desks.js';

const cookie = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

async function twoDesks() {
  const d = await makeDesk();
  d.env.DESKS = 'main:Home,lab:Lab';
  const mainAgent = await d.agentToken('main-agent');
  // A token of the lab desk, minted the way scripts/new-agent-token.mjs --desk stores it.
  const labAgent = `dsk_${crypto.randomUUID().replaceAll('-', '')}`;
  await d.db.prepare('INSERT INTO agent_tokens (id, name, token_sha256, created_at, desk_id) VALUES (?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), 'lab-agent', sha256(labAgent), new Date(d.clock.t).toISOString(), 'lab').run();
  const card = async (token, title) =>
    (await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title, options: ['pass', 'fail'] } })).body;
  const mainCard = await card(mainAgent, 'Main card');
  const labCard = await card(labAgent, 'Lab card');
  return { d, mainAgent, labAgent, mainCard, labCard };
}

test('the desk list: main first, bad ids skipped, main always there', () => {
  assert.deepEqual(deskList({ DESKS: 'lab:Lab, main:Home ,Bad Id:x,lab:Again' }), [{ id: 'main', name: 'Home' }, { id: 'lab', name: 'Lab' }]);
  assert.deepEqual(deskList({}), [{ id: 'main', name: null }]);
  assert.equal(deskKey('theme'), 'theme');
  assert.equal(deskKey('theme', 'lab'), 'theme@lab');
});

test('a card lands on its agent token\'s desk; a token made before desks acts on main', async () => {
  const { d, mainCard, labCard } = await twoDesks();
  assert.equal(mainCard.desk_id, 'main');
  assert.equal(labCard.desk_id, 'lab');
  const row = await d.db.prepare('SELECT desk_id FROM agent_tokens WHERE name = ?').bind('main-agent').first();
  assert.equal(row.desk_id, 'main');
});

test('an agent token cannot read, list, change or wait on another desk\'s card', async () => {
  const { d, mainAgent, labAgent, mainCard, labCard } = await twoDesks();
  // Reading and listing.
  assert.equal((await d.call('GET', `/api/cards/${labCard.id}`, { token: mainAgent })).status, 404);
  assert.equal((await d.call('GET', `/api/cards/${mainCard.id}`, { token: labAgent })).status, 404);
  assert.equal((await d.call('GET', `/api/cards/${labCard.id}`, { token: labAgent })).status, 200);
  const mainList = (await d.call('GET', '/api/cards', { token: mainAgent })).body.cards.map((c) => c.title);
  const labList = (await d.call('GET', '/api/cards', { token: labAgent })).body.cards.map((c) => c.title);
  assert.deepEqual(mainList, ['Main card']);
  assert.deepEqual(labList, ['Lab card']);
  // Writing: close, edit, images, wait, replace.
  assert.equal((await d.call('POST', `/api/cards/${labCard.id}/close`, { token: mainAgent })).status, 404);
  assert.equal((await d.call('PATCH', `/api/cards/${labCard.id}`, { token: mainAgent, body: { title: 'x', note: 'n' } })).status, 404);
  assert.equal((await d.upload(labCard.id, png(10, 10), { token: mainAgent })).status, 404);
  assert.equal((await d.call('GET', `/api/cards/${labCard.id}/wait?timeout=0`, { token: mainAgent })).status, 404);
  const replace = await d.call('POST', '/api/cards', { token: mainAgent, body: { kind: 'judge_label', title: 'New', replaces: labCard.id } });
  assert.equal(replace.status, 400);
  assert.equal((await d.db.prepare('SELECT status FROM cards WHERE id = ?').bind(labCard.id).first()).status, 'open');
  // An image of the lab card is not served to the main desk.
  const up = await d.upload(labCard.id, png(10, 10), { token: labAgent });
  assert.equal(up.status, 201);
  assert.equal((await d.get(`/api/cards/${labCard.id}/images/${up.body.id}`, { token: mainAgent })).status, 404);
  assert.equal((await d.get(`/api/cards/${labCard.id}/images/${up.body.id}`, { token: labAgent })).status, 200);
});

test('a person: X-Desk picks the desk, a desk they are not a member of is refused', async () => {
  const { d, labCard } = await twoDesks();
  const call = async (role, path, desk, { method = 'GET', body } = {}) => {
    const headers = { authorization: `Bearer ${await d.personToken(role)}`, 'content-type': 'application/json' };
    if (desk) headers['x-desk'] = desk;
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body: body && JSON.stringify(body) }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  // An admin who is no member of lab sees main only, and gets 403 asking for lab.
  assert.equal((await call('admin', `/api/cards/${labCard.id}`)).status, 404);
  assert.equal((await call('admin', '/api/cards', 'lab')).status, 403);
  assert.deepEqual((await call('admin', '/api/desks')).body.desks.map((x) => x.id), ['main']);
  // A superadmin reaches lab, and makes the admin a member.
  assert.equal((await call('superadmin', `/api/cards/${labCard.id}`, 'lab')).status, 200);
  const added = await call('superadmin', '/api/desks/lab/members', null, { method: 'PUT', body: { person_id: 'admin@example.com', member: true } });
  assert.equal(added.status, 200);
  assert.equal((await call('admin', `/api/cards/${labCard.id}`, 'lab')).status, 200);
  assert.deepEqual((await call('admin', '/api/desks')).body.desks.map((x) => x.id), ['main', 'lab']);
  // Only a superadmin changes members, and only of a desk in the list.
  assert.equal((await call('admin', '/api/desks/lab/members', null, { method: 'PUT', body: { person_id: 'x', member: true } })).status, 403);
  assert.equal((await call('superadmin', '/api/desks/nope/members', null, { method: 'PUT', body: { person_id: 'x', member: true } })).status, 404);
  assert.equal((await call('superadmin', '/api/cards', 'nope')).status, 403);
});

test('the theme and tag colours are per desk; main keeps its stored keys', async () => {
  const { d, mainAgent, labAgent } = await twoDesks();
  const put = (token, preset) => d.call('PUT', '/api/settings/theme', { token, body: { preset } });
  assert.equal((await put(labAgent, 'grape')).status, 200);
  assert.equal((await put(mainAgent, 'ocean')).status, 200);
  assert.equal((await d.call('GET', '/api/settings/theme', { token: labAgent })).body.preset, 'grape');
  assert.equal((await d.call('GET', '/api/settings/theme', { token: mainAgent })).body.preset, 'ocean');
  const keys = (await d.db.prepare("SELECT key FROM settings WHERE key LIKE 'theme%' ORDER BY key").all()).results.map((r) => r.key);
  assert.deepEqual(keys, ['theme', 'theme@lab']);
});

test('the app: the switcher lists the desks, switching sets the cookie, the inbox shows that desk only', async () => {
  const { d, mainCard, labCard } = await twoDesks();
  let jar = await signIn(d, 'superadmin');
  const get = async (path) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { headers: { cookie: cookie(jar) } }), d.env, d.ctx);
    return { status: res.status, res, body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
  };
  const post = async (path, body) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, {
      method: 'POST', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body),
    }), d.env, d.ctx);
    return { status: res.status, res, body: await res.json() };
  };
  const me = (await get('/app/api/me')).body;
  assert.equal(me.desk, 'main');
  assert.deepEqual(me.desks.map((x) => [x.id, x.name]), [['main', 'Home'], ['lab', 'Lab'], ['all', 'All desks']]);
  assert.match(me.desks[1].color, /^#[0-9a-f]{6}$/);
  assert.deepEqual((await get('/app/api/inbox')).body.cards.map((c) => c.id), [mainCard.id]);
  assert.equal((await get(`/app/api/cards/${labCard.id}`)).status, 404);

  const switched = await post('/app/api/desk', { id: 'lab' });
  assert.equal(switched.status, 200);
  const set = switched.res.headers.get('set-cookie');
  assert.match(set, /^desk_current=lab;/);
  assert.match(set, /HttpOnly/);
  jar = { ...jar, desk_current: 'lab' };
  assert.deepEqual((await get('/app/api/inbox')).body.cards.map((c) => c.id), [labCard.id]);
  assert.equal((await get(`/app/api/cards/${mainCard.id}`)).status, 404);
  assert.equal((await post(`/app/api/cards/${mainCard.id}/answer`, { choices: { _: 'pass' } })).status, 404);
  assert.equal((await post('/app/api/desk', { id: 'nope' })).status, 403);
});

test('the app: a person who lost a desk falls back to main; a cookie never opens a desk', async () => {
  const { d, mainCard } = await twoDesks();
  const jar = { ...(await signIn(d, 'trainer')), desk_current: 'lab' };
  const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/inbox`, { headers: { cookie: cookie(jar) } }), d.env, d.ctx);
  assert.deepEqual((await res.json()).cards.map((c) => c.id), [mainCard.id]);
  const post = await d.handler.fetch(new Request(`${ORIGIN}/app/api/desk`, {
    method: 'POST', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ id: 'lab' }),
  }), d.env, d.ctx);
  assert.equal(post.status, 403);
});

test('the old addresses: a card link of another desk switches desk and opens it in the app', async () => {
  const { d, labCard } = await twoDesks();
  const jar = await signIn(d, 'superadmin');
  const open = await send(d, 'GET', `/cards/${labCard.id}`, { jar });
  assert.equal(open.status, 303);
  assert.equal(open.res.headers.get('location'), `/app#/c/${labCard.id}`);
  assert.match(open.res.headers.get('set-cookie'), /^desk_current=lab;/);
  // On the lab desk, the old inbox address sends the person to the app.
  const list = await send(d, 'GET', '/', { jar: { ...jar, desk_current: 'lab' } });
  assert.equal(list.status, 302);
  assert.equal(list.res.headers.get('location'), '/app');
  // Someone who may not use lab gets 404 for the card.
  const trainer = await signIn(d, 'trainer');
  assert.equal((await send(d, 'GET', `/cards/${labCard.id}`, { jar: trainer })).status, 404);
});

test('the app: a person picks a colour per desk in Ajustes; each desk page loads its own', async () => {
  const { d } = await twoDesks();
  const base = await signIn(d, 'superadmin');
  const at = (desk) => ({ ...base, desk_current: desk });
  const send2 = async (method, path, jar, body) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, {
      method, headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin' }, body: body ? JSON.stringify(body) : undefined,
    }), d.env, d.ctx);
    return { status: res.status, text: await res.text() };
  };
  assert.equal((await send2('PUT', '/app/api/settings/theme', at('main'), { preset: 'ocean' })).status, 200);
  assert.equal((await send2('PUT', '/app/api/settings/theme', at('lab'), { preset: 'grape' })).status, 200);
  assert.equal(JSON.parse((await send2('GET', '/app/api/settings', at('main'))).text).theme.preset, 'ocean');
  assert.equal(JSON.parse((await send2('GET', '/app/api/settings', at('lab'))).text).theme.preset, 'grape');
  const { PRESETS } = await import('../src/theme.js');
  const mainPage = (await send2('GET', '/app/home', at('main'))).text;
  const labPage = (await send2('GET', '/app/lab', at('lab'))).text;
  assert.ok(mainPage.includes(PRESETS.ocean.light.primary), 'main loads ocean');
  assert.ok(labPage.includes(PRESETS.grape.light.primary), 'lab loads grape');
  assert.ok(!labPage.includes(PRESETS.ocean.light.primary), 'lab does not load main\'s colour');
  const me = JSON.parse((await send2('GET', '/app/api/me', at('lab'))).text);
  assert.deepEqual(me.desks.map((x) => x.color), [PRESETS.ocean.light.primary, PRESETS.grape.light.primary, null]);
});

test('the app: the current desk theme is served as a stylesheet, so Ajustes recolours the page without a reload', async () => {
  const { d } = await twoDesks();
  const jar = { ...(await signIn(d, 'superadmin')), desk_current: 'lab' };
  const { PRESETS } = await import('../src/theme.js');
  await d.handler.fetch(new Request(`${ORIGIN}/app/api/settings/theme`, {
    method: 'PUT', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ preset: 'grape' }),
  }), d.env, d.ctx);
  const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/theme.css?v=1`, { headers: { cookie: cookie(jar) } }), d.env, d.ctx);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/css/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const css = await res.text();
  assert.ok(css.includes(PRESETS.grape.light.primary));
  const main = await d.handler.fetch(new Request(`${ORIGIN}/app/api/theme.css`, { headers: { cookie: cookie({ ...jar, desk_current: 'main' }) } }), d.env, d.ctx);
  assert.ok(!(await main.text()).includes(PRESETS.grape.light.primary), 'main keeps its own colours');
});

test('the app address names the desk: /app/<slug>, main by its name', async () => {
  const { deskSlug, deskBySlug } = await import('../src/desks.js');
  const env = { DESKS: 'main:Home,lab:Lab' };
  assert.equal(deskSlug(env, 'main'), 'home');
  assert.equal(deskSlug(env, 'lab'), 'lab');
  assert.equal(deskBySlug(env, 'home'), 'main');
  assert.equal(deskBySlug(env, 'main'), 'main');
  assert.equal(deskBySlug(env, 'nope'), null);
  assert.equal(deskSlug({ DESKS: 'main:Lab,lab:Other' }, 'main'), 'main', 'a name taken by another desk id stays main');
  assert.equal(deskSlug({ DESKS: 'main:Café Ñu' }, 'main'), 'cafe-nu');

  const { d, mainCard, labCard } = await twoDesks();
  const base = await signIn(d, 'superadmin');
  const get = async (path, jar = base, headers = {}) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { headers: { cookie: cookie(jar), ...headers }, redirect: 'manual' }), d.env, d.ctx);
    return { status: res.status, res, text: await res.text() };
  };
  // A bare /app goes to the desk last opened (main at first), keeping the query.
  let r = await get('/app?x=1');
  assert.equal(r.status, 302);
  assert.equal(r.res.headers.get('location'), '/app/home?x=1');
  r = await get('/app', { ...base, desk_current: 'lab' });
  assert.equal(r.res.headers.get('location'), '/app/lab');
  // The desk's own address serves its page, names the desk for the page's calls and keeps the choice.
  r = await get('/app/lab');
  assert.equal(r.status, 200);
  assert.match(r.text, /<meta name="desk" content="lab">/);
  assert.match(r.res.headers.get('set-cookie'), /^desk_current=lab;/);
  r = await get('/app/home/', { ...base, desk_current: 'lab' });
  assert.equal(r.status, 200);
  assert.match(r.text, /<meta name="desk" content="main">/);
  // An unknown desk, or one the person may not use, goes back to their own.
  assert.equal((await get('/app/nope')).res.headers.get('location'), '/app/home');
  const trainer = await signIn(d, 'trainer');
  assert.equal((await get('/app/lab', trainer)).res.headers.get('location'), '/app/home');
  // The JSON follows the page's X-Desk, not the cookie: two tabs on two desks.
  const inbox = JSON.parse((await get('/app/api/inbox', { ...base, desk_current: 'main' }, { 'x-desk': 'lab' })).text);
  assert.deepEqual(inbox.cards.map((c) => c.id), [labCard.id]);
  assert.equal((await get('/app/api/inbox', trainer, { 'x-desk': 'lab' })).status, 403);
  const me = JSON.parse((await get('/app/api/me')).text);
  assert.deepEqual(me.desks.map((x) => x.slug), ['home', 'lab', 'all']);
  assert.ok(mainCard);
});

test('signed out, a desk address signs in and comes back to that desk', async () => {
  const { d } = await twoDesks();
  const res = await d.handler.fetch(new Request(`${ORIGIN}/app/lab`, { redirect: 'manual' }), d.env, d.ctx);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/login?next=/app/lab');
});

test('a token with more desks: X-Desk picks one of them, any other is refused, no header keeps its own', async () => {
  const { d, mainAgent, labCard } = await twoDesks();
  d.env.DESKS = 'main:Home,lab:Lab,other:Other';
  const id = (await d.db.prepare('SELECT id FROM agent_tokens WHERE name = ?').bind('main-agent').first()).id;
  await d.db.prepare('INSERT INTO agent_token_desks (token_id, desk_id, added_at) VALUES (?, ?, ?)').bind(id, 'lab', new Date(d.clock.t).toISOString()).run();
  const call = async (method, path, desk, body) => {
    const headers = { authorization: `Bearer ${mainAgent}`, 'content-type': 'application/json' };
    if (desk) headers['x-desk'] = desk;
    const res = await d.handler.fetch(new Request(`https://desk.example.com${path}`, { method, headers, body: body && JSON.stringify(body) }), d.env, d.ctx);
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  // Creating and listing follow X-Desk.
  const made = await call('POST', '/api/cards', 'lab', { kind: 'judge_label', title: 'Made on lab', options: ['pass', 'fail'] });
  assert.equal(made.status, 201);
  assert.equal(made.body.desk_id, 'lab');
  assert.deepEqual((await call('GET', '/api/cards', 'lab')).body.cards.map((c) => c.title).sort(), ['Lab card', 'Made on lab']);
  assert.deepEqual((await call('GET', '/api/cards')).body.cards.map((c) => c.title), ['Main card']);
  assert.equal((await call('GET', '/api/cards', 'other')).status, 403);
  assert.deepEqual((await call('GET', '/api/desks')).body.desks.map((x) => x.id), ['main', 'lab']);
  // A card id of a desk the token may use is found without the header, so old links and waits keep working.
  assert.equal((await call('GET', `/api/cards/${labCard.id}`)).status, 200);
  assert.equal((await call('GET', `/api/cards/${labCard.id}/wait?timeout=0`)).status, 204);
  // Unread answers and the list stay per desk.
  assert.equal((await call('GET', '/api/answers/unread', 'lab')).status, 200);
});

test('a card moved to another desk: a token without that desk no longer finds it', async () => {
  const { d, mainAgent, mainCard } = await twoDesks();
  await d.db.prepare("UPDATE cards SET desk_id = 'lab' WHERE id = ?").bind(mainCard.id).run();
  assert.equal((await d.call('GET', `/api/cards/${mainCard.id}`, { token: mainAgent })).status, 404);
});

test('All: a person who may use every desk sees both desks\' cards, and an answer lands on the card\'s own desk', async () => {
  const { d, labAgent, mainCard, labCard } = await twoDesks();
  const base = await signIn(d, 'superadmin');
  const req = async (method, path, { jar = base, headers = {}, body } = {}) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, {
      method, redirect: 'manual', body: body && JSON.stringify(body),
      headers: { cookie: cookie(jar), ...(body ? { 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin' } : {}), ...headers },
    }), d.env, d.ctx);
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, res, body: type.includes('json') ? await res.json() : await res.text() };
  };
  const onAll = { 'x-desk': 'all' };
  // The switcher offers All last; its page names it for the page's calls.
  const me = (await req('GET', '/app/api/me', { headers: onAll })).body;
  assert.deepEqual(me.desks.map((x) => [x.id, x.slug, Boolean(x.all)]), [['main', 'home', false], ['lab', 'lab', false], ['all', 'all', true]]);
  assert.equal(me.desk, 'all');
  assert.equal(me.home, 'main');
  const page = await req('GET', '/app/all');
  assert.equal(page.status, 200);
  assert.match(page.body, /<meta name="desk" content="all">/);
  assert.match(page.res.headers.get('set-cookie'), /^desk_current=all;/);
  // The inbox lists both desks' cards, each naming its desk.
  const inbox = (await req('GET', '/app/api/inbox', { headers: onAll })).body.cards;
  assert.deepEqual(inbox.map((c) => [c.id, c.desk]).sort(), [[mainCard.id, 'main'], [labCard.id, 'lab']].sort());
  // A lab card opens and is answered from All; the answer is the lab card's, and the lab agent reads it.
  assert.equal((await req('GET', `/app/api/cards/${labCard.id}`, { headers: onAll })).body.desk, 'lab');
  const sent = await req('POST', `/app/api/cards/${labCard.id}/answer`, { headers: onAll, body: { choices: { _: 'pass' } } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const unread = (await d.call('GET', '/api/answers/unread', { token: labAgent })).body;
  assert.deepEqual(unread.answers.map((a) => a.card_id), [labCard.id]);
  const read = (await d.call('GET', `/api/cards/${labCard.id}`, { token: labAgent })).body;
  assert.equal(read.answers.at(-1).choice, 'pass');
  // Postponing from All is stored on the card too; history lists both desks.
  assert.equal((await req('POST', `/app/api/cards/${mainCard.id}/postpone`, { headers: onAll, body: { until: null } })).status, 200);
  assert.deepEqual((await req('GET', '/app/api/history', { headers: onAll })).body.cards.map((c) => c.id), [labCard.id]);
  // A card link opened while on All stays on All.
  const link = await req('GET', `/cards/${labCard.id}`, { jar: { ...base, desk_current: 'all' } });
  assert.equal(link.status, 303);
  assert.equal(link.res.headers.get('set-cookie'), null);
  // Switching to All and back works through the switcher.
  assert.equal((await req('POST', '/app/api/desk', { body: { id: 'all' } })).status, 200);
});

test('All: someone who may not use every desk cannot open it; an agent can never act on it', async () => {
  const { d, mainAgent, labAgent } = await twoDesks();
  const trainer = await signIn(d, 'trainer');
  const req = async (method, path, { jar = trainer, headers = {}, body } = {}) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, {
      method, redirect: 'manual', body: body && JSON.stringify(body),
      headers: { cookie: cookie(jar), ...(body ? { 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin' } : {}), ...headers },
    }), d.env, d.ctx);
    return { status: res.status, res };
  };
  assert.equal((await req('GET', '/app/all')).res.headers.get('location'), '/app/home');
  assert.equal((await req('GET', '/app/api/inbox', { headers: { 'x-desk': 'all' } })).status, 403);
  assert.equal((await req('POST', '/app/api/desk', { body: { id: 'all' } })).status, 403);
  const me = await (await d.handler.fetch(new Request(`${ORIGIN}/app/api/me`, { headers: { cookie: cookie(trainer) } }), d.env, d.ctx)).json();
  assert.ok(!me.desks.some((x) => x.id === 'all'), 'not offered');
  // A stale All cookie falls back to main.
  const fallback = await req('GET', '/app', { jar: { ...trainer, desk_current: 'all' } });
  assert.equal(fallback.res.headers.get('location'), '/app/home');
  // Agent tokens: X-Desk all is refused, even for a token with every desk.
  const id = (await d.db.prepare('SELECT id FROM agent_tokens WHERE name = ?').bind('main-agent').first()).id;
  await d.db.prepare('INSERT INTO agent_token_desks (token_id, desk_id, added_at) VALUES (?, ?, ?)').bind(id, 'lab', new Date(d.clock.t).toISOString()).run();
  for (const token of [mainAgent, labAgent]) {
    const res = await d.handler.fetch(new Request(`${ORIGIN}/api/cards`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-desk': 'all' }, body: JSON.stringify({ kind: 'judge_label', title: 'x', options: ['a', 'b'] }) }), d.env, d.ctx);
    assert.equal(res.status, 403);
  }
  // With one desk only there is no All.
  d.env.DESKS = 'main:Home';
  const su = await signIn(d, 'superadmin');
  const one = await (await d.handler.fetch(new Request(`${ORIGIN}/app/api/me`, { headers: { cookie: cookie(su) } }), d.env, d.ctx)).json();
  assert.deepEqual(one.desks.map((x) => x.id), ['main']);
  // A desk named "all" in DESKS is skipped.
  assert.deepEqual((await import('../src/desks.js')).deskList({ DESKS: 'main:Home,all:Bad' }).map((x) => x.id), ['main']);
});

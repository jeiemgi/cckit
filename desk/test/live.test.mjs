import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIVE_TEXT, makeDesk } from './helpers.mjs';
import { seedCard, send, signIn } from './session-helpers.mjs';

const VERSION = /data-version="([\w-]+)"/;
const POLL = /hx-get="(\/cards\/[^"]+\/version\?v=[\w-]+)"/;

const poll = async (d, path, { jar, version } = {}) => {
  const headers = { 'hx-request': 'true' };
  if (jar) headers.cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  if (version) headers['x-desk-version'] = version;
  const res = await d.handler.fetch(new Request(`https://desk.example.com${path}`, { headers }), d.env, d.ctx);
  return { res, status: res.status, text: await res.text() };
};

test('the list polls every 20 seconds and answers 204 until something changes', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'admin');
  const { card } = await seedCard(d, { title: 'First' });
  const page = (await send(d, 'GET', '/', { jar })).text;
  assert.ok(page.includes('<div id="cards" hx-get="/" hx-trigger="every 20s, desk-visible" data-live="20"'));
  assert.ok(page.includes('<script src="/static/live.js" defer></script>'));
  const version = VERSION.exec(page)[1];

  const same = await poll(d, '/?limit=20', { jar, version });
  assert.deepEqual([same.status, same.text], [204, '']);

  d.clock.t += 1000;
  await seedCard(d, { title: 'Second' }, 'other');
  const added = await poll(d, '/?limit=20', { jar, version });
  assert.equal(added.status, 200);
  assert.ok(added.text.includes('Second'));

  d.db.sqlite.prepare('UPDATE cards SET title = ? WHERE id = ?').run('First, edited', card.id);
  const edited = await poll(d, '/?limit=20', { jar, version: VERSION.exec(added.text)[1] });
  assert.equal(edited.status, 200);
  assert.ok(edited.text.includes('First, edited'));

  const later = (await send(d, 'GET', '/?before=2027-01-01T00%3A00%3A00.000Z', { jar })).text;
  assert.ok(!later.includes('data-live='), 'a later page does not poll');
});

test('a card page is told its card was edited, and is not told about answers', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'admin');
  const { card } = await seedCard(d);
  const page = (await send(d, 'GET', `/cards/${card.id}`, { jar })).text;
  assert.ok(page.includes('hx-trigger="every 20s, desk-visible" hx-swap="outerHTML" data-live'));
  const path = POLL.exec(page)[1];
  assert.equal((await poll(d, path, { jar })).status, 204);

  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('admin'), body: { note: 'x' } });
  assert.equal((await poll(d, path, { jar })).status, 204);

  d.db.sqlite.prepare('UPDATE cards SET body_md = ? WHERE id = ?').run('New body', card.id);
  const notice = await poll(d, path, { jar });
  assert.equal(notice.status, 200);
  assert.ok(notice.text.includes('This card was edited.'));
  assert.ok(notice.text.includes(`<a href="/cards/${card.id}">Reload</a>`));
  assert.ok(!notice.text.includes('New body') && !notice.text.includes('hx-get'), 'no content, no further polling');

  const signedOut = await poll(d, path);
  assert.equal(signedOut.status, 204);
  assert.equal(signedOut.res.headers.get('hx-redirect'), null);
  assert.equal((await poll(d, path, { jar: await signIn(d, 'support') })).status, 403);
});

test('replacing a file of a prototype counts as an edit', async () => {
  const d = await makeDesk();
  Object.assign(d.env, { PROTO_HOST: 'proto.example.com', DESK_ORIGIN: 'https://desk.example.com' });
  const jar = await signIn(d, 'admin');
  const { card } = await seedCard(d);
  const file = `proto/${card.id}/index.html`;
  await d.env.IMAGES.put(file, new TextEncoder().encode('<p>one</p>'));
  const path = POLL.exec((await send(d, 'GET', `/cards/${card.id}`, { jar })).text)[1];
  assert.equal((await poll(d, path, { jar })).status, 204);
  await d.env.IMAGES.put(file, new TextEncoder().encode('<p>two</p>'));
  assert.equal((await poll(d, path, { jar })).status, 200);
});

// static/live.js run against a stand-in document.
function load() {
  const listeners = {};
  const document = {
    visibilityState: 'visible',
    activeElement: null,
    live: [],
    addEventListener: (name, fn) => (listeners[name] = fn),
    querySelectorAll: () => document.live,
  };
  new Function('document', LIVE_TEXT)(document);
  const fire = (name, detail) => {
    const event = { detail, prevented: false, preventDefault: () => (event.prevented = true) };
    listeners[name](event);
    return event;
  };
  return { document, fire };
}

// An element holding `fields` and `rows` list rows.
function element({ live = '20', fields = [], rows = 0, version } = {}) {
  const el = {
    dataset: { live },
    hasAttribute: (name) => name === 'data-live' && live !== null,
    contains: (other) => fields.includes(other),
    querySelector: () => (version ? { dataset: { version } } : null),
    querySelectorAll: (selector) => (selector === '.row' ? Array(rows).fill({}) : fields),
    events: [],
    dispatchEvent: (event) => el.events.push(event.type),
  };
  return el;
}

const field = (value = '') => ({ value, matches: () => true });

const swap = (fire, target, { status = 200, limit = 20, elt = target } = {}) => {
  const detail = { requestConfig: { elt, parameters: { limit } }, target, xhr: { status }, shouldSwap: true };
  fire('htmx:beforeSwap', detail);
  return detail.shouldSwap;
};

test('a hidden tab does not poll, and polls once when it is visible again', () => {
  const { document, fire } = load();
  const list = element();
  document.live = [list];
  assert.equal(fire('htmx:beforeRequest', { elt: list }).prevented, false);

  document.visibilityState = 'hidden';
  assert.equal(fire('htmx:beforeRequest', { elt: list }).prevented, true);
  assert.equal(fire('htmx:beforeRequest', { elt: element({ live: null }) }).prevented, false, 'forms still send');
  fire('visibilitychange');
  assert.deepEqual(list.events, []);

  document.visibilityState = 'visible';
  fire('visibilitychange');
  assert.deepEqual(list.events, ['desk-visible']);

  const offScreen = { ...element(), checkVisibility: () => false };
  assert.equal(fire('htmx:beforeRequest', { elt: offScreen }).prevented, true, 'a list hidden behind a card waits');
});

test('a focused field or typed text is never replaced', () => {
  const { document, fire } = load();
  assert.equal(swap(fire, element({ fields: [field()] })), true);
  assert.equal(swap(fire, element({ fields: [field('half an answer')] })), false);
  const focused = field();
  document.activeElement = focused;
  assert.equal(swap(fire, element({ fields: [focused] })), false);
  // The person's own save is not a poll, so it still swaps.
  assert.equal(swap(fire, element({ fields: [field('x')] }), { elt: element({ live: null }) }), true);
});

test('a poll keeps the rows on screen and a failed one changes nothing', () => {
  const { fire } = load();
  const detail = { elt: element({ rows: 45, version: 'abc' }), headers: {}, parameters: {} };
  fire('htmx:configRequest', detail);
  assert.deepEqual([detail.headers['X-Desk-Version'], detail.parameters.limit], ['abc', 45]);
  assert.equal(swap(fire, element({ rows: 40 }), { limit: 20 }), false, '"Load more" ran while the poll was away');
  assert.equal(swap(fire, element(), { status: 500 }), false);
});

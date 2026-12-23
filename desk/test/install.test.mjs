import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { ICONS, OFFLINE_TEXT, makeDesk, png } from './helpers.mjs';
import { ORIGIN, seedCard, send, signIn } from './session-helpers.mjs';

const get = (d, path) => d.handler.fetch(new Request(`${ORIGIN}${path}`), d.env, d.ctx);

test('the manifest and the icons are served without sign-in, generic unless the deploy sets its own', async () => {
  const d = await makeDesk();
  const plain = await (await get(d, '/manifest.webmanifest')).json();
  assert.deepEqual(
    [plain.name, plain.short_name, plain.display, plain.start_url, plain.scope],
    ['Review desk', 'Review desk', 'standalone', '/', '/'],
  );
  for (const icon of plain.icons) {
    const res = await get(d, icon.src);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal((await res.arrayBuffer()).byteLength, ICONS[icon.sizes.split('x')[0]].byteLength);
  }
  d.env.APP_NAME = 'Team desk';
  d.env.APP_SHORT_NAME = 'Team';
  const own = await (await get(d, '/manifest.webmanifest')).json();
  assert.deepEqual([own.name, own.short_name], ['Team desk', 'Team']);
});

test('APP_ICON_URL is served from the desk, and anything unusable falls back to the built-in icon', async () => {
  let reply = () => new Response(png(512, 512), { headers: { 'content-type': 'image/png' } });
  const d = await makeDesk({ callbackFetch: async () => reply() });
  d.env.APP_ICON_URL = 'https://cdn.example.com/icon.png';
  const size = async () => (await (await get(d, '/icons/icon-180.png')).arrayBuffer()).byteLength;
  assert.equal(await size(), png(512, 512).byteLength);
  reply = () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
  assert.equal(await size(), ICONS[180].byteLength);
  reply = () => new Response('no', { status: 404 });
  assert.equal(await size(), ICONS[180].byteLength);
});

test('every page links the manifest and carries the offline banner; no service worker is registered', async () => {
  const d = await makeDesk();
  const { card } = await seedCard(d, {});
  const jar = await signIn(d, 'admin');
  for (const path of ['/', `/cards/${card.id}`, '/connect']) {
    const { text } = await send(d, 'GET', path, { jar });
    assert.match(text, /<link rel="manifest" href="\/manifest.webmanifest">/);
    assert.match(text, /<link rel="apple-touch-icon" href="\/icons\/icon-180.png">/);
    assert.match(text, /<p id="offline"[^>]* hidden>/);
    assert.match(text, /viewport-fit=cover/);
    assert.ok(!text.includes('serviceWorker'));
  }
  assert.equal((await get(d, '/static/offline.js')).status, 200);
});

// The script against the smallest page it needs.
function page(stored = {}) {
  const handlers = {};
  const data = new Map(Object.entries(stored));
  const localStorage = {
    getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k),
  };
  const note = { value: '', name: 'note' };
  const radios = ['pass', 'fail'].map((value) => ({ value, checked: false }));
  const details = { open: false, setAttribute: () => { details.open = true; } };
  const itemNote = { value: '', name: 'item_note.issue-1', closest: () => details };
  const form = {
    getAttribute: () => '/cards/1/answer',
    matches: () => true,
    closest: () => form,
    querySelector: (sel) => (sel === 'textarea[name=note]' ? note : radios.find((r) => r.checked) ?? null),
    querySelectorAll: (sel) => (sel.startsWith('textarea') ? [note, itemNote] .filter((t) => sel === 'textarea' || t.name.startsWith('item_note.')) : radios),
  };
  const banner = { hidden: true };
  const on = (type, fn) => (handlers[type] ??= []).push(fn);
  const window = { localStorage, addEventListener: on, location: { origin: ORIGIN } };
  const document = { addEventListener: on, querySelectorAll: () => [form], getElementById: () => banner };
  const navigator = { onLine: true };
  vm.runInNewContext(OFFLINE_TEXT, { window, document, navigator, Object });
  const fire = (type, e = {}) => (handlers[type] ?? []).forEach((fn) => fn(e));
  return { data, note, itemNote, details, radios, form, banner, navigator, fire };
}

test('a half-written answer survives a reload and goes once the desk stored it', () => {
  const first = page();
  first.note.value = 'half a thought';
  first.itemNote.value = 'only for this row';
  first.radios[1].checked = true;
  first.fire('input', { target: first.form });
  const again = page(Object.fromEntries(first.data));
  again.fire('DOMContentLoaded');
  assert.equal(again.note.value, 'half a thought');
  assert.equal(again.itemNote.value, 'only for this row');
  assert.equal(again.details.open, true);
  assert.equal(again.radios[1].checked, true);
  const answer = (status) => again.fire('htmx:beforeOnLoad', { detail: { requestConfig: { elt: again.form }, xhr: { status } } });
  for (const refused of [401, 409]) answer(refused);
  assert.equal(again.data.size, 1);
  answer(204);
  assert.equal(again.data.size, 0);
});

test('the banner follows the connection, and offline a desk link stays put', () => {
  const p = page();
  p.fire('htmx:sendError');
  assert.equal(p.banner.hidden, false);
  p.fire('online');
  assert.equal(p.banner.hidden, true);
  p.navigator.onLine = false;
  let stopped = false;
  p.fire('click', { target: { closest: () => ({ target: '', origin: ORIGIN }) }, preventDefault: () => { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(p.banner.hidden, false);
});

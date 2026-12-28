import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ICONS, makeDesk, png } from './helpers.mjs';
import { ORIGIN, send, signIn } from './session-helpers.mjs';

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

test('the app and the connect page link the manifest; no service worker is registered', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'admin');
  for (const path of ['/app', '/connect']) {
    const { text } = await send(d, 'GET', path, { jar });
    assert.match(text, /<link rel="manifest" href="\/manifest.webmanifest">/, path);
    assert.match(text, /<link rel="apple-touch-icon" href="\/icons\/icon-180.png">/, path);
    assert.match(text, /viewport-fit=cover/, path);
    assert.ok(!text.includes('serviceWorker'), path);
  }
});

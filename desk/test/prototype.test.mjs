// Prototypes: what the prototype host serves and refuses, who may upload, and how the card frames it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { csrfIn, seedCard, send, signIn } from './session-helpers.mjs';

const PROTO = 'proto.example.com';
const DESK = 'https://desk.example.com';
const CSP = `sandbox allow-scripts allow-forms allow-modals; default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; form-action 'self'; frame-ancestors ${DESK}`;

async function protoDesk(env = { PROTO_HOST: PROTO, DESK_ORIGIN: DESK }) {
  const d = await makeDesk();
  Object.assign(d.env, env);
  const { card, agent } = await seedCard(d);
  const request = (url, init) => d.handler.fetch(new Request(url, init), d.env, d.ctx);
  const put = async (path, body, { token = agent, id = card.id, headers = {} } = {}) => {
    const res = await request(`${DESK}/api/cards/${id}/prototype/${path}`, {
      method: 'PUT',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body,
    });
    return { status: res.status, body: await res.json() };
  };
  const proto = (path, init) => request(`https://${PROTO}${path}`, init);
  return { d, card, agent, request, put, proto };
}

test('the prototype host serves uploaded files under the sandbox CSP, with no cookie', async () => {
  const { card, put, proto } = await protoDesk();
  assert.equal((await put('index.html', '<h1>hi</h1>')).status, 201);
  assert.equal((await put('js/app.mjs', 'export default 1')).status, 201);
  const res = await proto(`/${card.id}/index.html`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '<h1>hi</h1>');
  assert.equal(res.headers.get('content-security-policy'), CSP);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.deepEqual(res.headers.getSetCookie(), []);
  assert.equal((await proto(`/${card.id}/js/app.mjs`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
  const head = await proto(`/${card.id}/index.html`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('other methods return the file and write nothing; a preflight is answered', async () => {
  const { d, card, put, proto } = await protoDesk();
  await put('more.html', '<li>more</li>');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await proto(`/${card.id}/more.html`, { method, body: 'overwrite' });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<li>more</li>');
  }
  assert.equal(d.env.IMAGES.objects.size, 1);
  const pre = await proto(`/${card.id}/more.html`, { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), '*');
  assert.equal(pre.headers.get('access-control-allow-headers'), '*');
  assert.equal(pre.headers.get('access-control-allow-credentials'), null);
});

test('the prototype host answers 404 to every desk route, with or without a session or an agent token', async () => {
  const { d, card, agent, proto } = await protoDesk();
  const jar = await signIn(d, 'superadmin');
  const cookie = `desk_session=${jar.desk_session}`;
  const routes = [
    '/', '/login', '/logout', '/auth/callback', '/mcp', '/static/htmx.min.js', '/api/health', '/api/cards',
    `/api/cards/${card.id}`, `/api/cards/${card.id}/answers`, `/cards/${card.id}`, `/cards/${card.id}/answer`,
  ];
  for (const path of routes) {
    for (const method of ['GET', 'POST']) {
      const res = await proto(path, { method, headers: { cookie, authorization: `Bearer ${agent}` } });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(res.headers.get('content-security-policy'), CSP);
      assert.deepEqual(res.headers.getSetCookie(), []);
    }
  }
  const { count } = await d.db.prepare('SELECT count(*) AS count FROM answers').first();
  assert.equal(count, 0);
});

test('a session cookie cannot answer a card or sign in on the prototype host, a trailing dot included', async () => {
  const { d, card, request } = await protoDesk();
  const jar = await signIn(d, 'superadmin');
  const headers = { cookie: `desk_session=${jar.desk_session}`, 'content-type': 'application/json' };
  for (const host of [PROTO, `${PROTO}.`]) {
    const answer = await request(`https://${host}/api/cards/${card.id}/answers`, { method: 'POST', headers, body: '{"choice":"pass"}' });
    assert.equal(answer.status, 404);
    assert.equal((await request(`https://${host}/login`, { headers })).status, 404);
  }
});

test('the desk host serves no prototype path', async () => {
  const { card, put, request } = await protoDesk();
  await put('index.html', '<h1>hi</h1>');
  for (const path of [`/${card.id}/index.html`, `/proto/${card.id}/index.html`, `/api/cards/${card.id}/prototype/index.html`]) {
    assert.notEqual((await request(`${DESK}${path}`)).status, 200, path);
  }
  assert.equal((await request(`${DESK}/${card.id}/index.html`)).status, 404);
});

test("upload is refused for another agent's card, a person, a cookie and a closed card", async () => {
  const { d, card, agent, put } = await protoDesk();
  assert.equal((await put('index.html', 'x', { token: await d.agentToken('other') })).status, 403);
  assert.equal((await put('index.html', 'x', { token: await d.personToken('superadmin') })).status, 403);
  const jar = await signIn(d, 'superadmin');
  assert.equal((await put('index.html', 'x', { token: null, headers: { cookie: `desk_session=${jar.desk_session}` } })).status, 401);
  assert.equal((await d.call('POST', `/api/cards/${card.id}/close`, { token: agent })).status, 200);
  assert.equal((await put('index.html', 'x')).status, 409);
  assert.equal((await d.call('DELETE', `/api/cards/${card.id}/prototype`, { token: agent })).status, 409);
  assert.equal(d.env.IMAGES.objects.size, 0);
});

test('bad paths, oversize files, too many files and too many bytes are refused', async () => {
  const { d, put } = await protoDesk();
  for (const path of ['a..b', '..%2Fx', '/index.html', 'a//b', 'a/', 'a%20b', 'a'.repeat(201)]) {
    assert.equal((await put(path, 'x')).status, 400, path);
  }
  const mb = new Uint8Array(1024 * 1024);
  assert.equal((await put('big.bin', new Uint8Array(mb.length + 1))).status, 413);
  for (let i = 0; i < 5; i += 1) assert.equal((await put(`f${i}`, mb)).status, 201);
  assert.equal((await put('one-more', 'x')).status, 413);
  assert.equal((await put('f0', 'x')).status, 201, 'replacing a file frees its bytes');
  for (let i = 5; i < 60; i += 1) assert.equal((await put(`f${i}`, '')).status, 201);
  assert.equal((await put('f60', '')).status, 409);
  assert.equal((await put('f1', '')).status, 201);
  assert.equal(d.env.IMAGES.objects.size, 60);
});

test('GET /api/cards/:id lists the prototype once index.html exists; DELETE removes it', async () => {
  const { d, card, agent, put } = await protoDesk();
  const read = async () => (await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body.prototype;
  await put('app.js', '1');
  assert.equal(await read(), undefined);
  await put('index.html', 'x');
  assert.deepEqual(await read(), { url: `https://${PROTO}/${card.id}/index.html`, files: ['app.js', 'index.html'] });
  const gone = await d.call('DELETE', `/api/cards/${card.id}/prototype`, { token: agent });
  assert.deepEqual(gone.body, { deleted: 2 });
  assert.equal(await read(), undefined);
});

test('the card page frames the prototype without allow-same-origin and allows only the prototype host', async () => {
  const { d, card, put } = await protoDesk();
  const jar = await signIn(d, 'superadmin');
  const bare = await send(d, 'GET', `/cards/${card.id}`, { jar });
  assert.doesNotMatch(bare.text, /<iframe/);
  assert.doesNotMatch(bare.res.headers.get('content-security-policy'), /frame-src/);
  await put('index.html', 'x');
  const page = await send(d, 'GET', `/cards/${card.id}`, { jar });
  const frame = /<iframe[^>]*>/.exec(page.text)[0];
  assert.equal(/src="([^"]*)"/.exec(frame)[1], `https://${PROTO}/${card.id}/index.html`);
  assert.equal(/sandbox="([^"]*)"/.exec(frame)[1], 'allow-scripts allow-forms allow-modals');
  assert.match(page.text, /Open in a new tab/);
  // A button at the top of the card opens it full screen on the card (a new tab without the script), before the text.
  const top = page.text.indexOf('<p class="proto-open"><a class="btn btn-primary" href="https://' + PROTO + '/' + card.id + '/index.html" target="_blank" rel="noopener noreferrer" data-proto-expand>Open the prototype</a></p>');
  assert.ok(top > 0 && top < page.text.indexOf('<iframe'));
  assert.doesNotMatch(bare.text, /class="proto-open"/);
  const csp = page.res.headers.get('content-security-policy');
  assert.equal(/frame-src ([^;]*)/.exec(csp)[1], `https://${PROTO}`);
  assert.match(csp, /frame-ancestors 'none'/);
});

test('without PROTO_HOST and DESK_ORIGIN there are no prototypes', async () => {
  for (const env of [{}, { PROTO_HOST: PROTO }, { DESK_ORIGIN: DESK }, { PROTO_HOST: 'desk.example.com', DESK_ORIGIN: DESK }]) {
    const { d, card, put } = await protoDesk(env);
    const res = await put('index.html', 'x');
    assert.equal(res.status, 404);
    assert.match(res.body.error, /PROTO_HOST and DESK_ORIGIN/);
    d.env.IMAGES.objects.set(`proto/${card.id}/index.html`, { bytes: new Uint8Array(1), opts: {} });
    const jar = await signIn(d, 'superadmin');
    assert.doesNotMatch((await send(d, 'GET', `/cards/${card.id}`, { jar })).text, /<iframe/);
  }
});

test('the prototype host stays closed to the desk when only PROTO_HOST is set', async () => {
  const { proto } = await protoDesk({ PROTO_HOST: PROTO });
  assert.equal((await proto('/login')).status, 404);
  assert.equal((await proto('/api/health')).status, 404);
});

test('every whole page of a prototype gets the hosted pin script; fragments and other files do not', async () => {
  const { card, put, proto } = await protoDesk();
  await put('index.html', '<!doctype html><html><body><h1>hi</h1></body></html>');
  await put('part.html', '<li>more</li>');
  await put('app.js', 'console.log(1)');
  const page = await proto(`/${card.id}/index.html`);
  assert.equal(await page.text(), '<!doctype html><html><body><h1>hi</h1><script src="/_desk/pins.js" defer></script></body></html>');
  assert.equal(await (await proto(`/${card.id}/part.html`)).text(), '<li>more</li>');
  assert.equal(await (await proto(`/${card.id}/app.js`)).text(), 'console.log(1)');
  const pins = await proto('/_desk/pins.js');
  assert.equal(pins.status, 200);
  assert.match(pins.headers.get('content-type'), /text\/javascript/);
  assert.match(pins.headers.get('content-security-policy'), /sandbox allow-scripts/);
  assert.match(await pins.text(), /desk: 'pins'/);
});

test('notes pinned on the prototype are saved with the answer, refill the form and show in the timeline', async () => {
  const { d, card, put } = await protoDesk();
  await put('index.html', '<!doctype html><html><body>x</body></html>');
  const jar = await signIn(d, 'superadmin');
  const page = await send(d, 'GET', `/cards/${card.id}`, { jar });
  assert.match(page.text, /<iframe class="proto"[^>]* data-pins data-l-pin="Annotate"/);
  assert.match(page.text, /<script src="\/static\/proto-notes.js" defer><\/script>/);
  assert.match(page.text, /<input type="hidden" name="proto_notes" id="proto-notes-field" value="">/);
  const notes = [{ id: 'a1', page: 'index.html', x: 0.25, y: 0.5, target: 'Save   button', note: 'Too <small>' }, { id: 'a2', page: 'index.html', x: 0.1, y: 0.1, target: '', note: '  ' }];
  const res = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf: csrfIn(page.text), proto_notes: JSON.stringify(notes) } });
  assert.equal(res.status, 200);
  const row = await d.db.prepare('SELECT proto_notes_json FROM answers WHERE card_id = ?').bind(card.id).first();
  assert.deepEqual(JSON.parse(row.proto_notes_json), [{ n: 1, id: 'a1', page: 'index.html', x: 0.25, y: 0.5, target: 'Save button', note: 'Too <small>' }]);
  const again = (await send(d, 'GET', `/cards/${card.id}`, { jar })).text;
  assert.match(again, /name="proto_notes" id="proto-notes-field" value="\[\{&quot;n&quot;:1,&quot;id&quot;:&quot;a1&quot;/);
  assert.match(again, /<div class="proto-notes-done"><span class="meta">Notes on the prototype<\/span><ol><li><q>Save button<\/q> Too &lt;small&gt;<\/li><\/ol><\/div>/);
  const bad = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf: csrfIn(again), proto_notes: JSON.stringify([{ page: '../x', x: 0, y: 0, note: 'n' }]) } });
  assert.equal(bad.status, 400);
});

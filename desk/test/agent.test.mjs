// The desk passes /app/api/agent/* to the Worker bound as AGENT, naming the signed-in person, and
// shows the Chat tab only when that binding exists.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, signIn } from './session-helpers.mjs';

const cookie = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

function fakeAgent() {
  const seen = [];
  return {
    seen,
    async fetch(request) {
      seen.push({ url: request.url, method: request.method, person: JSON.parse(request.headers.get('x-desk-person')), body: request.method === 'GET' ? '' : await request.text() });
      if (request.url.endsWith('/messages')) return new Response('data: {"type":"text","delta":"hola"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
      return Response.json({ ok: true });
    },
  };
}

async function call(d, method, path, { jar, body, origin = ORIGIN } = {}) {
  const headers = {};
  if (jar) headers.cookie = cookie(jar);
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (origin) headers.origin = origin;
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' }), d.env, d.ctx);
  return { status: res.status, type: res.headers.get('content-type') ?? '', text: await res.text() };
}

test('without an AGENT binding the app has no chat and the agent routes answer 404', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'admin');
  assert.equal(JSON.parse((await call(d, 'GET', '/app/api/me', { jar })).text).agent, false);
  assert.equal((await call(d, 'GET', '/app/api/agent/conversations', { jar })).status, 404);
});

test('with the binding the desk passes the signed-in person and streams the reply back', async () => {
  const d = await makeDesk();
  d.env.AGENT = fakeAgent();
  const jar = await signIn(d, 'builder');
  assert.equal(JSON.parse((await call(d, 'GET', '/app/api/me', { jar })).text).agent, true);
  const id = '00000000-0000-4000-8000-000000000001';
  const list = await call(d, 'GET', '/app/api/agent/conversations', { jar });
  assert.equal(list.status, 200);
  const reply = await call(d, 'POST', `/app/api/agent/conversations/${id}/messages`, { jar, body: { text: 'hola' } });
  assert.equal(reply.status, 200);
  assert.match(reply.type, /text\/event-stream/);
  assert.match(reply.text, /"delta":"hola"/);
  const [get, post] = d.env.AGENT.seen;
  assert.equal(get.url, 'https://agent/api/conversations');
  assert.equal(get.person.role, 'builder');
  assert.ok(get.person.sub);
  assert.equal(post.url, `https://agent/api/conversations/${id}/messages`);
  assert.equal(post.body, '{"text":"hola"}');
});

test('a signed-out visitor gets 401 and the agent is not called', async () => {
  const d = await makeDesk();
  d.env.AGENT = fakeAgent();
  assert.equal((await call(d, 'GET', '/app/api/agent/conversations')).status, 401);
  assert.equal(d.env.AGENT.seen.length, 0);
});

test('a cross-site write, a path the agent does not serve and a method it does not take are refused', async () => {
  const d = await makeDesk();
  d.env.AGENT = fakeAgent();
  const jar = await signIn(d, 'admin');
  assert.equal((await call(d, 'POST', '/app/api/agent/conversations', { jar, body: {}, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(d, 'GET', '/app/api/agent/../healthz', { jar })).status, 404);
  assert.equal((await call(d, 'GET', '/app/api/agent/admin', { jar })).status, 404);
  assert.equal((await call(d, 'DELETE', '/app/api/agent/conversations', { jar })).status, 405);
  assert.equal(d.env.AGENT.seen.length, 0);
});

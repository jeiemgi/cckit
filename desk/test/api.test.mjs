import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';

test('health needs no auth; /api routes do', async () => {
  const d = await makeDesk();
  assert.equal((await d.call('GET', '/api/health')).status, 200);
  assert.equal((await d.call('GET', '/api/cards')).status, 401);
  assert.equal((await d.call('GET', '/elsewhere')).status, 404);
});

test('create, list, read, answer, close', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken('planner');
  const admin = await d.personToken('admin');

  const created = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'plan_draft', title: 'Ship it?', body_md: 'Details', options: ['yes', 'no'], links: ['https://example.com/x'] },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.status, 'open');
  assert.equal(created.body.created_by_kind, 'agent');
  assert.equal(created.body.created_by, 'planner');
  assert.deepEqual(created.body.options, ['yes', 'no']);
  const id = created.body.id;

  const open = await d.call('GET', '/api/cards?status=open&kind=plan_draft', { token: admin });
  assert.equal(open.body.cards.length, 1);
  assert.equal((await d.call('GET', '/api/cards?status=closed', { token: admin })).body.cards.length, 0);

  const first = await d.call('POST', `/api/cards/${id}/answers`, { token: admin, body: { choice: 'yes', note: 'go' } });
  assert.equal(first.status, 201);
  d.clock.t += 1000;
  const second = await d.call('POST', `/api/cards/${id}/answers`, { token: admin, body: { note: 'one more thing', marks: { a: 1 } } });
  assert.equal(second.status, 201);

  const read = await d.call('GET', `/api/cards/${id}`, { token: agent });
  assert.equal(read.body.status, 'answered');
  assert.deepEqual(read.body.answers.map((a) => a.note), ['go', 'one more thing']);
  assert.equal(read.body.answers[0].answered_by, 'admin@example.com');
  assert.equal(read.body.answers[0].answered_by_role, 'admin');
  assert.deepEqual(read.body.answers[1].marks, { a: 1 });

  assert.equal((await d.call('POST', `/api/cards/${id}/close`, { token: agent })).body.status, 'closed');
  assert.equal((await d.call('POST', `/api/cards/${id}/answers`, { token: admin, body: { note: 'late' } })).status, 409);
  assert.equal((await d.call('POST', `/api/cards/${id}/close`, { token: agent })).status, 409);
});

test('an agent only closes cards it created, and never answers', async () => {
  const d = await makeDesk();
  const a = await d.agentToken('agent-a');
  const b = await d.agentToken('agent-b');
  const { body } = await d.call('POST', '/api/cards', { token: a, body: { kind: 'trace_note', title: 'T' } });
  assert.equal((await d.call('POST', `/api/cards/${body.id}/close`, { token: b })).status, 403);
  assert.equal((await d.call('POST', `/api/cards/${body.id}/answers`, { token: a, body: { note: 'x' } })).status, 403);
  assert.equal((await d.call('POST', `/api/cards/${body.id}/close`, { token: a })).status, 200);
});

test('validation: title, body, options, callback_url, kind, answer choice', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const admin = await d.personToken('admin');
  const post = (body) => d.call('POST', '/api/cards', { token: agent, body });
  const ok = { kind: 'trace_note', title: 'T' };
  assert.equal((await post({ ...ok, title: 'x'.repeat(200) })).status, 201);
  assert.equal((await post({ ...ok, title: 'x'.repeat(201) })).status, 400);
  assert.equal((await post({ ...ok, title: '' })).status, 400);
  assert.equal((await post({ ...ok, body_md: 'x'.repeat(64 * 1024) })).status, 201);
  assert.equal((await post({ ...ok, body_md: 'x'.repeat(64 * 1024 + 1) })).status, 400);
  assert.equal((await post({ ...ok, options: Array.from({ length: 10 }, (_, i) => `o${i}`) })).status, 201);
  assert.equal((await post({ ...ok, options: Array.from({ length: 11 }, (_, i) => `o${i}`) })).status, 400);
  assert.equal((await post({ ...ok, callback_url: 'http://example.com/hook' })).status, 400);
  assert.equal((await post({ ...ok, callback_url: 'https://example.com/hook' })).status, 201);
  assert.equal((await post({ ...ok, kind: 'nope' })).status, 400);
  assert.equal((await post({ ...ok, lap_id: 'missing' })).status, 400);

  const card = (await post({ ...ok, options: ['a', 'b'] })).body;
  assert.equal((await d.call('POST', `/api/cards/${card.id}/answers`, { token: admin, body: { choice: 'c' } })).status, 400);
  assert.equal((await d.call('POST', `/api/cards/${card.id}/answers`, { token: admin, body: {} })).status, 400);
  assert.equal((await d.call('GET', '/api/cards/missing', { token: admin })).status, 404);
});

test('laps: an agent or an admin starts one, a card can join it', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const lap = await d.call('POST', '/api/laps', { token: agent, body: { name: 'week 1' } });
  assert.equal(lap.status, 201);
  const card = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'trace_note', title: 'T', lap_id: lap.body.id } });
  assert.equal(card.body.lap_id, lap.body.id);
  assert.equal((await d.call('POST', '/api/laps', { token: await d.personToken('trainer'), body: { name: 'x' } })).status, 403);
});

test('answers are append-only: UPDATE and DELETE abort', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const admin = await d.personToken('admin');
  const { body } = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'trace_note', title: 'T' } });
  await d.call('POST', `/api/cards/${body.id}/answers`, { token: admin, body: { note: 'first' } });
  await assert.rejects(d.db.prepare("UPDATE answers SET note = 'edited'").run(), /append-only/);
  await assert.rejects(d.db.prepare('DELETE FROM answers').run(), /append-only/);
  const row = await d.db.prepare('SELECT note FROM answers').first();
  assert.equal(row.note, 'first');
});

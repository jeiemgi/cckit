import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOTICE_SECRET, makeDesk } from './helpers.mjs';
import { sign, verifySignature } from '../src/notice.js';

async function cardWithCallback(d, agent) {
  const { body } = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'judge_label', title: 'Label', options: ['pass', 'fail'], callback_url: 'https://agent.example.com/hook' },
  });
  return body.id;
}

test('a notice carries a signature the receiver can verify', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const id = await cardWithCallback(d, agent);
  const trainer = await d.personToken('trainer');
  const res = await d.call('POST', `/api/cards/${id}/answers`, { token: trainer, body: { choice: 'pass', note: 'clean' } });
  assert.equal(res.status, 201);
  await d.settle();

  assert.equal(d.calls.length, 1);
  const { url, init } = d.calls[0];
  assert.equal(url, 'https://agent.example.com/hook');
  const payload = JSON.parse(init.body);
  assert.deepEqual(Object.keys(payload).sort(), ['answer_id', 'answer_images', 'answered_at', 'answered_by', 'author', 'card_id', 'choice', 'choices', 'conversation_id', 'conversation_title', 'image_notes', 'images', 'item_notes', 'items', 'kind', 'marks', 'model', 'note', 'options', 'origin', 'requested_from', 'title', 'trace_id']);
  assert.equal(payload.card_id, id);
  assert.equal(payload.answer_id, res.body.answer.id);
  assert.equal(payload.kind, 'judge_label');
  assert.equal(payload.choice, 'pass');
  assert.equal(payload.answered_by, 'trainer@example.com');

  const ts = init.headers['x-desk-timestamp'];
  const sig = init.headers['x-desk-signature'];
  assert.ok(sig.startsWith('sha256='));
  assert.equal(await verifySignature(NOTICE_SECRET, ts, init.body, sig), true);
  assert.equal(await verifySignature('wrong-secret', ts, init.body, sig), false);
  assert.equal(await verifySignature(NOTICE_SECRET, ts, `${init.body} `, sig), false);
  assert.equal(await verifySignature(NOTICE_SECRET, String(Number(ts) + 1), init.body, sig), false);
  assert.equal(sig, await sign(NOTICE_SECRET, ts, init.body));

  const notice = await d.db.prepare('SELECT * FROM notices').first();
  assert.ok(notice.delivered_at);
  assert.equal(notice.attempts, 1);
  assert.equal(notice.last_status, 200);
});

test('a card without a callback_url queues no notice', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const { body } = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'trace_note', title: 'T' } });
  await d.call('POST', `/api/cards/${body.id}/answers`, { token: await d.personToken('admin'), body: { note: 'x' } });
  await d.settle();
  assert.equal(d.calls.length, 0);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM notices').first()).n, 0);
});

test('a failing callback keeps the answer and leaves a due notice; scheduled() delivers it later', async () => {
  let up = false;
  const d = await makeDesk({ callbackFetch: async () => (up ? new Response('ok') : new Response('boom', { status: 503 })) });
  const agent = await d.agentToken();
  const id = await cardWithCallback(d, agent);
  const res = await d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('trainer'), body: { choice: 'fail' } });
  assert.equal(res.status, 201, 'the answer is accepted although the callback fails');
  await d.settle();

  const card = await d.call('GET', `/api/cards/${id}`, { token: agent });
  assert.equal(card.body.answers.length, 1);
  let notice = await d.db.prepare('SELECT * FROM notices').first();
  assert.equal(notice.delivered_at, null);
  assert.equal(notice.attempts, 1);
  assert.equal(notice.last_status, 503);
  assert.ok(notice.next_attempt_at);

  // Not due yet: the schedule leaves it alone.
  await d.handler.scheduled({}, d.env, d.ctx);
  await d.settle();
  assert.equal(d.calls.length, 1);

  // Due, callback still down: another attempt, a later next_attempt_at.
  const firstNext = notice.next_attempt_at;
  d.clock.t += 5 * 60 * 1000;
  await d.handler.scheduled({}, d.env, d.ctx);
  await d.settle();
  notice = await d.db.prepare('SELECT * FROM notices').first();
  assert.equal(notice.attempts, 2);
  assert.ok(notice.next_attempt_at > firstNext);

  // Callback recovers.
  up = true;
  d.clock.t += 60 * 60 * 1000;
  await d.handler.scheduled({}, d.env, d.ctx);
  await d.settle();
  notice = await d.db.prepare('SELECT * FROM notices').first();
  assert.ok(notice.delivered_at);
  assert.equal(notice.attempts, 3);
  assert.equal(notice.next_attempt_at, null);
});

test('a network error is recorded and retried', async () => {
  const d = await makeDesk({
    callbackFetch: async () => {
      throw new Error('connection refused');
    },
  });
  const agent = await d.agentToken();
  const id = await cardWithCallback(d, agent);
  await d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('trainer'), body: { choice: 'pass' } });
  await d.settle();
  const notice = await d.db.prepare('SELECT * FROM notices').first();
  assert.match(notice.last_error, /connection refused/);
  assert.equal(notice.last_status, null);
  assert.ok(notice.next_attempt_at);
});

test('after 10 attempts the notice gives up and the row stays', async () => {
  const d = await makeDesk({ callbackFetch: async () => new Response('no', { status: 500 }) });
  const agent = await d.agentToken();
  const id = await cardWithCallback(d, agent);
  await d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('trainer'), body: { choice: 'pass' } });
  await d.settle();
  for (let i = 0; i < 12; i += 1) {
    d.clock.t += 24 * 60 * 60 * 1000;
    await d.handler.scheduled({}, d.env, d.ctx);
    await d.settle();
  }
  const notice = await d.db.prepare('SELECT * FROM notices').first();
  assert.equal(notice.attempts, 10);
  assert.equal(notice.next_attempt_at, null);
  assert.equal(notice.delivered_at, null);
  assert.equal(d.calls.length, 10);
});

test('without NOTICE_SECRET nothing is sent unsigned', async () => {
  const d = await makeDesk();
  delete d.env.NOTICE_SECRET;
  const agent = await d.agentToken();
  const id = await cardWithCallback(d, agent);
  const res = await d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('trainer'), body: { choice: 'pass' } });
  assert.equal(res.status, 201);
  await d.settle();
  assert.equal(d.calls.length, 0);
  assert.match((await d.db.prepare('SELECT last_error FROM notices').first()).last_error, /NOTICE_SECRET/);
});

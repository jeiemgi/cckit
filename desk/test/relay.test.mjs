// What an answer reaches besides a callback_url: the routine that wakes the asking agent and the Langfuse
// score, both stubbed. And the removed pull request view.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ROUTINE_TEXT, routineText } from '../src/notice.js';
import { makeDesk } from './helpers.mjs';

const FIRE = 'https://api.anthropic.com/v1/claude_code/routines/trig_example/fire';
const SCORES = 'https://langfuse.example.com/api/public/scores';
const TRACE = '0af7651916cd43dd8448eb211c80319c';
const OBSERVATION = 'b7ad6b7169203331';
const ROUTINE = { NOTICE_ROUTINE_ID: 'trig_example', NOTICE_ROUTINE_TOKEN: 'example-routine-token' };
const LANGFUSE = { LANGFUSE_BASE_URL: 'https://langfuse.example.com/', LANGFUSE_PUBLIC_KEY: 'pk-example', LANGFUSE_SECRET_KEY: 'sk-example' };

async function answered(env, { card = {}, answer = { choice: 'pass' }, callbackFetch } = {}) {
  const d = await makeDesk({ callbackFetch });
  Object.assign(d.env, env);
  const agent = await d.agentToken();
  const created = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'judge_label', title: 'Label this', options: ['pass', 'fail'], ...card },
  });
  assert.equal(created.status, 201);
  const res = await d.call('POST', `/api/cards/${created.body.id}/answers`, { token: await d.personToken('trainer'), body: answer });
  assert.equal(res.status, 201);
  await d.settle();
  return { d, agent, card: created.body, answer: res.body.answer };
}

const notice = (d) => d.db.prepare('SELECT * FROM notices').first();
async function runCron(d, afterMs) {
  d.clock.t += afterMs;
  await d.handler.scheduled({}, d.env, d.ctx);
  await d.settle();
}

test('origin, trace_id and observation_id are stored and returned', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const fields = { origin: 'session_example', trace_id: TRACE, observation_id: OBSERVATION };
  const { body } = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'trace_note', title: 'T', ...fields } });
  const read = await d.call('GET', `/api/cards/${body.id}`, { token: agent });
  for (const [k, v] of Object.entries(fields)) assert.equal(read.body[k], v);
  const bare = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'trace_note', title: 'T' } });
  assert.equal(bare.body.origin, null);
  assert.equal(bare.body.trace_id, null);
});

test('bad origin, trace_id and observation_id are refused', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const bad = [
    { origin: 'x'.repeat(201) },
    { origin: 5 },
    { trace_id: '' },
    { trace_id: TRACE.toUpperCase() },
    { trace_id: TRACE.slice(1) },
    { trace_id: `${TRACE}a` },
    { observation_id: TRACE },
    { observation_id: 'zzzzzzzzzzzzzzzz' },
  ];
  for (const extra of bad) {
    const res = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'trace_note', title: 'T', ...extra } });
    assert.equal(res.status, 400, JSON.stringify(extra));
  }
});

test('an answer fires the routine, with or without a callback_url', async () => {
  const { d, card, answer } = await answered(ROUTINE, { card: { origin: 'session_example' } });
  assert.equal(d.calls.length, 1);
  const { url, init } = d.calls[0];
  assert.equal(url, FIRE);
  assert.deepEqual(init.headers, {
    authorization: 'Bearer example-routine-token',
    'anthropic-version': '2023-06-01',
    'anthropic-beta': 'experimental-cc-routine-2026-04-01',
    'content-type': 'application/json',
  });
  const payload = JSON.parse(JSON.parse(init.body).text);
  assert.equal(payload.answer_id, answer.id);
  assert.equal(payload.origin, 'session_example');
  assert.equal(payload.title, 'Label this');
  assert.deepEqual(payload.options, ['pass', 'fail']);
  assert.equal(payload.card_url, `https://desk.example.com/cards/${card.id}`);
  assert.ok((await notice(d)).delivered_at);

  const both = await answered(ROUTINE, { card: { callback_url: 'https://agent.example.com/hook' } });
  assert.deepEqual(both.d.calls.map((c) => c.url).sort(), ['https://agent.example.com/hook', FIRE]);
});

test('without both routine settings nothing is queued', async () => {
  for (const env of [{ NOTICE_ROUTINE_ID: 'trig_example' }, { NOTICE_ROUTINE_TOKEN: 't' }]) {
    const { d } = await answered(env);
    assert.equal(d.calls.length, 0);
    assert.equal(await notice(d), null);
  }
});

test('a fire is never repeated after a 2xx, and a refusal is final', async () => {
  for (const status of [200, 201, 302, 400, 401, 404]) {
    const { d } = await answered(ROUTINE, { callbackFetch: async () => new Response(null, { status }) });
    for (let i = 0; i < 3; i += 1) await runCron(d, 24 * 60 * 60 * 1000);
    assert.equal(d.calls.length, 1, `status ${status}`);
    assert.equal((await notice(d)).next_attempt_at, null);
  }
});

test('a fire that got 429 waits Retry-After, then is sent again', async () => {
  let status = 429;
  const { d } = await answered(ROUTINE, {
    callbackFetch: async () => new Response(null, { status, headers: { 'retry-after': '3600' } }),
  });
  await runCron(d, 59 * 60 * 1000);
  assert.equal(d.calls.length, 1);
  status = 200;
  await runCron(d, 2 * 60 * 1000);
  assert.equal(d.calls.length, 2);
  assert.ok((await notice(d)).delivered_at);
});

test('a fire is retried on 5xx and on a network error, up to 10 attempts', async () => {
  for (const callbackFetch of [
    async () => new Response('no', { status: 503 }),
    async () => {
      throw new Error('connection refused');
    },
  ]) {
    const { d } = await answered(ROUTINE, { callbackFetch });
    for (let i = 0; i < 12; i += 1) await runCron(d, 24 * 60 * 60 * 1000);
    assert.equal(d.calls.length, 10);
    assert.equal((await notice(d)).next_attempt_at, null);
  }
});

test('a fire in flight is not sent a second time by the cron', async () => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const d = await makeDesk({ callbackFetch: () => held });
  Object.assign(d.env, ROUTINE);
  const agent = await d.agentToken();
  const { body } = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'judge_label', title: 'L' } });
  await d.call('POST', `/api/cards/${body.id}/answers`, { token: await d.personToken('trainer'), body: { note: 'x' } });
  while (d.calls.length === 0) await new Promise((r) => setImmediate(r));
  d.clock.t += 2 * 60 * 1000;
  await d.handler.scheduled({}, d.env, { waitUntil: () => {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(d.calls.length, 1);
  release(new Response('ok'));
  await d.settle();
  assert.ok((await notice(d)).delivered_at);
});

test('the routine text stays within the limit', () => {
  const marks = Array.from({ length: 50 }, (_, n) => ({ n, note: '\u0001'.repeat(1000) }));
  const text = routineText({ marks, images: [], note: '\u0001'.repeat(16384), choice: 'pass' }, 'https://desk.example.com/cards/c');
  assert.ok(text.length <= MAX_ROUTINE_TEXT);
  const data = JSON.parse(text);
  assert.equal(data.truncated, true);
  assert.equal(data.choice, 'pass');
  assert.equal(data.card_url, 'https://desk.example.com/cards/c');
});

test('an answer on a traced card is scored in Langfuse', async () => {
  const { d, card, answer } = await answered(LANGFUSE, {
    card: { trace_id: TRACE, observation_id: OBSERVATION },
    answer: { choice: 'fail', note: 'n'.repeat(1200) },
  });
  assert.equal(d.calls.length, 1);
  const { url, init } = d.calls[0];
  assert.equal(url, SCORES);
  assert.equal(init.headers.authorization, `Basic ${Buffer.from('pk-example:sk-example').toString('base64')}`);
  assert.deepEqual(JSON.parse(init.body), {
    id: answer.id,
    traceId: TRACE,
    observationId: OBSERVATION,
    name: 'desk_answer',
    value: 'fail',
    dataType: 'CATEGORICAL',
    comment: 'n'.repeat(1000),
    metadata: { card_id: card.id, kind: 'judge_label', title: 'Label this' },
  });
});

test('an answer with no choice scores "note"; a retry keeps the same score id', async () => {
  let status = 500;
  const { d, answer } = await answered(LANGFUSE, {
    card: { trace_id: TRACE },
    answer: { note: 'look again' },
    callbackFetch: async () => new Response(null, { status }),
  });
  status = 200;
  await runCron(d, 5 * 60 * 1000);
  const bodies = d.calls.map((c) => JSON.parse(c.init.body));
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies.map((b) => [b.id, b.value, 'observationId' in b]), [[answer.id, 'note', false], [answer.id, 'note', false]]);
  assert.ok((await notice(d)).delivered_at);
});

test('no score without a trace_id or without all three Langfuse settings', async () => {
  assert.equal((await answered(LANGFUSE)).d.calls.length, 0);
  for (const missing of Object.keys(LANGFUSE)) {
    const { d } = await answered({ ...LANGFUSE, [missing]: '' }, { card: { trace_id: TRACE } });
    assert.equal(d.calls.length, 0, missing);
  }
});

test('the pull request view is gone', async () => {
  const d = await makeDesk();
  d.env.GITHUB_REPOS = 'acme/app';
  const { status } = await d.get('/building');
  assert.equal(status, 404);
  assert.equal(d.calls.length, 0);
});

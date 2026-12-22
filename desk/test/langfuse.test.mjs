// The card's origin and trace fields, the Langfuse score an answer becomes (stubbed), and the removed
// pull request view.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';

const SCORES = 'https://langfuse.example.com/api/public/scores';
const TRACE = '0af7651916cd43dd8448eb211c80319c';
const OBSERVATION = 'b7ad6b7169203331';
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

test('a callback and a score are both sent for one answer', async () => {
  const { d } = await answered(LANGFUSE, { card: { trace_id: TRACE, callback_url: 'https://agent.example.com/hook' } });
  assert.deepEqual(d.calls.map((c) => c.url).sort(), ['https://agent.example.com/hook', SCORES]);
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
    metadata: { card_id: card.id, kind: 'judge_label', title: 'Label this', card_version: 1 },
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

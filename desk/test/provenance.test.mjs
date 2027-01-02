// Who asked and from where: the card fields model, requested_from and author.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { send, signIn } from './session-helpers.mjs';

async function desk() {
  const d = await makeDesk();
  const token = await d.agentToken();
  const create = (extra) => d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'A card', ...extra } });
  const jar = await signIn(d, 'trainer');
  const html = async (path) => (await send(d, 'GET', path, { jar })).text;
  return { d, token, create, html };
}

const has = (text, part) => text.indexOf(part) !== -1;

test('model, requested_from and author are stored, returned and sent in the notice', async () => {
  const { d, token, create } = await desk();
  const fields = { model: 'claude-opus-5-5', requested_from: 'https://chat.example.com/t/1' };
  const { status, body } = await create({ ...fields, author: 'Claude · Fix login', callback_url: 'https://agent.example.com/hook' });
  assert.equal(status, 201);
  const read = await d.call('GET', `/api/cards/${body.id}`, { token });
  const stored = { ...fields, author: 'agent-a · claude-opus-5-5', author_note: 'Claude · Fix login' };
  for (const [k, v] of Object.entries(stored)) assert.equal(read.body[k], v);
  await d.call('POST', `/api/cards/${body.id}/answers`, { token: await d.personToken('trainer'), body: { note: 'ok' } });
  await d.settle();
  const sent = JSON.parse(d.calls[0].init.body);
  for (const [k, v] of Object.entries({ ...fields, author: stored.author })) assert.equal(sent[k], v);
});

test('author comes from the token and the model; a sent author is only a note', async () => {
  const { d, create } = await desk();
  const plain = (await create({})).body;
  assert.equal(plain.author, 'agent-a');
  assert.equal(plain.author_note, null);
  const spelled = await Promise.all(['Claude', 'claude', '', 'Fix login thread'].map((author) => create({ author, model: 'claude-opus-5-5' })));
  assert.deepEqual(new Set(spelled.map((r) => r.body.author)), new Set(['agent-a · claude-opus-5-5']), 'one spelling per token and model');
  assert.deepEqual(spelled.map((r) => r.body.author_note), ['Claude', 'claude', null, 'Fix login thread']);
  const other = (await d.call('POST', '/api/cards', { token: await d.agentToken('agent-b'), body: { kind: 'judge_label', title: 'B', author: 'agent-a' } })).body;
  assert.equal(other.author, 'agent-b', 'a sent author cannot pass for another token');
  const mine = (await d.call('POST', '/api/cards', { token: await d.personToken('superadmin'), body: { kind: 'judge_label', title: 'P', author: 'Someone' } })).body;
  assert.equal(mine.author, null, 'a person\'s card falls back to who created it');
  assert.equal(mine.author_note, 'Someone');
});

test('a card missing trace_id, requested_from or lap_id is saved with a warning for each', async () => {
  const { d, token, create } = await desk();
  const lap = (await d.call('POST', '/api/laps', { token, body: { name: 'Lap 1' } })).body;
  const all = { trace_id: 'a'.repeat(32), requested_from: 'https://chat.example.com/t/1', lap_id: lap.id };
  const origin = (w) => (w ?? []).filter((x) => /^(trace_id|requested_from|lap_id) is missing: /.test(x));

  const full = await create(all);
  assert.equal(full.status, 201);
  assert.equal(full.body.warnings, undefined, 'a card with all three has no warnings');

  for (const name of Object.keys(all)) {
    const { [name]: _, ...rest } = all;
    const made = await create(rest);
    assert.equal(made.status, 201, `${name}: the card is still saved`);
    assert.equal(origin(made.body.warnings).length, 1, name);
    assert.match(origin(made.body.warnings)[0], new RegExp(`^${name} is missing: `));
  }

  const bare = await create({});
  assert.deepEqual(origin(bare.body.warnings).map((w) => w.split(' ')[0]), ['trace_id', 'requested_from', 'lap_id']);
  const edited = await d.call('PATCH', `/api/cards/${bare.body.id}`, { token, body: { title: 'A clearer card', note: 'title' } });
  assert.equal(edited.status, 200);
  assert.equal(origin(edited.body.warnings).length, 3, 'an edit repeats them: they are set when the card is created');
  const fullEdit = await d.call('PATCH', `/api/cards/${full.body.id}`, { token, body: { title: 'A clearer card', note: 'title' } });
  assert.equal(fullEdit.body.warnings, undefined);

  const person = await d.call('POST', '/api/cards', { token: await d.personToken('superadmin'), body: { kind: 'judge_label', title: 'P' } });
  assert.deepEqual(origin(person.body.warnings), [], 'a person\'s card is not asked for them');
});

test('each field has a length limit and must be a string', async () => {
  const { create } = await desk();
  for (const [name, max] of [['model', 100], ['requested_from', 500], ['author', 120]]) {
    assert.equal((await create({ [name]: 'x'.repeat(max) })).status, 201, name);
    assert.equal((await create({ [name]: 'x'.repeat(max + 1) })).status, 400, name);
    assert.equal((await create({ [name]: 7 })).status, 400, name);
  }
});

test('a card without them shows no line on the list', async () => {
  const { create, html } = await desk();
  await create({});
  assert.equal(has(await html('/'), 'provenance'), false);
});

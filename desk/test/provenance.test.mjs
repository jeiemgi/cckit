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
  const fields = { model: 'claude-opus-5-5', requested_from: 'https://chat.example.com/t/1', author: 'Claude · Fix login' };
  const { status, body } = await create({ ...fields, callback_url: 'https://agent.example.com/hook' });
  assert.equal(status, 201);
  const read = await d.call('GET', `/api/cards/${body.id}`, { token });
  for (const [k, v] of Object.entries(fields)) assert.equal(read.body[k], v);
  await d.call('POST', `/api/cards/${body.id}/answers`, { token: await d.personToken('trainer'), body: { note: 'ok' } });
  await d.settle();
  const sent = JSON.parse(d.calls[0].init.body);
  for (const [k, v] of Object.entries(fields)) assert.equal(sent[k], v);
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

// The conversation a card came from: stored, filtered on, grouped on the page, sent in the notice.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { send, signIn } from './session-helpers.mjs';

async function desk() {
  const d = await makeDesk();
  const token = await d.agentToken();
  const create = (extra) => d.call('POST', '/api/cards', { token, body: { kind: 'plan_draft', title: 'A card', ...extra } });
  const jar = await signIn(d, 'superadmin');
  const html = async (path) => (await send(d, 'GET', path, { jar })).text;
  return { d, token, create, html };
}

const thread = { conversation_id: 'https://chat.example.com/t/9', conversation_title: 'Fix login' };

test('conversation fields are stored, filtered on and limited to 200 characters', async () => {
  const { d, token, create } = await desk();
  const a = (await create({ ...thread, title: 'First' })).body;
  await create({ ...thread, title: 'Second' });
  await create({ title: 'Elsewhere' });
  assert.equal(a.conversation_id, thread.conversation_id);
  assert.equal(a.conversation_title, 'Fix login');
  const list = await d.call('GET', `/api/cards?conversation_id=${encodeURIComponent(thread.conversation_id)}`, { token });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.cards.map((c) => c.title).sort(), ['First', 'Second']);
  assert.equal((await d.call('GET', `/api/cards?conversation_id=${'x'.repeat(201)}`, { token })).status, 400);
  for (const name of ['conversation_id', 'conversation_title']) {
    assert.equal((await create({ [name]: 'x'.repeat(200) })).status, 201, name);
    assert.equal((await create({ [name]: 'x'.repeat(201) })).status, 400, name);
    assert.equal((await create({ [name]: 3 })).status, 400, name);
  }
});

test('the notice carries the conversation', async () => {
  const { d, create } = await desk();
  const card = (await create({ ...thread, callback_url: 'https://agent.example.com/hook' })).body;
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('superadmin'), body: { note: 'ok' } });
  await d.settle();
  const sent = JSON.parse(d.calls[0].init.body);
  assert.equal(sent.conversation_id, thread.conversation_id);
  assert.equal(sent.conversation_title, 'Fix login');
});

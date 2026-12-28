// What a card asks of the reader now: one state line on top, earlier answers folded below, and a newer
// proposal that replaces the round before it so one topic has one live card.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { send, signIn } from './session-helpers.mjs';

const ITEMS = [
  { id: 'a', label: 'First row', options: ['yes', 'no'] },
  { id: 'b', label: 'Second row', options: ['yes', 'no'] },
];

async function desk() {
  const d = await makeDesk();
  const token = await d.agentToken();
  const create = (extra) => d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'A card', ...extra } });
  const answer = async (id, body) => d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('trainer'), body });
  const jar = await signIn(d, 'trainer');
  const html = async (path) => (await send(d, 'GET', path, { jar })).text;
  return { d, token, create, answer, html };
}

const has = (text, part) => text.indexOf(part) !== -1;

test('replaces must name a card the agent may close', async () => {
  const { d, create } = await desk();
  assert.equal((await create({ replaces: 'no-such-card' })).status, 400);
  const other = await d.agentToken('other-agent');
  const theirs = (await d.call('POST', '/api/cards', { token: other, body: { kind: 'judge_label', title: 'Theirs' } })).body;
  assert.equal((await create({ replaces: theirs.id })).status, 403);
});

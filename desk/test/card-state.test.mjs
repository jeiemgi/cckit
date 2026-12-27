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

test('a card with unanswered rows says how many are left; answered whole, it says there is nothing to do', async () => {
  const { create, answer, html } = await desk();
  const { body } = await create({ items: ITEMS });
  assert.ok(has(await html(`/cards/${body.id}`), 'Your turn: 2 of 2 left.'));
  await answer(body.id, { choices: { a: 'yes' } });
  assert.ok(has(await html(`/cards/${body.id}`), 'Your turn: 1 of 2 left.'));
  await answer(body.id, { choices: { a: 'yes', b: 'no' } });
  const page = await html(`/cards/${body.id}`);
  assert.ok(has(page, 'Sent. Nothing to do.'));
  assert.ok(has(page, 'The agent has not read it yet.'));
  // The answers sit in one folded history after the form, not before the questions.
  assert.ok(has(page, '<details class="history"><summary>History: 2 answers · version 1</summary>'));
  assert.ok(page.indexOf('class="state-line') < page.indexOf('<details class="history">'));
});

test('a card without rows asks for its one choice', async () => {
  const { create, html } = await desk();
  const { body } = await create({ options: ['pass', 'fail'] });
  assert.ok(has(await html(`/cards/${body.id}`), 'Your turn to answer.'));
});

test('a new proposal with replaces closes the earlier card, and each page links the other', async () => {
  const { d, token, create, answer, html } = await desk();
  const old = (await create({ title: 'Round one', items: ITEMS })).body;
  await answer(old.id, { choices: { a: 'yes' } });
  const { status, body: fresh } = await create({ title: 'Round two', items: ITEMS, replaces: old.id });
  assert.equal(status, 201);
  assert.equal(fresh.replaces, old.id);
  const earlier = (await d.call('GET', `/api/cards/${old.id}`, { token })).body;
  assert.equal(earlier.status, 'closed');
  assert.equal(earlier.replaced_by, fresh.id);
  const oldPage = await html(`/cards/${old.id}`);
  assert.ok(has(oldPage, 'No need to answer this one: it was replaced by'));
  assert.ok(has(oldPage, `<a href="/cards/${fresh.id}">Round two</a>`));
  const newPage = await html(`/cards/${fresh.id}`);
  assert.ok(has(newPage, 'This is the newest proposal. It replaces:'));
  assert.ok(has(newPage, `<a href="/cards/${old.id}">Round one</a>`));
  // The inbox lists only the live round.
  const list = await html('/');
  assert.ok(has(list, 'Round two'));
  assert.equal(has(list, 'Round one'), false);
});

test('replaces must name a card the agent may close', async () => {
  const { d, create } = await desk();
  assert.equal((await create({ replaces: 'no-such-card' })).status, 400);
  const other = await d.agentToken('other-agent');
  const theirs = (await d.call('POST', '/api/cards', { token: other, body: { kind: 'judge_label', title: 'Theirs' } })).body;
  assert.equal((await create({ replaces: theirs.id })).status, 403);
});

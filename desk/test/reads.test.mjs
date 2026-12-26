import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { seedCard, send, signIn } from './session-helpers.mjs';

async function answered(d, over = {}) {
  const { card, agent } = await seedCard(d, over);
  const person = await d.personToken('admin');
  const res = await d.call('POST', `/api/cards/${card.id}/answers`, { token: person, body: { choice: 'pass' } });
  assert.equal(res.status, 201);
  return { card, agent, person };
}

test('an answer stays unread until an agent reads its card, and the unread list names the card', async () => {
  const d = await makeDesk();
  const { card, agent, person } = await answered(d, { requested_from: 'https://example.com/thread' });

  let unread = (await d.call('GET', '/api/answers/unread', { token: agent })).body;
  assert.equal(unread.answers.length, 1);
  assert.equal(unread.answers[0].card_id, card.id);
  assert.equal(unread.answers[0].requested_from, 'https://example.com/thread');
  assert.match(unread.answers[0].url, new RegExp(`/cards/${card.id}$`));

  // A person reading the card, by API or on the page, marks nothing; the page says the agent has not read it.
  await d.call('GET', `/api/cards/${card.id}`, { token: person });
  const jar = await signIn(d, 'admin');
  assert.match((await send(d, 'GET', `/cards/${card.id}`, { jar })).text, /the agent has not read it yet/);
  assert.equal((await d.call('GET', '/api/answers/unread', { token: agent })).body.answers.length, 1);

  // An agent reading the card marks it, and the list itself marked nothing before that.
  const read = (await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body;
  assert.ok(read.answers[0].read_by_agent_at);
  unread = (await d.call('GET', '/api/answers/unread', { token: agent })).body;
  assert.equal(unread.answers.length, 0);
  assert.doesNotMatch((await send(d, 'GET', `/cards/${card.id}`, { jar })).text, /the agent has not read it yet/);
});

test('the wait route marks the answer it returns as read', async () => {
  const d = await makeDesk();
  const { card, agent } = await answered(d);
  const res = await d.call('GET', `/api/cards/${card.id}/wait?timeout=0`, { token: agent });
  assert.equal(res.body.answers.length, 1);
  assert.equal((await d.call('GET', '/api/answers/unread', { token: agent })).body.answers.length, 0);
});

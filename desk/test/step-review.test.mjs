// A card opens as a step-by-step review: a fixed header with the controls, the history closed at the end,
// and warnings to the agent when a card is not written in plain words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardWarnings } from '../src/cards.js';
import { makeDesk } from './helpers.mjs';
import { send, signIn } from './session-helpers.mjs';

async function desk() {
  const d = await makeDesk();
  const token = await d.agentToken('t3');
  const jar = await signIn(d, 'admin');
  const create = async (extra = {}) => d.call('POST', '/api/cards', { token, body: { kind: 'plan_draft', title: 'A plan', ...extra } });
  return { d, jar, create };
}

test('a card written in plain words gets no warnings', async () => {
  const { create } = await desk();
  const res = await create({ body_md: 'Why we ask.', items: [{ id: 'a', label: 'Send the reminder a day early', body_md: 'Students miss the deadline.', options: ['Yes', 'No'] }] });
  assert.equal(res.status, 201);
  assert.equal(res.body.warnings, undefined);
});

test('a row with tool names, two questions or no why gets a warning back', async () => {
  const { create } = await desk();
  const res = await create({ items: [
    { id: 'a', label: 'Merge the PR after CI?', body_md: 'It is green.', options: ['Yes', 'No'] },
    { id: 'b', label: 'Ship it? Today?', body_md: 'Ready.', options: ['Yes', 'No'] },
    { id: 'c', label: 'Pick a colour', options: ['Green', 'Blue'] },
  ] });
  assert.equal(res.status, 201);
  const rules = res.body.warnings.map((w) => `${w.item}:${w.rule}`).sort();
  assert.deepEqual(rules, ['a:plain_words', 'b:one_question', 'c:why']);
  assert.deepEqual(cardWarnings([{ id: 'x', label: 'Plain words', body_md: 'Because.' }]), []);
});

test('the open card has a fixed header with the controls and its history closed at the end', async () => {
  const { d, jar, create } = await desk();
  const card = (await create({ items: [{ id: 'a', label: 'One question', body_md: 'Why.', options: ['Yes', 'No'] }] })).body;
  const html = (await send(d, 'GET', `/cards/${card.id}`, { jar })).text;
  assert.match(html, /<header class="hero">[\s\S]*?<h1>A plan<\/h1>/);
  assert.match(html, /<details class="card-more"><summary>/);
  assert.ok(html.indexOf('class="card-more"') > html.indexOf('data-section'), 'the history comes after the questions');
  assert.ok(html.includes('<script src="/static/steps.js" defer></script>'));
  assert.equal((await send(d, 'GET', '/static/steps.js', { jar })).status, 200);
});

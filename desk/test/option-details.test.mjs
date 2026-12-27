// An option may carry what it does and its pros and cons: the API keeps them beside the option labels, the
// answer still names the label, and the page draws each option full width with a green plus per pro and a
// red minus per con.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { send, signIn } from './session-helpers.mjs';

const SHIP = { label: 'Ship today', detail: 'Merge and deploy now.', pros: ['Users get it today'], cons: ['No soak time'] };
const ITEM = {
  id: 'when',
  label: 'When',
  body_md: 'Pick a day.',
  options: [SHIP, 'Wait a week'],
};

async function desk(body = {}) {
  const d = await makeDesk();
  const agent = await d.agentToken('planner');
  const create = (extra) => d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'Ship?', ...extra } });
  const made = await create(body);
  return { d, agent, create, made };
}

test('card options and row options keep their details; plain strings still work', async () => {
  const { made } = await desk({ options: [SHIP, 'Wait'], items: [ITEM] });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(made.body.options, ['Ship today', 'Wait']);
  assert.deepEqual(made.body.option_details, { 'Ship today': { detail: 'Merge and deploy now.', pros: ['Users get it today'], cons: ['No soak time'] } });
  assert.deepEqual(made.body.items[0].options, ['Ship today', 'Wait a week']);
  assert.deepEqual(made.body.items[0].option_details['Ship today'].cons, ['No soak time']);
  const plain = await desk({ options: ['a', 'b'] });
  assert.equal(plain.made.body.option_details, null);
});

test('bad option details are refused', async () => {
  const { create } = await desk({ options: ['a'] });
  for (const options of [[{ detail: 'x' }], [{ label: 'a', extra: 1 }], [{ label: 'a', pros: 'one' }], [{ label: 'a', pros: Array(6).fill('p') }], [{ label: 'a', cons: ['x'.repeat(161)] }]]) {
    assert.equal((await create({ options })).status, 400, JSON.stringify(options));
  }
  assert.equal((await create({ items: [{ ...ITEM, options: [{ label: 'x'.repeat(61) }, 'b'] }] })).status, 400);
});

test('an edit that sends the row back as read keeps its details, and new options replace them', async () => {
  const { d, agent, made } = await desk({ options: [SHIP, 'Wait'], items: [ITEM] });
  const id = made.body.id;
  const edit = (body) => d.call('PATCH', `/api/cards/${id}`, { token: agent, body: { note: 'tweak', ...body } });
  assert.equal((await edit({ title: 'Ship now?', items: made.body.items })).status, 200);
  let card = (await d.call('GET', `/api/cards/${id}`, { token: agent })).body;
  assert.deepEqual(card.items[0].option_details, made.body.items[0].option_details);
  assert.deepEqual(card.option_details, made.body.option_details);
  assert.equal((await edit({ options: ['Yes', 'No'] })).status, 200);
  card = (await d.call('GET', `/api/cards/${id}`, { token: agent })).body;
  assert.equal(card.option_details, null);
});

test('an answer names the option by its label', async () => {
  const { d, made } = await desk({ options: [SHIP, 'Wait'] });
  const r = await d.call('POST', `/api/cards/${made.body.id}/answers`, { token: await d.personToken('admin'), body: { choice: 'Ship today' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});

test('the page draws the detail and a marked line per pro and con, with no "Pros:" label', async () => {
  const { d, made } = await desk({ options: [SHIP, 'Wait'], items: [ITEM] });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${made.body.id}`, { jar })).text;
  assert.ok(page.includes('<label class="segment detailed">'));
  assert.ok(page.includes('<label class="opt detailed">'));
  assert.ok(page.includes('<span class="opt-label">Ship today</span><span class="opt-detail">Merge and deploy now.</span>'));
  assert.ok(page.includes('<li class="pro"><span class="opt-sign"><svg'));
  assert.ok(page.includes('<li class="con"><span class="opt-sign"><svg'));
  assert.ok(page.includes('</span>Users get it today</li>'));
  assert.equal(/Pros:/i.test(page), false);
  assert.ok(page.includes('<span>Wait a week</span>'), 'a plain option stays as it was');
});

test('a row carries its own pros, cons and suggestion, drawn under its text with the same marks', async () => {
  const row = { ...ITEM, options: ['Yes', 'No'], pros: ['Fast'], cons: ['Costs a review'], suggestion: 'Start with the operator.' };
  const { d, made, create } = await desk({ items: [row] });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual([made.body.items[0].pros, made.body.items[0].cons, made.body.items[0].suggestion], [['Fast'], ['Costs a review'], 'Start with the operator.']);
  assert.equal((await create({ items: [{ ...row, pros: ['x'.repeat(161)] }] })).status, 400);
  assert.equal((await create({ items: [{ ...row, suggestion: 'x'.repeat(501) }] })).status, 400);
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${made.body.id}`, { jar })).text;
  assert.ok(page.includes('<div class="row-points"><ul class="opt-points"><li class="pro"><span class="opt-sign"><svg'));
  assert.ok(page.includes('</span>Costs a review</li>'));
  assert.ok(page.includes('<p class="row-tip"><strong>Suggestion:</strong> Start with the operator.</p>'));
});

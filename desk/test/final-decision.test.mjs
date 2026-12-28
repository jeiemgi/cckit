// A row marked final is the decision itself: it is sent only by its own button. Server side: the API keeps the
// mark and the page draws the button. In Chromium (skipped without Playwright unless DESK_PHONE_REQUIRED=1, as
// test/phone-overflow.test.mjs): a change elsewhere sends without the final row, a change in it sends nothing,
// the button sends it, and later sends carry what the button sent.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, send, signIn } from './session-helpers.mjs';

let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  chromium = null;
}
const REQUIRED = process.env.DESK_PHONE_REQUIRED === '1';

const ITEMS = [
  { id: 'look', label: 'Look', options: ['Good', 'Change'], body_md: 'Context.' },
  { id: 'ship', label: 'Ship it', options: ['Ship', 'Wait'], body_md: 'The decision.', final: true },
];

async function desk(extra = {}) {
  const d = await makeDesk();
  const agent = await d.agentToken('planner');
  const made = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'Final decision', body_md: 'Intro', items: ITEMS, ...extra } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { d, agent, id: made.body.id, card: made.body };
}

test('a row may be marked final; the API keeps the mark and checks it', async () => {
  const { d, agent, card } = await desk();
  assert.deepEqual(card.items, ITEMS);
  const bad = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'x', items: [{ ...ITEMS[1], final: 'yes' }] } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /final must be true or false/);
  const off = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'x', items: [{ ...ITEMS[0], final: false }] } });
  assert.deepEqual(off.body.items, [ITEMS[0]]);
});

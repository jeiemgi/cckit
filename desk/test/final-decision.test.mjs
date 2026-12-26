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

test('the page draws a send button only in the final row, and in every row of an irreversible card', async () => {
  const { d, id } = await desk();
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(page.includes('<li id="section-ship" class="final" data-final data-sent-choice="" data-sent-note="">'));
  assert.ok(page.includes('<li id="section-look">'));
  assert.equal(page.match(/data-send-decision/g).length, 1);
  const other = await desk({ irreversible: true });
  const all = (await send(other.d, 'GET', `/cards/${other.id}`, { jar: await signIn(other.d, 'admin') })).text;
  assert.equal(all.match(/data-send-decision/g).length, 2);
});

test('in the browser the final row waits for its button, and later sends keep what it sent', { skip: chromium || REQUIRED ? false : 'playwright is not installed' }, async (t) => {
  assert.ok(chromium, 'DESK_PHONE_REQUIRED=1 but playwright is not installed');
  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    if (REQUIRED) throw e;
    t.skip(`chromium did not start: ${e.message.split('\n')[0]}`);
    return;
  }
  try {
    const { d, agent, id } = await desk();
    const jar = await signIn(d, 'admin');
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (!req.url().startsWith(ORIGIN)) return route.abort();
      const headers = { ...req.headers(), cookie: `desk_session=${jar.desk_session}` };
      const res = await d.handler.fetch(new Request(req.url(), { method: req.method(), headers, body: req.postDataBuffer() ?? undefined, redirect: 'manual' }), d.env, d.ctx);
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/cards/${id}`, { waitUntil: 'load' });
    const answers = async () => (await d.call('GET', `/api/cards/${id}`, { token: agent })).body.answers;
    const settle = (n) => page.waitForFunction(() => !document.querySelector('form.htmx-request'), null, { timeout: 5000 }).then(() => page.waitForTimeout(n));

    await page.click('label.segment:has(input[name="item.ship"][value="Ship"])');
    await settle(900);
    assert.equal((await answers()).length, 0, 'a change in the final row sends nothing');

    await page.click('label.segment:has(input[name="item.look"][value="Good"])');
    await settle(900);
    let list = await answers();
    assert.equal(list.length, 1);
    assert.deepEqual(list.at(-1).choices, { look: 'Good' }, 'a send from another row leaves the final row out');

    await page.click('[data-send-decision]');
    await settle(600);
    list = await answers();
    assert.deepEqual(list.at(-1).choices, { look: 'Good', ship: 'Ship' }, 'the button sends the decision');

    await page.click('label.segment:has(input[name="item.ship"][value="Wait"])');
    await page.click('label.segment:has(input[name="item.look"][value="Change"])');
    await settle(900);
    list = await answers();
    assert.deepEqual(list.at(-1).choices, { look: 'Change', ship: 'Ship' }, 'later sends carry what the button sent');
    await context.close();
  } finally {
    await browser.close();
  }
});

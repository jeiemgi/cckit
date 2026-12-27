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

test('every section has its own send button, the final one says so, and the foot sends all', async () => {
  const { d, id } = await desk();
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(page.includes('<li id="section-ship" data-section class="final">'));
  assert.ok(page.includes('<li id="section-look" data-section>'));
  assert.equal(page.match(/data-send-section/g).length, 2);
  assert.equal(page.match(/>Send decision</g).length, 1);
  assert.equal(page.match(/>Send this section</g).length, 1);
  assert.match(page, /<button type="submit" class="btn btn-primary btn-block" name="send_all" value="1" data-send-all>Send all<\/button>/);
  assert.match(page, /hx-trigger="submit, desk-send"/);
  const other = await desk({ irreversible: true });
  const all = (await send(other.d, 'GET', `/cards/${other.id}`, { jar: await signIn(other.d, 'admin') })).text;
  assert.equal(all.match(/>Send decision</g).length, 2);
});

test('in the browser nothing is sent until a section button or Send all is pressed', { skip: chromium || REQUIRED ? false : 'playwright is not installed' }, async (t) => {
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
    const go = (n) => page.click(n === 'last' ? '.steps-progress [data-go]:last-child' : `.steps-progress [data-go="${n}"]`);

    // The card opens as a review in steps: step 1 is the first row.
    await go(1);
    await page.click('label.segment:has(input[name="item.look"][value="Good"])');
    await settle(900);
    assert.equal((await answers()).length, 0, 'a change sends nothing');
    assert.equal(await page.getAttribute('#section-look', 'data-dirty'), '1', 'the section shows it is not sent');

    await page.click('#section-look [data-send-section]');
    await settle(600);
    let list = await answers();
    assert.equal(list.length, 1);
    assert.deepEqual(list.at(-1).choices, { look: 'Good' }, 'a section sends itself alone');

    await page.click('label.segment:has(input[name="item.look"][value="Change"])');
    await go(2);
    await page.click('label.segment:has(input[name="item.ship"][value="Ship"])');
    await page.click('#section-ship [data-send-section]');
    await settle(600);
    list = await answers();
    assert.deepEqual(list.at(-1).choices, { look: 'Good', ship: 'Ship' }, 'another section keeps what was last sent');

    await go('last');
    await page.fill('#note', 'All of it');
    await page.click('[data-send-all]');
    await page.waitForURL((u) => u.search.includes('done=1'), { timeout: 5000 });
    list = await answers();
    assert.deepEqual(list.at(-1).choices, { look: 'Change', ship: 'Ship' }, 'Send all sends everything on screen');
    assert.equal(list.at(-1).note, 'All of it');
    await context.close();
  } finally {
    await browser.close();
  }
});

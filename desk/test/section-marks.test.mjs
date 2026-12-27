// A mark drawn on a row's image goes with that row's section send, and the other rows' unsent choices and notes
// stay on screen after the redraw that send causes. In Chromium (skipped without Playwright unless
// DESK_PHONE_REQUIRED=1, as test/phone-overflow.test.mjs).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { makeDesk, png } from './helpers.mjs';
import { ORIGIN, signIn } from './session-helpers.mjs';

let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  chromium = null;
}
const REQUIRED = process.env.DESK_PHONE_REQUIRED === '1';

test('a section send carries the marks on its image and keeps the other rows as typed', { skip: chromium || REQUIRED ? false : 'playwright is not installed' }, async (t) => {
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
    const d = await makeDesk();
    const agent = await d.agentToken('planner');
    const items = [
      { id: 'a', label: 'Row A', options: ['Good', 'Change'] },
      { id: 'b', label: 'Row B', options: ['Good', 'Change'] },
    ];
    const made = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'Marks', body_md: 'Intro', items } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.id;
    const up = await d.upload(id, png(400, 300), { token: agent, item: 'a' });
    assert.equal(up.status, 201);
    const jar = await signIn(d, 'admin');
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (!req.url().startsWith(ORIGIN)) return route.abort();
      const headers = { ...req.headers(), cookie: `desk_session=${jar.desk_session}` };
      const body = ['GET', 'HEAD'].includes(req.method()) ? undefined : (req.postDataBuffer() ?? undefined);
      const res = await d.handler.fetch(new Request(req.url(), { method: req.method(), headers, body, redirect: 'manual' }), d.env, d.ctx);
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/cards/${id}`, { waitUntil: 'load' });
    const settle = (n) => page.waitForFunction(() => !document.querySelector('form.htmx-request'), null, { timeout: 5000 }).then(() => page.waitForTimeout(n));


    const go = (n) => page.click(n === 'last' ? '.steps-progress [data-go]:last-child' : `.steps-progress [data-go="${n}"]`);
    await go(1);
    await page.waitForSelector('#section-a figure[data-ready]');
    await page.locator('#section-a .tools button').first().click();
    const box = await page.locator('#section-a .stage img').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + Math.min(40, box.height / 2));
    assert.notEqual(await page.inputValue('input[name="marks"]'), '', 'the mark is drawn');
    await go(2);
    await page.click('label.segment:has(input[name="item.b"][value="Change"])');
    await page.locator('#section-b .item-note-field summary').click();
    await page.fill('textarea[name="item_note.b"]', 'not sent yet');
    await go(1);
    await page.click('label.segment:has(input[name="item.a"][value="Change"])');
    await page.click('#section-a [data-send-section]');
    await settle(600);

    const last = (await d.call('GET', `/api/cards/${id}`, { token: agent })).body.answers.at(-1);
    assert.deepEqual(last.choices, { a: 'Change' }, 'the section sends its own choice alone');
    assert.equal(last.marks.length, 1, 'the mark on its image goes with it');
    assert.equal(await page.inputValue('textarea[name="item_note.b"]'), 'not sent yet', 'the other row keeps its note');
    assert.ok(await page.isChecked('input[name="item.b"][value="Change"]'), 'and its choice');
    assert.equal(await page.getAttribute('#section-b', 'data-dirty'), '1', 'and still shows it is not sent');
    assert.equal(await page.inputValue('input[name="marks"]'), '', 'a sent mark is not sent again');
    await context.close();
  } finally {
    await browser.close();
  }
});

// A card opened by its address sits beside a list of cards, never beside a screen that is not one
// (Agentes, the Board, Chat, Ajustes, Más, Perfil): such a screen does not fit the list column (#954).
// The browser part runs the real app in Chromium through the test handler, as phone-overflow.test.mjs
// does, and skips when Playwright is not installed unless DESK_PHONE_REQUIRED=1 (set in CI).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, seedCard, signIn } from './session-helpers.mjs';

let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  chromium = null;
}
const REQUIRED = process.env.DESK_PHONE_REQUIRED === '1';

test('the store sends a card opened from a screen with no cards to Pendientes', () => {
  const store = readFileSync(new URL('../app/src/lib/store.svelte.js', import.meta.url), 'utf8');
  assert.match(store, /const CARD_LISTS = \['inbox', 'avisos', 'borradores', 'historial'\];/, 'the screens that list cards');
  assert.match(store, /if \(view === 'c' && !CARD_LISTS\.includes\(desk\.list\)\) desk\.list = 'inbox';/, 'any other screen gives way to Pendientes');
});

test('a card opened by its address beside Agentes shows the list of cards', { skip: chromium || REQUIRED ? false : 'playwright is not installed' }, async (t) => {
  assert.ok(chromium, 'DESK_PHONE_REQUIRED=1 but playwright is not installed (see NODE_PATH in the CI job)');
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
    Object.assign(d.env, { DESK_LANG: 'es' });
    await seedCard(d);
    const jar = await signIn(d, 'admin');
    const { results } = await d.env.DB.prepare('SELECT id FROM cards').all();
    const card = results[0].id;
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.route('**/*', async (route) => {
        const url = route.request().url();
        if (!url.startsWith(ORIGIN)) return route.abort();
        const res = await d.handler.fetch(new Request(url, { headers: { cookie: `desk_session=${jar.desk_session}` }, redirect: 'manual' }), d.env, d.ctx);
        return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      });
      const page = await context.newPage();
      for (const from of ['agentes', 'board', 'ajustes', 'mas']) {
        await page.goto(`${ORIGIN}/app#/${from}`, { waitUntil: 'load' });
        await page.waitForFunction((v) => document.querySelector('.inbox')?.getAttribute('aria-label') === v, { agentes: 'Agentes', board: 'Board', ajustes: 'Ajustes', mas: 'Más' }[from]);
        await page.evaluate((id) => { location.hash = `#/c/${id}`; }, card);
        await page.waitForSelector('.shell.reading');
        const seen = await page.evaluate(() => ({
          list: document.querySelector('.inbox')?.getAttribute('aria-label'),
          rows: document.querySelectorAll('.inbox a[href^="#/c/"]').length,
          agents: !!document.querySelector('.inbox .agents'),
          sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        }));
        assert.deepEqual(seen, { list: 'Pendientes', rows: 1, agents: false, sideways: false }, `${width}px, card opened from ${from}`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

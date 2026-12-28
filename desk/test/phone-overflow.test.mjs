// No desk page scrolls sideways at phone width (320 and 390 CSS pixels), cards with long row labels, long
// options and sections included. 320 also stands for a 390 phone with Safari's text size raised. Runs the real
// pages in Chromium through the test handler. Skips with a note when Playwright or its browser is not
// installed, unless DESK_PHONE_REQUIRED=1 (set in CI, .github/workflows/test.yml), where that fails it.
// Run it locally where they are installed:
//   node --test test/phone-overflow.test.mjs
// DESK_PHONE_CARDS=<file.json> adds cards to check, such as a live card copied from GET /api/cards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { makeDesk, png } from './helpers.mjs';
import { ORIGIN, signIn } from './session-helpers.mjs';

// require, not import: a globally installed Playwright is found through NODE_PATH, which import ignores.
let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  chromium = null;
}

const LONG = 'Crear issue (el agente A lo construye y lo revisa)';
const row = (id, over = {}) => ({
  id,
  label: `Issue: prompt del agente B con plantilla de PR, revisión del cuerpo y etiqueta ${id}`,
  options: [LONG, 'Crear issue (el agente B lo construye)', 'No'],
  ...over,
});
const UNBROKEN = 'https://desk.example.com/una-ruta-muy-larga-sin-espacios-que-no-se-puede-cortar-en-ningun-lado';

async function seed(d) {
  const agent = await d.agentToken('planner');
  const make = async (body) => {
    const res = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'Limpieza del roadmap: 10 issues desactualizados o por decidir', ...body } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id;
  };
  await make({
    body_md: `Contexto con un enlace largo ${UNBROKEN} y \`codigo_muy_largo_sin_espacios_${'x'.repeat(60)}\`.`,
    options: ['Aplicar', 'Tengo notas'],
    items: [row('a'), row('b'), row('c', { options: ['Sí, cuando estén los 3 arreglos', 'Sí, ya', 'Todavía no'] }), row('d', { options: ['x'.repeat(60), 'y'.repeat(60)] })],
  });
  const sections = await make({
    body_md: 'Intro',
    items: [row('s1', { body_md: `**1. Preparación** se marca sola. ${UNBROKEN}` }), row('s2', { body_md: '- uno\n- dos' })],
    items_required: true,
  });
  // Wide captures, one on the card and one in a row, each with its note field.
  await d.upload(sections, png(2880, 1800), { token: agent });
  await d.upload(sections, png(2880, 1800), { token: agent, item: 's1' });
  // Options with a detail and pros and cons, on the card and in a section.
  const detailed = { label: LONG, detail: `Lo que hace la opción, con un enlace ${UNBROKEN}`, pros: ['Rápido y sin costo', `Sin cortes ${UNBROKEN}`], cons: ['Necesita una revisión más'] };
  await make({ options: [detailed, 'No'], items: [row('p1', { body_md: 'Elige', options: [detailed, 'No'] })] });
  const extra = process.env.DESK_PHONE_CARDS ? JSON.parse(readFileSync(process.env.DESK_PHONE_CARDS, 'utf8')) : [];
  for (const card of [extra].flat()) await make(card);
  const answered = await make({ items: [row('a'), row('b')] });
  await d.call('POST', `/api/cards/${answered}/answers`, { token: await d.personToken('admin'), body: { choices: { a: LONG }, item_notes: { b: `Nota larga ${UNBROKEN}` } } });
}

const REQUIRED = process.env.DESK_PHONE_REQUIRED === '1';

test('no desk page scrolls sideways at phone width', { skip: chromium || REQUIRED ? false : 'playwright is not installed' }, async (t) => {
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
    await seed(d);
    const jar = await signIn(d, 'admin');
    const { results } = await d.env.DB.prepare('SELECT id FROM cards').all();
    const paths = ['/', '/?view=history', '/?view=other', ...results.map((r) => `/cards/${r.id}`), '/settings', '/preferences', '/connections', '/connect',
      // The app at /app: its lists, every card, Ajustes and the Board.
      '/app#/', '/app#/historial', '/app#/borradores', '/app#/mas', '/app#/ajustes', '/app#/board', ...results.map((r) => `/app#/c/${r.id}`)];
    for (const width of [320, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await context.route('**/*', async (route) => {
        const url = route.request().url();
        if (!url.startsWith(ORIGIN)) return route.abort();
        const res = await d.handler.fetch(new Request(url, { headers: { cookie: `desk_session=${jar.desk_session}` }, redirect: 'manual' }), d.env, d.ctx);
        const headers = Object.fromEntries(res.headers);
        return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
      });
      const page = await context.newPage();
      const wide = [];
      for (const path of paths) {
        await page.goto(`${ORIGIN}${path}`, { waitUntil: 'load' });
        if (path.startsWith('/app')) await page.waitForTimeout(400);
        const over = await page.evaluate(() => {
          const root = document.documentElement;
          if (root.scrollWidth <= root.clientWidth) return null;
          const limit = root.clientWidth;
          const culprits = [...document.querySelectorAll('body *')]
            .filter((el) => el.getBoundingClientRect().right > limit + 0.5)
            .map((el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`)
            .slice(0, 5);
          return `${root.scrollWidth} > ${limit}: ${culprits.join(', ')}`;
        });
        if (over) wide.push(`${width}px ${path} ${over}`);
      }
      await context.close();
      assert.deepEqual(wide, [], wide.join('\n'));
    }
  } finally {
    await browser.close();
  }
});

// Agentes › Ahora reads the desk: cards waiting on the person, answers no agent has read, open agent
// cards with no trace_id or requested_from, and a Langfuse link when the desk has one.
// The browser part runs Ahora in Chromium through the test handler, as phone-overflow.test.mjs does.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, send, signIn } from './session-helpers.mjs';
import { traceUrl } from '../src/agents-now.js';

const TRACE = 'a'.repeat(32);
let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  chromium = null;
}
const REQUIRED = process.env.DESK_PHONE_REQUIRED === '1';
const AGENTS_CHUNK = {
  '/static/app-agents.js': { file: 'app-agents.js', type: 'text/javascript' },
  '/static/app-agents.css': { file: 'app-agents.css', type: 'text/css' },
};
const cookie = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

async function desk(role = 'trainer') {
  const d = await makeDesk();
  const token = await d.agentToken('builder-1');
  const create = async (extra) => (await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'A card', options: ['yes', 'no'], ...extra } })).body;
  const jar = await signIn(d, role);
  const now = async () => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/agents/now`, { headers: { cookie: cookie(jar) } }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  const answer = async (id) => {
    const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/cards/${id}/answer`, {
      method: 'POST', headers: { cookie: cookie(jar), 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ choices: { _: 'yes' }, version: 1 }),
    }), d.env, d.ctx);
    return res.status;
  };
  return { d, token, create, now, answer };
}

test('signed out, the route answers 401', async () => {
  const d = await makeDesk();
  assert.equal((await send(d, 'GET', '/app/api/agents/now')).status, 401);
});

test('an unanswered card waits on the person; once answered it leaves and its answer is unread until an agent reads it', async () => {
  const { d, token, create, now, answer } = await desk();
  const card = await create({ title: 'Pick one', trace_id: TRACE, requested_from: 'thread 1' });
  await create({ kind: 'trace_note', title: 'Just a note', options: ['ok'], trace_id: TRACE, requested_from: 'thread 1' });
  let r = (await now()).body;
  assert.deepEqual(r.waiting.map((c) => c.title), ['Pick one'], 'a trace note asks nothing');
  assert.equal(r.waiting[0].card_id, card.id);
  assert.equal(r.waiting[0].agent, 'builder-1');
  assert.equal(r.waiting[0].from, 'thread 1');
  assert.deepEqual(r.unread, []);
  assert.deepEqual(r.untraced, []);

  assert.equal(await answer(card.id), 200);
  r = (await now()).body;
  assert.deepEqual(r.waiting, []);
  assert.equal(r.unread.length, 1);
  assert.equal(r.unread[0].card_id, card.id);
  assert.ok(r.unread[0].answer_id);
  // The same rows the agents read at GET /api/answers/unread.
  const api = (await d.call('GET', '/api/answers/unread', { token })).body;
  assert.deepEqual(api.answers.map((a) => a.answer_id), r.unread.map((a) => a.answer_id));

  await d.call('GET', `/api/cards/${card.id}`, { token }); // an agent reads the card, and so its answers
  assert.deepEqual((await now()).body.unread, []);
});

test('an open agent card with no trace_id or requested_from is listed with what it lacks', async () => {
  const { create, now } = await desk();
  await create({ title: 'No trace', requested_from: 'thread 2' });
  await create({ title: 'No origin', trace_id: TRACE });
  await create({ title: 'Both', trace_id: TRACE, requested_from: 'thread 3' });
  const r = (await now()).body;
  const by = Object.fromEntries(r.untraced.map((c) => [c.title, c.missing]));
  assert.deepEqual(by, { 'No trace': ['trace_id'], 'No origin': ['requested_from'] });
});

test('a trace links to Langfuse only when LANGFUSE_BASE_URL is an https address', async () => {
  const { d, create, now } = await desk();
  await create({ title: 'Traced', trace_id: TRACE, requested_from: 'thread 1' });
  let r = (await now()).body;
  assert.equal(r.langfuse, false);
  assert.equal(r.waiting[0].trace, null);
  d.env.LANGFUSE_BASE_URL = 'https://langfuse.example.com/';
  r = (await now()).body;
  assert.equal(r.langfuse, true);
  assert.equal(r.waiting[0].trace, `https://langfuse.example.com/trace/${TRACE}`);
  assert.equal(traceUrl({ LANGFUSE_BASE_URL: 'http://plain.example.com' }, TRACE), null);
  assert.equal(traceUrl({ LANGFUSE_BASE_URL: 'https://x.example.com' }, 'not-hex'), null);
});

test('a role that may not read the desk is refused, as on every app route', async () => {
  const { create, now } = await desk('support');
  await create({ title: 'Not for support' });
  assert.equal((await now()).status, 403);
});

test('a builder, who answers no kind, has nothing waiting but sees the untraced cards', async () => {
  const { create, now } = await desk('builder');
  await create({ title: 'No trace' });
  const r = (await now()).body;
  assert.deepEqual(r.waiting, []);
  assert.deepEqual(r.untraced.map((c) => c.title), ['No trace']);
});

test('Ahora shows the desk cards as live and marks the sample numbers, at 1440 and 390 px', { skip: chromium || REQUIRED ? false : 'playwright is not installed' }, async (t) => {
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
    const { d, create } = await desk('admin');
    Object.assign(d.env, { DESK_LANG: 'es', LANGFUSE_BASE_URL: 'https://langfuse.example.com' });
    const card = await create({ title: 'Elige el texto del botón', trace_id: TRACE, requested_from: 'thread 1' });
    await create({ title: 'Tarjeta sin traza' });
    const jar = await signIn(d, 'admin');
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.route('**/*', async (route) => {
        const url = route.request().url();
        if (!url.startsWith(ORIGIN)) return route.abort();
        // The test handler serves app.js and app.css only; Agentes' own chunk comes from static/ here.
        const chunk = AGENTS_CHUNK[new URL(url).pathname];
        if (chunk) return route.fulfill({ status: 200, contentType: chunk.type, body: readFileSync(new URL(`../static/${chunk.file}`, import.meta.url)) });
        const res = await d.handler.fetch(new Request(url, { headers: { cookie: `desk_session=${jar.desk_session}` }, redirect: 'manual' }), d.env, d.ctx);
        return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      });
      const page = await context.newPage();
      await page.goto(`${ORIGIN}/app#/agentes/ahora`, { waitUntil: 'load' });
      await page.waitForSelector(`.agents a[href="#/c/${card.id}"]`);
      const seen = await page.evaluate(() => ({
        trace: [...document.querySelectorAll('.agents a[href*="langfuse.example.com/trace/"]')].length,
        notes: [...document.querySelectorAll('.agents [role="note"]')].map((n) => n.textContent),
        untraced: document.body.textContent.includes('Tarjeta sin traza'),
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
      assert.ok(seen.trace >= 1, `${width}: a traced card links to Langfuse`);
      assert.ok(seen.untraced, `${width}: the untraced card is listed`);
      assert.equal(seen.notes.length, 1, `${width}: only the since-last-visit numbers are sample`);
      assert.match(seen.notes[0], /Datos de muestra/);
      assert.ok(seen.wide <= 0, `${width}: Ahora does not scroll sideways (${seen.wide}px)`);
      if (process.env.DESK_SHOTS) await page.screenshot({ path: `${process.env.DESK_SHOTS}/agentes-ahora-${width}.png`, fullPage: true });
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

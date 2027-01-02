// The text of a card is commented, never edited (#951): the person selects part of it and writes a
// comment, in Markdown, with a short toolbar that also shows it formatted. The comment reaches the agent
// with the answer. The browser part runs the real app in Chromium through the test handler, as
// phone-overflow.test.mjs does, and skips when Playwright is not installed unless DESK_PHONE_REQUIRED=1.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { TOOLS, applyTool } from '../app/src/lib/md-tools.js';
import { renderMarkdownWith } from '../src/markdown-core.js';
import { renderMarkdown } from '../src/markdown.js';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, seedCard, signIn } from './session-helpers.mjs';

let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  chromium = null;
}
const REQUIRED = process.env.DESK_PHONE_REQUIRED === '1';
const read = (name) => readFileSync(new URL(`../app/src/${name}`, import.meta.url), 'utf8');
const LABELS = { copyCode: 'Copiar', copiedCode: 'Copiado', flowStart: 'Inicio', flowEnd: 'Fin', flowLabel: 'Flujo', flowStep: 'paso', flowSteps: 'pasos' };
// A tool pressed with `picked` selected inside `before|picked|after`; the result with its selection shown.
const press = (tool, before, picked = '', after = '') => {
  const r = applyTool(tool, before + picked + after, before.length, before.length + picked.length);
  return { ...r, picked: r.value.slice(r.start, r.end) };
};

test('the bar has the eight tools the maintainer chose, in order', () => {
  assert.deepEqual(TOOLS.map((t) => t.id), ['bold', 'italic', 'heading', 'list', 'tasks', 'table', 'link', 'code']);
  for (const t of TOOLS) assert.ok(t.label, `${t.id} has a name for its button`);
});

test('bold, italic and code go around the selection, and come off when pressed again', () => {
  assert.equal(press('bold', 'Falta ', 'el IVA', '.').value, 'Falta **el IVA**.');
  assert.equal(press('italic', '', 'ya').value, '*ya*');
  assert.equal(press('code', 'usa ', 'total').value, 'usa `total`');
  const again = press('bold', 'Falta **', 'el IVA', '**.');
  assert.deepEqual([again.value, again.picked], ['Falta el IVA.', 'el IVA']);
  const empty = press('bold', 'a ');
  assert.deepEqual([empty.value, empty.picked], ['a **texto**', 'texto'], 'with nothing selected a sample word is left selected to type over');
});

test('bold and italic take off only their own marks and keep the other', () => {
  const on = (tool, before, picked, after) => { const r = press(tool, before, picked, after); return [r.value, r.picked]; };
  // italic on a word that is already bold: both, never bold lost
  assert.deepEqual(on('italic', '**', 'word', '**'), ['***word***', 'word']);
  assert.deepEqual(on('italic', 'a **', 'word', '** b'), ['a ***word*** b', 'word']);
  // and back: italic again leaves the bold word, bold again leaves the italic word
  assert.deepEqual(on('italic', '***', 'word', '***'), ['**word**', 'word']);
  assert.deepEqual(on('bold', '***', 'word', '***'), ['*word*', 'word']);
  // bold on a word that is already italic
  assert.deepEqual(on('bold', '*', 'word', '*'), ['***word***', 'word']);
  // each tool on its own mark
  assert.deepEqual(on('italic', '*', 'word', '*'), ['word', 'word']);
  assert.deepEqual(on('bold', '**', 'word', '**'), ['word', 'word']);
  // the selection holds the marks themselves
  assert.deepEqual(on('bold', '', '**word**', ''), ['word', 'word']);
  assert.deepEqual(on('italic', '', '**word**', ''), ['***word***', 'word']);
  assert.deepEqual(on('italic', '', '*word*', ''), ['word', 'word']);
  assert.deepEqual(on('bold', 'a ', '***word***', ' b'), ['a *word* b', 'word']);
  // part of a bold phrase: the part gets its own marks, the phrase keeps its bold
  assert.deepEqual(on('italic', '**one ', 'two', ' three**'), ['**one *two* three**', 'two']);
  // marks on one side only are not a pair
  assert.deepEqual(on('italic', '**', 'word', ''), ['***word*', 'word']);
  // a selection of asterisks alone is text like any other
  assert.deepEqual(on('bold', 'a ', '**', ' b'), ['a ****** b', '**']);
  // what comes out is drawn as written
  assert.match(renderMarkdownWith(press('italic', '**', 'word', '**').value, LABELS), /<strong><em>word<\/em><\/strong>|<em><strong>word<\/strong><\/em>/);
});

test('heading, list and task list stop at the line the selection ends in', () => {
  for (const [tool, mark] of [['list', '- '], ['tasks', '- [ ] '], ['heading', '## ']]) {
    // «one» picked with its line break: the selection ends at column one of «two», which is not touched
    assert.equal(press(tool, '', 'one\n', 'two').value, `${mark}one\ntwo`, `${tool}: one line with its line break`);
    assert.equal(press(tool, 'zero\n', 'one\ntwo\n', 'three').value, `zero\n${mark}one\n${mark}two\nthree`, `${tool}: two lines with the last line break`);
    assert.equal(press(tool, '', 'one\n', '').value, `${mark}one\n`, `${tool}: the last line of the text with its line break`);
    // one character into the next line does take that line
    assert.equal(press(tool, '', 'one\nt', 'wo').value, `${mark}one\n${mark}two`, `${tool}: a selection that reaches into the next line`);
    // a cursor at column one, with nothing selected, is on that line
    assert.equal(press(tool, 'one\n', '', 'two').value, `one\n${mark}two`, `${tool}: a cursor at the start of a line`);
    // pressed again on the same selection, the mark comes off that line only
    assert.equal(press(tool, '', `${mark}one\n`, `${mark}two`).value, `one\n${mark}two`, `${tool}: taken off one line`);
    const kept = press(tool, '', 'one\n', 'two');
    assert.equal(kept.picked, `${mark}one`, `${tool}: the selection left covers only the changed line`);
  }
  assert.equal(press('tasks', '', '- one\n', '- two').value, '- [ ] one\n- two', 'a swap of prefix stops there too');
});

test('heading, list and task list mark every selected line, swap one for another and come off', () => {
  assert.equal(press('list', 'Cambios:\n', 'uno\ndos').value, 'Cambios:\n- uno\n- dos');
  assert.equal(press('tasks', '', '- uno\n- dos').value, '- [ ] uno\n- [ ] dos', 'a list becomes a task list');
  assert.equal(press('list', '', '- uno\n- dos').value, 'uno\ndos');
  assert.equal(press('heading', 'uno\nd', '', 'os\ntres').value, 'uno\n## dos\ntres', 'the line of the cursor, with nothing selected');
});

test('a table and a block of code get lines of their own', () => {
  const table = press('table', 'Así:');
  assert.equal(table.value, 'Así:\n\n| Columna 1 | Columna 2 |\n| --- | --- |\n| Dato | Dato |');
  assert.equal(table.picked, 'Columna 1');
  assert.equal(press('table', '', '', 'después').value, '| Columna 1 | Columna 2 |\n| --- | --- |\n| Dato | Dato |\n\ndespués');
  assert.equal(press('table', '', '- uno\n- dos').value, '- uno\n- dos\n\n| Columna 1 | Columna 2 |\n| --- | --- |\n| Dato | Dato |', 'a table goes after the selected text, never over it');
  assert.equal(press('code', 'a\n', 'x = 1\ny = 2').value, 'a\n\n```\nx = 1\ny = 2\n```');
});

test('a link keeps the selected text as its name, or the selected address as its target', () => {
  const named = press('link', 'mira ', 'el PR');
  assert.deepEqual([named.value, named.picked], ['mira [el PR](https://)', 'https://']);
  const url = press('link', '', 'https://example.com/a');
  assert.deepEqual([url.value, url.picked], ['[enlace](https://example.com/a)', 'enlace']);
});

test('what each tool writes is drawn by the renderer the answer uses', () => {
  const html = (tool, picked) => renderMarkdownWith(press(tool, '', picked).value, LABELS);
  assert.match(html('bold', 'a'), /<strong>a<\/strong>/);
  assert.match(html('italic', 'a'), /<em>a<\/em>/);
  assert.match(html('heading', 'a'), /<h4>a<\/h4>/);
  assert.match(html('list', 'a\nb'), /<ul><li>a<\/li><li>b<\/li><\/ul>/);
  assert.match(html('tasks', 'a'), /<li class="task"><input type="checkbox" disabled> a<\/li>/);
  assert.match(html('table', ''), /<table><thead><tr><th>Columna 1<\/th><th>Columna 2<\/th><\/tr><\/thead><tbody><tr><td>Dato<\/td><td>Dato<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html('link', 'https://example.com/a'), /<a href="https:\/\/example\.com\/a" rel="noopener noreferrer">enlace<\/a>/);
  assert.match(html('code', 'a'), /<code>a<\/code>/);
  assert.match(html('code', 'a\nb'), /<pre><code>a\nb<\/code><\/pre>/);
});

test('the renderer the app shares with the server is the same one, with the labels of each', async () => {
  const source = '# T\n\n- [x] a\n\n```flow\nuno\ndos\n```\n\n```sh\nls\n```';
  const english = { copyCode: 'Copy', copiedCode: 'Copied', flowStart: 'Start', flowEnd: 'End', flowLabel: 'Flow', flowStep: 'step', flowSteps: 'steps' };
  const { highlight } = await import('../src/highlight.js');
  assert.equal(renderMarkdown(source), renderMarkdownWith(source, english, highlight));
  assert.match(renderMarkdown(source), /class="hljs-/, 'the server highlights code');
  const inApp = renderMarkdownWith(source, LABELS);
  assert.match(inApp, />Inicio<.*>Fin<.*>Copiar</s);
  assert.match(inApp, /<pre><code class="language-sh">ls<\/code><\/pre>/, 'the app shows code plain');
  assert.doesNotMatch(read('../../src/markdown-core.js'), /^import /m, 'the app must not carry the server copy files or the highlighter');
});

test('the comment form carries the toolbar, and the card has no way to edit its text', () => {
  const part = read('SelectComment.svelte');
  assert.match(part, /<MdToolbar bind:this=\{bar\} \{field\} bind:value=\{text\} bind:preview /);
  assert.match(part, /else bar\?\.shortcut\(e\);/, 'Ctrl or Cmd with B, I or K press a tool');
  const bar = read('MdToolbar.svelte');
  assert.doesNotMatch(bar, /disabled=/, 'no button is ever disabled');
  assert.match(bar, /onmousedown=\{\(e\) => e\.preventDefault\(\)\}/, 'a press keeps the selection in the field');
  assert.match(bar, /aria-label=\{t\.label\} title=\{tip\(t\)\}/, 'every icon button has a name and a tooltip');
  const card = read('Card.svelte');
  assert.doesNotMatch(card, /contenteditable|body_md/i, 'the text of a card is read and commented, not edited');
});

test('a comment written with the toolbar reaches the agent with the answer', { skip: chromium || REQUIRED ? false : 'playwright is not installed' }, async (t) => {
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
    for (const [width, height] of [[1440, 900], [390, 844], [320, 640]]) {
      const d = await makeDesk();
      Object.assign(d.env, { DESK_LANG: 'es' });
      const { card, agent } = await seedCard(d, { body_md: 'El total del carrito incluye el envío.' });
      const jar = await signIn(d, 'admin');
      const context = await browser.newContext({ viewport: { width, height } });
      await context.route('**/*', async (route) => {
        const req = route.request();
        if (!req.url().startsWith(ORIGIN)) return route.abort();
        const headers = { ...req.headers(), cookie: `desk_session=${jar.desk_session}` };
        const res = await d.handler.fetch(new Request(req.url(), { method: req.method(), headers, body: req.postDataBuffer() ?? undefined, redirect: 'manual' }), d.env, d.ctx);
        return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      });
      const page = await context.newPage();
      await page.goto(`${ORIGIN}/app#/c/${card.id}`, { waitUntil: 'load' });
      await page.waitForSelector('.sel-host .body');
      // Select «total del carrito» in the card's text, as a drag would.
      await page.evaluate(() => {
        const walker = document.createTreeWalker(document.querySelector('.sel-host .body'), NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode()) && !node.data.includes('total del carrito'));
        const at = node.data.indexOf('total del carrito');
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 'total del carrito'.length);
        const sel = document.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
      await page.click('.sel-offer');
      const field = page.locator('.sel-form textarea');
      await field.waitFor();
      assert.equal(await page.locator('.md-tools button').count(), 9, 'eight tools and the formatted view');
      const row = await page.evaluate(() => {
        const tops = [...document.querySelectorAll('.md-tools button')].map((b) => Math.round(b.getBoundingClientRect().top));
        const form = document.querySelector('.sel-form').getBoundingClientRect();
        return { rows: new Set(tops).size, inside: form.left >= 0 && form.right <= document.documentElement.clientWidth + 0.5, sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth };
      });
      assert.equal(row.inside, true, `${width}px: the form stays inside the screen`);
      assert.equal(row.sideways, false, `${width}px: the page does not scroll sideways`);
      if (width >= 390) assert.equal(row.rows, 1, `${width}px: the toolbar is one row`);

      await page.click('.md-tools [data-tool="bold"]');
      await page.keyboard.type('Falta el IVA'); // typed over the sample word, which the tool left selected
      await field.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
      await page.keyboard.type(' en:');
      await page.keyboard.press('Enter');
      await page.keyboard.type('carrito');
      await page.keyboard.press('Enter');
      await page.keyboard.type('recibo');
      // The last two lines become a task list.
      await field.evaluate((el) => el.setSelectionRange(el.value.indexOf('carrito'), el.value.length));
      await page.click('.md-tools [data-tool="tasks"]');
      const written = '**Falta el IVA** en:\n- [ ] carrito\n- [ ] recibo';
      assert.equal(await field.inputValue(), written);
      assert.equal(await field.evaluate((el) => document.activeElement === el), true, 'a press leaves the cursor in the field');

      await page.click('.md-eye');
      assert.equal(await field.isVisible(), false, 'the formatted view takes the place of the field');
      const shown = await page.locator('.md-preview').innerHTML();
      assert.match(shown, /<strong>Falta el IVA<\/strong> en:/);
      assert.equal(await page.locator('.md-preview li.task').count(), 2);
      await page.click('.md-eye');
      assert.equal(await field.isVisible(), true);

      await page.click('.sel-form button[type="submit"]');
      await page.waitForSelector('.sel-form', { state: 'detached' });
      const note = `> «total del carrito»\n${written}`;
      assert.equal(await page.locator('.compose-text').inputValue(), note, 'the comment joins the note, quoting the text');
      assert.equal(await page.locator('.sel-host .body').innerText(), 'El total del carrito incluye el envío.', 'the text of the card did not change');

      await page.click('label.opt:has(input[value="fail"])');
      await page.click('button:has-text("Enviar decisión")');
      await page.waitForFunction(() => !document.querySelector('button.btn-primary.btn-lg')?.textContent.includes('Enviar decisión') || document.querySelector('button.btn-primary.btn-lg')?.disabled === false, null, { timeout: 5000 }).catch(() => {});
      // Where the agent reads it: the answer of its own card, with its token.
      let answers = [];
      for (let i = 0; i < 50 && !answers.length; i += 1) {
        ({ answers } = (await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body);
        if (!answers.length) await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(answers.length, 1, `${width}px: the answer was sent`);
      assert.equal(answers[0].choice, 'fail');
      assert.equal(answers[0].note, note, 'the agent reads the quoted text and the comment as Markdown');
      const after = (await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body;
      assert.equal(after.body_md, 'El total del carrito incluye el envío.', 'and its card text is as it wrote it');
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

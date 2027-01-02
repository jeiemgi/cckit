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

test('the bar has the seven tools the maintainer chose, in order, and no tool for code', () => {
  assert.deepEqual(TOOLS.map((t) => t.id), ['bold', 'italic', 'heading', 'list', 'tasks', 'table', 'link']);
  assert.deepEqual(applyTool('code', 'uno', 0, 3), { value: 'uno', start: 0, end: 3 }, 'a name that is not a tool changes nothing');
  for (const t of TOOLS) assert.ok(t.label, `${t.id} has a name for its button`);
});

// --- The table of selection cases ----------------------------------------------------------------------
// One row per selection, one column per tool. In a row, ‹ › mark the selection and a lone ‸ is a cursor,
// in the text before the press and in the text after it. A row whose text comes back as it went in is a
// selection the tool leaves alone. The groups are the ones a person can make: nothing selected, a whole
// word, part of a word or of a marked run, several lines, the start and the end of the text, and a
// selection of only a line break.
const plain = (text) => text.replace(/[‹›‸]/g, '');
const act = (tool, text) => {
  const start = text.includes('‸') ? text.indexOf('‸') : text.indexOf('‹');
  const end = text.includes('‸') ? start : text.indexOf('›') - 1;
  const r = applyTool(tool, plain(text), start, end);
  return r.start === r.end ? `${r.value.slice(0, r.start)}‸${r.value.slice(r.start)}` : `${r.value.slice(0, r.start)}‹${r.value.slice(r.start, r.end)}›${r.value.slice(r.end)}`;
};

// Every inline tool on the same selections. Columns: the text, then bold, italic, link.
const INLINE = [
  // empty: no text, between words, at the start and the end of the text
  ['‸', '**‹texto›**', '*‹texto›*', '[enlace](‹https://›)'],
  ['uno ‸ dos', 'uno **‹texto›** dos', 'uno *‹texto›* dos', 'uno [enlace](‹https://›) dos'],
  ['‸ uno', '**‹texto›** uno', '*‹texto›* uno', '[enlace](‹https://›) uno'],
  ['uno ‸', 'uno **‹texto›**', 'uno *‹texto›*', 'uno [enlace](‹https://›)'],
  // a cursor that touches a word
  ['un‸o dos', '**‹uno›** dos', '*‹uno›* dos', '[uno](‹https://›) dos'],
  ['‸uno dos', '**‹uno›** dos', '*‹uno›* dos', '[uno](‹https://›) dos'],
  ['uno dos‸', 'uno **‹dos›**', 'uno *‹dos›*', 'uno [dos](‹https://›)'],
  // a whole word: alone, in the middle, at the start and the end of the text
  ['‹uno›', '**‹uno›**', '*‹uno›*', '[uno](‹https://›)'],
  ['uno ‹dos› tres', 'uno **‹dos›** tres', 'uno *‹dos›* tres', 'uno [dos](‹https://›) tres'],
  ['‹uno› dos', '**‹uno›** dos', '*‹uno›* dos', '[uno](‹https://›) dos'],
  ['uno ‹dos›', 'uno **‹dos›**', 'uno *‹dos›*', 'uno [dos](‹https://›)'],
  // part of a word
  ['u‹n›o dos', '**‹uno›** dos', '*‹uno›* dos', 'u[n](‹https://›)o dos'],
  ['cami‹ón›', '**‹camión›**', '*‹camión›*', 'cami[ón](‹https://›)'],
  // several words, and spaces picked with them
  ['‹uno dos›', '**‹uno dos›**', '*‹uno dos›*', '[uno dos](‹https://›)'],
  [' ‹ uno › ', '  **‹uno›**  ', '  *‹uno›*  ', '  [uno](‹https://›)  '],
  ['año ‹camión›', 'año **‹camión›**', 'año *‹camión›*', 'año [camión](‹https://›)'],
  // across lines: two lines, a blank line between, a line with its line break
  ['‹uno\ndos›', '**‹uno**\n**dos›**', '*‹uno*\n*dos›*', '[uno dos](‹https://›)'],
  ['a ‹uno\n\ndos› b', 'a **‹uno**\n\n**dos›** b', 'a *‹uno*\n\n*dos›* b', 'a [uno dos](‹https://›) b'],
  ['‹uno\n›dos', '**‹uno›**\ndos', '*‹uno›*\ndos', '[uno](‹https://›)\ndos'],
  ['u‹no\ndo›s', '**‹uno**\n**dos›**', '*‹uno*\n*dos›*', 'u[no do](‹https://›)s'],
  // only a line break or spaces: at the start, in the middle, at the end, two of them, a space
  ['‹\n›dos', '‹\n›dos', '‹\n›dos', '‹\n›dos'],
  ['uno‹\n›dos', 'uno‹\n›dos', 'uno‹\n›dos', 'uno‹\n›dos'],
  ['uno‹\n›', 'uno‹\n›', 'uno‹\n›', 'uno‹\n›'],
  ['‹\n\n›', '‹\n\n›', '‹\n\n›', '‹\n\n›'],
  ['‹ ›', '‹ ›', '‹ ›', '‹ ›'],
  ['uno‹ ›dos', 'uno‹ ›dos', 'uno‹ ›dos', 'uno‹ ›dos'],
  // a link: its name, the whole link, part of its address, one end of it, a cursor in its address
  ['[‹uno›](https://e.com)', '[**‹uno›**](https://e.com)', '[*‹uno›*](https://e.com)', '‹uno›'],
  ['ver ‹[uno](https://e.com)›', 'ver **‹[uno](https://e.com)›**', 'ver *‹[uno](https://e.com)›*', 'ver ‹uno›'],
  ['[uno](https://‹e›.com)', '[uno](https://‹e›.com)', '[uno](https://‹e›.com)', '‹uno›'],
  ['[u‹no](https://e›.com)', '[u‹no](https://e›.com)', '[u‹no](https://e›.com)', '‹uno›'],
  ['‹ver [uno›](https://e.com)', '‹ver [uno›](https://e.com)', '‹ver [uno›](https://e.com)', '‹ver [uno›](https://e.com)'],
  ['[uno](https://e.‸com) dos', '[uno](https://e.‸com) dos', '[uno](https://e.‸com) dos', '‹uno› dos'],
  // a cursor against an asterisk or a backtick: nothing to write that would be drawn
  ['**‸**', '**‸**', '**‸**', '**[enlace](‹https://›)**'],
  ['uno *‸', 'uno *‸', 'uno *‸', 'uno *[enlace](‹https://›)'],
  ['`‸`', '`‸`', '`‸`', '`‸`'],
  ['**‸uno', '**‸uno', '**‸uno', '**[uno](‹https://›)'],
  // in and around a code span: a cursor in it, a word in it, the whole span, one end of it
  ['`uno ‸ dos`', '`uno ‸ dos`', '`uno ‸ dos`', '`uno ‸ dos`'],
  ['`uno ‹dos› tres`', '`uno ‹dos› tres`', '`uno ‹dos› tres`', '`uno ‹dos› tres`'],
  ['ver ‹`uno`› ya', 'ver **‹`uno`›** ya', 'ver *‹`uno`›* ya', 'ver [`uno`](‹https://›) ya'],
  ['‹ver `uno› dos`', '‹ver `uno› dos`', '‹ver `uno› dos`', '‹ver `uno› dos`'],
  // a link whose address holds parentheses: its name, inside the parentheses, a cursor there, the whole link, one end of it
  ['[‹uno›](https://e.com/a(b)c)', '[**‹uno›**](https://e.com/a(b)c)', '[*‹uno›*](https://e.com/a(b)c)', '‹uno›'],
  ['[uno](https://e.com/a(‹b›)c)', '[uno](https://e.com/a(‹b›)c)', '[uno](https://e.com/a(‹b›)c)', '‹uno›'],
  ['[uno](https://e.com/a(b‸)c)', '[uno](https://e.com/a(b‸)c)', '[uno](https://e.com/a(b‸)c)', '‹uno›'],
  ['‹[uno](https://e.com/a(b)c)›', '**‹[uno](https://e.com/a(b)c)›**', '*‹[uno](https://e.com/a(b)c)›*', '‹uno›'],
  ['‹ver [uno›](https://e.com/a(b)c)', '‹ver [uno›](https://e.com/a(b)c)', '‹ver [uno›](https://e.com/a(b)c)', '‹ver [uno›](https://e.com/a(b)c)'],
];

// Bold where the text already has marks.
const BOLD = [
  // on its own mark: the word, the word with its marks, several lines
  ['**‹uno›**', '‹uno›'],
  ['‹**uno**›', '‹uno›'],
  ['**un‸o**', '‹uno›'],
  ['‹**uno**\n**dos**›', '‹uno\ndos›'],
  ['‹**uno**\ndos›', '**‹uno**\n**dos›**'],
  // part of a bold run: the middle, the start, the end
  ['**uno ‹dos› tres**', '**uno** ‹dos› **tres**'],
  ['**‹uno› dos**', '‹uno› **dos**'],
  ['**uno ‹dos›**', '**uno** ‹dos›'],
  // on or in italic, which stays
  ['*‹uno›*', '***‹uno›***'],
  ['***‹uno›***', '*‹uno›*'],
  ['*uno ‹dos› tres*', '*uno **‹dos›** tres*'],
  ['*‹uno› dos*', '***‹uno›** dos*'],
  ['*uno ‹dos›*', '*uno **‹dos›***'],
  ['***uno* ‹dos›**', '***uno*** ‹dos›'],
  ['***‹uno›* dos**', '*‹uno›* **dos**'],
  ['**uno *‹dos›* tres**', '**uno** *‹dos›* **tres**'],
  // next to a bold span: they join, or stay apart across a space
  ['**uno**‹dos›', '**uno‹dos›**'],
  ['‹uno›**dos**', '**‹uno›dos**'],
  ['**uno** ‹dos›', '**uno** **‹dos›**'],
  // a selection that holds marks
  ['‹*uno* y *dos*›', '**‹*uno* y *dos*›**'],
  ['‹**uno** y **dos**›', '**‹uno y dos›**'],
  ['‹uno **dos** tres›', '**‹uno dos tres›**'],
  // a selection that cuts through a mark, or a mark with no pair: nothing changes
  ['**uno ‹dos** tres›', '**uno ‹dos** tres›'],
  ['**‹uno›', '**‹uno›'],
  ['‹uno›**', '‹uno›**'],
  ['‹**›', '‹**›'],
  ['** ‹uno› dos**', '** ‹uno› dos**'],
  // asterisks that are not marks: a list, a product, code
  ['- ‹uno›', '- **‹uno›**'],
  ['* ‹uno›', '* **‹uno›**'],
  ['2 * ‹3› * 4', '2 * **‹3›** * 4'],
  ['`**`‹uno›`**`', '`**`**‹uno›**`**`'],
];

// Italic where the text already has marks.
const ITALIC = [
  // on its own mark: the word, the word with its marks, several lines
  ['*‹uno›*', '‹uno›'],
  ['‹*uno*›', '‹uno›'],
  ['*un‸o*', '‹uno›'],
  ['‹*uno*\n*dos*›', '‹uno\ndos›'],
  ['‹*uno*\ndos›', '*‹uno*\n*dos›*'],
  // part of an italic run: the middle, the start, the end
  ['*uno ‹dos› tres*', '*uno* ‹dos› *tres*'],
  ['*‹uno› dos*', '‹uno› *dos*'],
  ['*uno ‹dos›*', '*uno* ‹dos›'],
  // on or in bold, which stays
  ['**‹uno›**', '***‹uno›***'],
  ['‹**uno**›', '***‹uno›***'],
  ['***‹uno›***', '**‹uno›**'],
  ['**uno ‹dos› tres**', '**uno *‹dos›* tres**'],
  ['**‹uno› dos**', '***‹uno›* dos**'],
  ['**uno ‹dos›**', '**uno *‹dos›***'],
  ['***uno ‹dos› tres***', '***uno* ‹dos› *tres***'],
  ['*uno **‹dos›** tres*', '*uno* **‹dos›** *tres*'],
  ['**uno *‹dos›***', '**uno ‹dos›**'],
  ['**uno** *‹dos›*', '**uno** ‹dos›'],
  // next to an italic span: they join, or stay apart across a space
  ['*uno*‹dos›', '*uno‹dos›*'],
  ['‹uno›*dos*', '*‹uno›dos*'],
  ['*uno* ‹dos›', '*uno* *‹dos›*'],
  // a selection that holds marks
  ['‹uno **dos** tres›', '*‹uno **dos** tres›*'],
  ['‹*uno* y *dos*›', '*‹uno y dos›*'],
  ['‹*uno* y **dos**›', '*‹uno y **dos**›*'],
  // a selection that cuts through a mark, or a mark with no pair: nothing changes
  ['*uno ‹dos* tres›', '*uno ‹dos* tres›'],
  ['*‹uno›', '*‹uno›'],
  ['‹uno›*', '‹uno›*'],
  ['‹*›', '‹*›'],
  // asterisks that are not marks
  ['- ‹uno›', '- *‹uno›*'],
  ['* ‹uno›', '* *‹uno›*'],
  ['2 * ‹3› * 4', '2 * *‹3›* * 4'],
];

const LINK = [
  // on a link: its name, the whole link, a cursor in its address
  ['[‹uno›](https://e.com)', '‹uno›'],
  ['‹[uno](https://e.com)›', '‹uno›'],
  ['[uno](https://‸e.com)', '‹uno›'],
  // an address, a name with brackets, a word beside another link
  ['‹https://e.com/a›', '[‹enlace›](https://e.com/a)'],
  ['‹uno [dos]›', '‹uno [dos]›'],
  ['ver ‹uno› y [dos](https://e.com)', 'ver [uno](‹https://›) y [dos](https://e.com)'],
];

// The three line tools on the same selections. Columns: the text, then list, task list, heading.
const LINES = [
  // empty: no text, an empty line at the end, an empty line at the start
  ['‸', '‹- ›', '‹- [ ] ›', '‹## ›'],
  ['uno\n‸', 'uno\n‹- ›', 'uno\n‹- [ ] ›', 'uno\n‹## ›'],
  ['‸\ndos', '‹- ›\ndos', '‹- [ ] ›\ndos', '‹## ›\ndos'],
  // a cursor in a line: at its start, inside, at its end
  ['‸uno', '‹- uno›', '‹- [ ] uno›', '‹## uno›'],
  ['u‸no', '‹- uno›', '‹- [ ] uno›', '‹## uno›'],
  ['uno‸', '‹- uno›', '‹- [ ] uno›', '‹## uno›'],
  ['uno\nd‸os\ntres', 'uno\n‹- dos›\ntres', 'uno\n‹- [ ] dos›\ntres', 'uno\n‹## dos›\ntres'],
  // a whole line, and part of one
  ['‹uno›', '‹- uno›', '‹- [ ] uno›', '‹## uno›'],
  ['u‹n›o', '‹- uno›', '‹- [ ] uno›', '‹## uno›'],
  ['cero\n‹uno›\ndos', 'cero\n‹- uno›\ndos', 'cero\n‹- [ ] uno›\ndos', 'cero\n‹## uno›\ndos'],
  // across lines: whole, from the middle of one to the middle of another, a blank line between
  ['‹uno\ndos›', '‹- uno\n- dos›', '‹- [ ] uno\n- [ ] dos›', '‹## uno\n## dos›'],
  ['u‹no\ndo›s', '‹- uno\n- dos›', '‹- [ ] uno\n- [ ] dos›', '‹## uno\n## dos›'],
  ['‹uno\n\ndos›', '‹- uno\n\n- dos›', '‹- [ ] uno\n\n- [ ] dos›', '‹## uno\n\n## dos›'],
  // a selection that ends at the start of the next line
  ['‹uno\n›dos', '‹- uno›\ndos', '‹- [ ] uno›\ndos', '‹## uno›\ndos'],
  ['cero\n‹uno\ndos\n›tres', 'cero\n‹- uno\n- dos›\ntres', 'cero\n‹- [ ] uno\n- [ ] dos›\ntres', 'cero\n‹## uno\n## dos›\ntres'],
  ['‹uno\n›', '‹- uno›\n', '‹- [ ] uno›\n', '‹## uno›\n'],
  // only line breaks: at the start, in the middle, an empty line, at the end, two of them
  ['‹\n›dos', '‹\n›dos', '‹\n›dos', '‹\n›dos'],
  ['uno‹\n›dos', 'uno‹\n›dos', 'uno‹\n›dos', 'uno‹\n›dos'],
  ['uno\n‹\n›dos', 'uno\n‹\n›dos', 'uno\n‹\n›dos', 'uno\n‹\n›dos'],
  ['uno‹\n›', 'uno‹\n›', 'uno‹\n›', 'uno‹\n›'],
  ['‹\n\n›', '‹\n\n›', '‹\n\n›', '‹\n\n›'],
  // lines that have a prefix
  ['‹- uno\n- dos›', '‹uno\ndos›', '‹- [ ] uno\n- [ ] dos›', '‹## uno\n## dos›'],
  ['‹- [ ] uno›', '‹- uno›', '‹uno›', '‹## uno›'],
  ['‹- [x] uno›', '‹- uno›', '‹uno›', '‹## uno›'],
  ['‹## uno›', '‹- uno›', '‹- [ ] uno›', '‹uno›'],
  ['‹# uno›', '‹- uno›', '‹- [ ] uno›', '‹uno›'],
  ['‹1. uno\n2. dos›', '‹- uno\n- dos›', '‹- [ ] uno\n- [ ] dos›', '‹## uno\n## dos›'],
  ['‹- uno\ndos›', '‹- uno\n- dos›', '‹- [ ] uno\n- [ ] dos›', '‹## uno\n## dos›'],
  ['‹- uno\n›- dos', '‹uno›\n- dos', '‹- [ ] uno›\n- dos', '‹## uno›\n- dos'],
];

const TABLES = [
  // empty, and a cursor at the start, inside and at the end of a line
  ['‸', '| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |'],
  ['‸uno', 'uno\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |'],
  ['u‸no dos', 'uno dos\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |'],
  ['uno‸', 'uno\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |'],
  // a selection: part of a word, whole lines, a line with its line break
  ['u‹n›o dos', 'uno dos\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |'],
  ['‹uno\ndos›\ntres', 'uno\ndos\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |\n\ntres'],
  ['‹uno\n›dos', 'uno\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |\n\ndos'],
  // only a line break, and after a blank line
  ['‹\n›dos', '\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |\n\ndos'],
  ['uno‹\n›', 'uno\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |'],
  ['uno\n\n‸', 'uno\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |'],
];

// Every tool on and around a fenced block. Columns: the text, then the tools in the bar's order.
const FENCED = [
  // inside a fenced block: a cursor, part of a line, one line, two lines
  ['```\nuno\nd‸os\n```', '```\nuno\nd‸os\n```', '```\nuno\nd‸os\n```', '```\nuno\nd‸os\n```', '```\nuno\nd‸os\n```', '```\nuno\nd‸os\n```', '```\nuno\nd‸os\n```', '```\nuno\nd‸os\n```'],
  ['```\nuno ‹dos›\n```', '```\nuno ‹dos›\n```', '```\nuno ‹dos›\n```', '```\nuno ‹dos›\n```', '```\nuno ‹dos›\n```', '```\nuno ‹dos›\n```', '```\nuno ‹dos›\n```', '```\nuno ‹dos›\n```'],
  ['```\n‹uno›\ndos\n```', '```\n‹uno›\ndos\n```', '```\n‹uno›\ndos\n```', '```\n‹uno›\ndos\n```', '```\n‹uno›\ndos\n```', '```\n‹uno›\ndos\n```', '```\n‹uno›\ndos\n```', '```\n‹uno›\ndos\n```'],
  ['a\n```\n‹uno\ndos›\ntres\n```\nb', 'a\n```\n‹uno\ndos›\ntres\n```\nb', 'a\n```\n‹uno\ndos›\ntres\n```\nb', 'a\n```\n‹uno\ndos›\ntres\n```\nb', 'a\n```\n‹uno\ndos›\ntres\n```\nb', 'a\n```\n‹uno\ndos›\ntres\n```\nb', 'a\n```\n‹uno\ndos›\ntres\n```\nb', 'a\n```\n‹uno\ndos›\ntres\n```\nb'],
  // the block with its fences, a fence alone, text with a block after it, a block never closed
  ['‹```\nuno\n```›', '‹```\nuno\n```›', '‹```\nuno\n```›', '‹```\nuno\n```›', '‹```\nuno\n```›', '‹```\nuno\n```›', '```\nuno\n```\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |', '‹```\nuno\n```›'],
  ['‹```›\nuno\n```', '‹```›\nuno\n```', '‹```›\nuno\n```', '‹```›\nuno\n```', '‹```›\nuno\n```', '‹```›\nuno\n```', '‹```›\nuno\n```', '‹```›\nuno\n```'],
  ['‹a\n```\nuno›\n```', '‹a\n```\nuno›\n```', '‹a\n```\nuno›\n```', '‹a\n```\nuno›\n```', '‹a\n```\nuno›\n```', '‹a\n```\nuno›\n```', '‹a\n```\nuno›\n```', '‹a\n```\nuno›\n```'],
  ['```\n‹uno›', '```\n‹uno›', '```\n‹uno›', '```\n‹uno›', '```\n‹uno›', '```\n‹uno›', '```\n‹uno›', '```\n‹uno›'],
  // a flow, and a block inside a list item
  ['```flow\n‹uno›\ndos\n```', '```flow\n‹uno›\ndos\n```', '```flow\n‹uno›\ndos\n```', '```flow\n‹uno›\ndos\n```', '```flow\n‹uno›\ndos\n```', '```flow\n‹uno›\ndos\n```', '```flow\n‹uno›\ndos\n```', '```flow\n‹uno›\ndos\n```'],
  ['- a\n  ```\n  ‹uno›\n  ```', '- a\n  ```\n  ‹uno›\n  ```', '- a\n  ```\n  ‹uno›\n  ```', '- a\n  ```\n  ‹uno›\n  ```', '- a\n  ```\n  ‹uno›\n  ```', '- a\n  ```\n  ‹uno›\n  ```', '- a\n  ```\n  ‹uno›\n  ```', '- a\n  ```\n  ‹uno›\n  ```'],
  // beside a block, which stays as it was
  ['‹a›\n```\nuno\n```', '**‹a›**\n```\nuno\n```', '*‹a›*\n```\nuno\n```', '‹## a›\n```\nuno\n```', '‹- a›\n```\nuno\n```', '‹- [ ] a›\n```\nuno\n```', 'a\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |\n\n```\nuno\n```', '[a](‹https://›)\n```\nuno\n```'],
  ['```\nuno\n```\n‹b›', '```\nuno\n```\n**‹b›**', '```\nuno\n```\n*‹b›*', '```\nuno\n```\n‹## b›', '```\nuno\n```\n‹- b›', '```\nuno\n```\n‹- [ ] b›', '```\nuno\n```\nb\n\n| ‹Columna 1› | Columna 2 |\n| --- | --- |\n| Dato | Dato |', '```\nuno\n```\n[b](‹https://›)'],
];

const TABLE_OF = [
  ['bold, italic and link on every kind of selection', INLINE, ['bold', 'italic', 'link']],
  ['bold on text that already has marks', BOLD, ['bold']],
  ['italic on text that already has marks', ITALIC, ['italic']],
  ['link on text that already has a link', LINK, ['link']],
  ['list, task list and heading on every kind of selection', LINES, ['list', 'tasks', 'heading']],
  ['table on every kind of selection', TABLES, ['table']],
  ['every tool on and around a fenced block', FENCED, ['bold', 'italic', 'heading', 'list', 'tasks', 'table', 'link']],
];
for (const [name, rows, tools] of TABLE_OF) {
  test(`selection table: ${name}`, () => {
    for (const [text, ...expected] of rows) {
      assert.equal(expected.length, tools.length, `a result per tool for ${JSON.stringify(text)}`);
      tools.forEach((tool, i) => assert.equal(act(tool, text), expected[i], `${tool} on ${JSON.stringify(text)}`));
    }
  });
}

test('the table covers every tool', () => {
  assert.deepEqual([...new Set(TABLE_OF.flatMap(([, , tools]) => tools))].sort(), TOOLS.map((t) => t.id).sort());
});

test('no row of bold or italic leaves an asterisk the renderer does not draw', () => {
  // Asterisks left as text in the drawn result, in code too. A press may not add one.
  const stray = (text) => (renderMarkdownWith(plain(text), LABELS).match(/\*/g) || []).length;
  for (const [rows, tools] of [[INLINE, ['bold', 'italic']], [BOLD, ['bold']], [ITALIC, ['italic']]]) {
    for (const [text] of rows) for (const tool of tools) assert.ok(stray(act(tool, text)) <= stray(text), `${tool} on ${JSON.stringify(text)} gives ${JSON.stringify(act(tool, text))}`);
  }
});

test('a tool never changes the words: only marks, prefixes and the text it adds', () => {
  // With every mark, prefix, sample and link address taken out, the text is the one it was. (A link
  // taken off loses its address, which is the point of taking it off.)
  const words = (text) => plain(text).replace(/\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*\)/g, ']').replace(/texto|enlace|https:\/\/[^\s()]*|Columna \d|Dato|---/g, '').replace(/[*`[\]()#|\-\s\d.xX]/g, '');
  for (const [, rows, tools] of TABLE_OF) {
    for (const [text] of rows) for (const tool of tools) assert.equal(words(act(tool, text)), words(text), `${tool} on ${JSON.stringify(text)}`);
  }
});

test('pressed twice on the same selection, a tool gives back the text', () => {
  for (const text of ['‹uno›', 'uno ‹dos› tres', '‹uno dos›', 'u‸no']) {
    for (const tool of ['bold', 'italic']) assert.equal(plain(act(tool, act(tool, text))), plain(text), `${tool} twice on ${JSON.stringify(text)}`);
  }
  // On part of a marked run the source may come back as two spans side by side (**uno** **dos**), which
  // is drawn as the run was: every word has the marks it had.
  const drawn = (text) => {
    const open = [];
    const words = [];
    for (const [, close, tag, word] of renderMarkdownWith(plain(text), LABELS).matchAll(/<(\/?)(\w+)>|([^<\s]+)/g)) {
      if (word) words.push(`${word}:${open.filter((t) => t !== 'p').sort().join('+')}`);
      else if (close) open.splice(open.lastIndexOf(tag), 1);
      else open.push(tag);
    }
    return words.join(' ');
  };
  for (const text of ['**uno ‹dos›**', '**‹uno› dos**', '**uno ‹dos› tres**', '*‹uno› dos*', '*uno ‹dos› tres*', '***uno ‹dos› tres***', '**uno *‹dos›* tres**']) {
    for (const tool of ['bold', 'italic']) assert.equal(drawn(act(tool, act(tool, text))), drawn(text), `${tool} twice on ${JSON.stringify(text)} gives ${JSON.stringify(act(tool, act(tool, text)))}`);
  }
  for (const text of ['‹uno\ndos›', 'cero\n‹uno\n›dos', 'u‸no']) {
    for (const tool of ['list', 'tasks', 'heading']) assert.equal(plain(act(tool, act(tool, text))), plain(text), `${tool} twice on ${JSON.stringify(text)}`);
  }
  assert.equal(act('link', act('link', 'uno ‹dos› tres')), 'uno ‹dos› tres');
});

test('on any text and any selection a tool keeps the words, the lines and the marks drawn', () => {
  // Texts built at random from words, spaces, line breaks and marks, whole or broken, with a selection
  // anywhere in them. The sequence is fixed, so a failure names a case that can be run again.
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const ATOMS = ['uno', 'dos', ' ', ' ', '\n', '\n', '**', '*', '***', '`', '```', '- ', 'á', '[x](https://e.com)', '[y](https://e.com/a(b)c)', '## '];
  const html = (text) => renderMarkdownWith(text, LABELS);
  const stray = (text) => (html(text).match(/\*/g) || []).length;
  const links = (text) => (html(text).match(/<a /g) || []).length;
  const fenced = (text) => (html(text).match(/<pre><code[^>]*>[^]*?<\/code><\/pre>|<figure class="flowblock">[^]*?<\/figure>/g) || []).join('\n');
  const words = (text) => text.replace(/\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*\)/g, ']').replace(/texto|enlace|https:\/\/[^\s()]*|Columna \d|Dato|---/g, '').replace(/[*`[\]()#|\-\s\d.xX]/g, '');
  const nests = (text) => {
    const open = [];
    for (const [, close, tag] of html(text).matchAll(/<(\/?)(strong|em)>/g)) { if (!close) open.push(tag); else if (open.pop() !== tag) return false; }
    return !open.length;
  };
  for (let i = 0; i < 4000; i += 1) {
    let text = '';
    for (let k = rnd(7) + 1; k > 0; k -= 1) text += ATOMS[rnd(ATOMS.length)];
    const a = rnd(text.length + 1);
    const b = a + rnd(text.length - a + 1);
    for (const { id } of TOOLS) {
      const at = `${id} on ${JSON.stringify([text.slice(0, a), text.slice(a, b), text.slice(b)])}`;
      const r = applyTool(id, text, a, b);
      assert.ok(r.start >= 0 && r.start <= r.end && r.end <= r.value.length, `${at}: the selection is inside the text`);
      assert.equal(words(r.value), words(text), `${at}: the words`);
      if (id === 'bold' || id === 'italic') assert.ok(stray(r.value) <= stray(text), `${at}: no new asterisk left undrawn, got ${JSON.stringify(r.value)}`);
      assert.ok(links(r.value) >= links(text) - (id === 'link' ? 1 : 0), `${at}: the links stay links, got ${JSON.stringify(r.value)}`);
      assert.equal(fenced(r.value), fenced(text), `${at}: the fenced blocks stay as they were, got ${JSON.stringify(r.value)}`);
      if (nests(text)) assert.ok(nests(r.value), `${at}: the tags nest, got ${JSON.stringify(r.value)}`);
      if (['list', 'tasks', 'heading'].includes(id)) assert.equal(r.value.split('\n').length, text.split('\n').length, `${at}: as many lines as before`);
    }
  }
});

test('italic on a word inside a bold run is drawn as italic inside bold', () => {
  const after = act('italic', '**one ‹two› three**');
  assert.equal(after, '**one *‹two›* three**');
  assert.equal(renderMarkdownWith(plain(after), LABELS), '<p><strong>one <em>two</em> three</strong></p>');
  assert.equal(renderMarkdown(plain(act('italic', '**‹word›**'))), '<p><strong><em>word</em></strong></p>');
  assert.equal(renderMarkdown(plain(act('bold', '*one ‹two› three*'))), '<p><em>one <strong>two</strong> three</em></p>');
  assert.equal(renderMarkdown(plain(act('italic', '**‹one› two**'))), '<p><strong><em>one</em> two</strong></p>');
  assert.equal(renderMarkdown(plain(act('italic', '**one ‹two›**'))), '<p><strong>one <em>two</em></strong></p>');
});

test('a line tool on a selection that is only the first line break adds no line', () => {
  for (const tool of ['list', 'tasks', 'heading']) {
    const r = applyTool(tool, '\ntwo', 0, 1);
    assert.deepEqual(r, { value: '\ntwo', start: 0, end: 1 }, tool);
    assert.equal(applyTool(tool, 'one\ntwo', 0, 4).value.split('\n').length, 2, `${tool}: as many lines as before`);
  }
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
  assert.deepEqual([...read('lib/md-tools.js').matchAll(/^import .* from '(.*)';$/gm)].map((m) => m[1]), ['../../../src/markdown-core.js'], 'the tools check their result with that renderer and import nothing else');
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
      assert.equal(await page.locator('.md-tools button').count(), 8, 'seven tools and the formatted view');
      assert.equal(await page.locator('.md-tools [data-tool="code"]').count(), 0, 'no button for code');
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

// The short toolbar of a Markdown field: what each tool does to the text. `applyTool` takes the field's
// value and its selection and returns the new value with the selection to set, so a tool never touches
// the page and is tested as plain text (test/md-toolbar.test.mjs holds the table of selection cases).
//
// Rules every tool follows:
// - Spaces and line breaks at the edges of a selection are not part of it. A selection of only those
//   changes nothing (the table, which goes after it, is the exception).
// - A cursor that touches a word takes the word, for bold, italic, code and link.
// - A tool writes only Markdown the desk's renderer (src/markdown-core.js) draws. Where a selection
//   gives it no way to (it cuts through a mark, it is part of a code span), the tool changes nothing.
//   A new link is drawn once its address is typed over the «https://» left selected.
// - Pressed again on its own mark, a tool takes the mark off, and only its own.

import { renderMarkdownWith } from '../../../src/markdown-core.js';

/** The tools, in the order the bar shows them. `key` is the letter of its Ctrl/Cmd shortcut. */
export const TOOLS = [
  { id: 'bold', label: 'Negrita', key: 'b' },
  { id: 'italic', label: 'Cursiva', key: 'i' },
  { id: 'heading', label: 'Título' },
  { id: 'list', label: 'Lista' },
  { id: 'tasks', label: 'Lista de tareas' },
  { id: 'table', label: 'Tabla' },
  { id: 'link', label: 'Enlace', key: 'k' },
  { id: 'code', label: 'Código' },
];

const TABLE = '| Columna 1 | Columna 2 |\n| --- | --- |\n| Dato | Dato |';

const lineStart = (value, at) => (at <= 0 ? 0 : value.lastIndexOf('\n', at - 1) + 1);
const lineEnd = (value, at) => { const stop = value.indexOf('\n', at); return stop === -1 ? value.length : stop; };
const isSpace = (c) => c !== undefined && /\s/.test(c);
const isWord = (c) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);
const same = (value, start, end) => ({ value, start, end });
// The word a cursor touches, or the cursor itself when it touches none.
function wordAt(value, at) {
  let a = at;
  let b = at;
  while (isWord(value[a - 1])) a -= 1;
  while (isWord(value[b])) b += 1;
  return [a, b];
}

// The selection without the spaces and line breaks at its edges; only those, a cursor at its start.
function tidy(value, start, end) {
  let a = start;
  let b = end;
  while (a < b && isSpace(value[a])) a += 1;
  while (b > a && isSpace(value[b - 1])) b -= 1;
  return a === b ? [start, start] : [a, b];
}

// The parts of a selection that sit on one line each, tidied; blank lines give none.
function perLine(value, a, b) {
  const parts = [];
  for (let at = a; at <= b; at = lineEnd(value, at) + 1) {
    const [s, e] = tidy(value, at, Math.min(lineEnd(value, at), b));
    if (e > s) parts.push([s, e]);
  }
  return parts;
}

// Applies `edits` ({at, del, ins}, none overlapping) and moves the selection with them. Text put in at
// the start of the selection lands before it, at its end after it, so a mark never joins the selection.
function change(value, edits, start, end) {
  const sorted = [...edits].sort((x, y) => x.at - y.at);
  let out = '';
  let from = 0;
  let s = start;
  let e = end;
  for (const { at, del = 0, ins = '' } of sorted) {
    out += value.slice(from, at) + ins;
    from = at + del;
    // Text taken off at the start of the selection was inside it: the start stays where it is.
    if (at <= start) s += ins.length;
    if (at < start) s -= del;
    if (at < end) e += ins.length - del;
  }
  return { value: out + value.slice(from), start: s, end: e };
}

// Whether [a, b] cuts through a link: it may sit in the link's name or hold whole links, and may not
// touch an address or take one end of a link, which a mark there would break.
const LINK = /\[([^[\]\n]*)\]\(([^()\s]*)\)/g;
function cutsLink(value, a, b) {
  const L = lineStart(value, a);
  for (const m of value.slice(L, lineEnd(value, b)).matchAll(LINK)) {
    const s = L + m.index;
    const e = s + m[0].length;
    const apart = b <= s || a >= e;
    const inName = a >= s + 1 && b <= s + 1 + m[1].length;
    const whole = a <= s && b >= e;
    if (!apart && !inName && !whole) return true;
  }
  return false;
}

// --- Bold and italic -------------------------------------------------------------------------------
// Both use the asterisk, so marks are read, not matched as strings: a run of one asterisk is italic,
// two bold, three both.

// The runs of asterisks in one line that can be marks: not those inside a code span, not a list
// marker, not one that stands alone between spaces, not four or more.
function runs(line, listMarker = true) {
  const found = [];
  let i = listMarker ? (/^\s*[*+-]\s/.exec(line)?.[0].length ?? 0) : 0;
  while (i < line.length) {
    if (line[i] === '`') {
      const close = line.indexOf('`', i + 1);
      i = close === -1 ? i + 1 : close + 1;
    } else if (line[i] === '*') {
      let j = i;
      while (line[j] === '*') j += 1;
      const alone = j - i === 1 && (i === 0 || isSpace(line[i - 1])) && (j === line.length || isSpace(line[j]));
      if (j - i <= 3 && !alone) found.push({ at: i, len: j - i });
      i = j;
    } else i += 1;
  }
  return found;
}
// Whether a run of `len` asterisks opens or closes the mark of `n` asterisks (1 italic, 2 bold).
const toggles = (len, n) => (n === 1 ? len % 2 === 1 : len >= 2);
const countRun = (text, fromEnd) => (fromEnd ? /\*{0,3}$/ : /^\*{0,3}/).exec(text)[0].length;

// What pressing the tool of `n` asterisks needs on one line's part [a, b] of the selection: `on`, whether
// the part already has the mark, and the edits that take it off (`off`) or put it on (`add`). null when
// the part cuts through a mark, so nothing can be written that would still be drawn.
function emphasisPlan(value, a, b, n) {
  const mark = '*'.repeat(n);
  const other = n === 1 ? 2 : 1;
  let from = a;
  let to = b;
  // Marks picked with their text («**word**» whole) count as the marks around it.
  const inside = Math.min(countRun(value.slice(from, to), false), countRun(value.slice(from, to), true));
  if (inside && to - from > inside * 2 && !value.slice(from + inside, to - inside).includes('*')) { from += inside; to -= inside; }
  const holdsMarks = value.slice(from, to).includes('*');
  // Asterisks alone are nothing to mark.
  if (!/[^\s*]/.test(value.slice(from, to))) return null;
  // A mark takes whole words: *italic* inside a word is not drawn.
  if (!holdsMarks) {
    while (isWord(value[from - 1]) && isWord(value[from])) from -= 1;
    while (isWord(value[to]) && isWord(value[to - 1])) to += 1;
  }
  const L = lineStart(value, from);
  const line = value.slice(L, lineEnd(value, to));
  const all = runs(line);
  const before = all.filter((r) => r.at + r.len <= from - L);
  const after = all.filter((r) => r.at >= to - L);
  const opened = (k) => before.filter((r) => toggles(r.len, k)).length % 2 === 1;
  const active = (k) => opened(k) && after.some((r) => toggles(r.len, k));
  const on = active(n);
  const lead = countRun(value.slice(L, from), true);
  const trail = countRun(value.slice(to, L + line.length), false);

  if (holdsMarks) {
    // Marks inside the selection: it can be wrapped whole when they are pairs of the other mark only.
    // Spans of this tool's own mark inside it lose their marks and the whole selection gets one pair:
    // «**one** and **two**» gives **one and two**. A selection that cuts through a mark is left alone.
    const state = { 1: false, 2: false };
    const strip = [];
    for (const r of runs(value.slice(from, to), false)) {
      for (const k of [1, 2]) if (toggles(r.len, k)) state[k] = !state[k];
      if (toggles(r.len, n)) strip.push({ at: from + r.at, del: n });
    }
    if (on || opened(n) || state[1] || state[2] || toggles(lead, n) || toggles(trail, n)) return null;
    // A mark put in at the very start of the selection goes before the ones taken off there.
    return { on: false, from, to, add: [{ at: from, ins: mark }, ...strip, { at: to, ins: mark }] };
  }

  if (!on) {
    // Put the mark on. Next to a span of the same mark, the two join: *one*two gives *onetwo*.
    // A run of this mark that has no pair (**word, with nothing closing it) is not a span to join, and
    // a mark cannot be written against it: nothing changes.
    const pairsAfter = after.filter((r) => toggles(r.len, n)).length % 2 === 0;
    if ((toggles(lead, n) && opened(n)) || (toggles(trail, n) && !pairsAfter)) return null;
    const joinLeft = toggles(lead, n);
    const joinRight = toggles(trail, n);
    return { on, from, to, add: [joinLeft ? { at: from - n, del: n } : { at: from, ins: mark }, joinRight ? { at: to, del: n } : { at: to, ins: mark }] };
  }

  // Take the mark off this part only. On a side where the mark's own asterisks touch the part, they go.
  // On a side where the marked text goes on, the mark is closed before the part or opened again after
  // it, next to the text it keeps: **one two three** with «two» gives **one** two **three**.
  const off = [];
  if (toggles(lead, n)) off.push({ at: from - n, del: n });
  else {
    // An opener of the other mark stays with the part; a closer of it stays with the text before.
    let q = lead && active(other) ? from - lead : from;
    const moved = q !== from || !lead;
    if (moved) while (q > L && isSpace(value[q - 1])) q -= 1;
    // After the spaces there may be the other mark's closer («***one* two**», with «two»): the mark is
    // closed after it. Any other asterisk there, or no text at all, leaves nothing to close.
    const closerOfOther = !lead && value[q - 1] === '*' && !toggles(countRun(value.slice(L, q), true), n) && !opened(other);
    if (q === L || (moved && value[q - 1] === '*' && !closerOfOther)) return null;
    off.push({ at: q, ins: mark });
  }
  if (toggles(trail, n)) off.push({ at: to, del: n });
  else {
    const end = L + line.length;
    let q = trail && active(other) ? to + trail : to;
    const moved = q !== to || !trail;
    if (moved) while (q < end && isSpace(value[q])) q += 1;
    const openerOfOther = !trail && value[q] === '*' && !toggles(countRun(value.slice(q, end), false), n) && !opened(other);
    if (q === end || (moved && value[q] === '*' && !openerOfOther)) return null;
    off.push({ at: q, ins: mark });
  }
  return { on, from, to, off };
}

// The asterisks the renderer leaves as text, in code too: marks that are not drawn.
const NO_LABELS = { copyCode: '', copiedCode: '', flowStart: '', flowEnd: '', flowLabel: '', flowStep: '', flowSteps: '' };
const undrawn = (text) => (renderMarkdownWith(text, NO_LABELS).match(/\*/g) || []).length;

// Bold or italic, checked against the renderer: a press that would leave one more asterisk undrawn than
// the text had (marks with no pair nearby, a selection inside code, text the rules above do not foresee)
// changes nothing.
function emphasis(value, start, end, n) {
  const next = emphasisOn(value, start, end, n);
  return next.value !== value && undrawn(next.value) > undrawn(value) ? same(value, start, end) : next;
}

function emphasisOn(value, start, end, n) {
  const mark = '*'.repeat(n);
  let [a, b] = tidy(value, start, end);
  // A cursor that touches a word takes the word; anywhere else it gets a sample word, left selected.
  if (a === b) [a, b] = wordAt(value, a);
  if (cutsLink(value, a, b)) return same(value, start, end);
  if (a === b) {
    // Against an asterisk the sample's marks would run into it.
    if (value[a - 1] === '*' || value[a] === '*') return same(value, start, end);
    return { value: `${value.slice(0, a)}${mark}texto${mark}${value.slice(a)}`, start: a + n, end: a + n + 5 };
  }
  const plans = perLine(value, a, b).map(([s, e]) => emphasisPlan(value, s, e, n));
  if (!plans.length || plans.includes(null)) return same(value, start, end);
  // Several lines: each gets its own marks (a mark does not cross a line break). They come off only
  // when every line has them; otherwise the lines without them get them.
  const off = plans.every((p) => p.on);
  const edits = plans.flatMap((p) => (off ? p.off : p.on ? [] : p.add));
  return change(value, edits, plans[0].from, plans.at(-1).to);
}

// --- Code ------------------------------------------------------------------------------------------
function code(value, start, end) {
  let [a, b] = tidy(value, start, end);
  if (a === b) [a, b] = wordAt(value, a);
  const picked = value.slice(a, b);
  if (!picked.includes('\n') && cutsLink(value, a, b)) return same(value, start, end);
  if (picked.includes('\n')) {
    // A block of code takes whole lines, between fences longer than any inside it.
    const from = lineStart(value, a);
    const to = lineEnd(value, b);
    const text = value.slice(from, to);
    const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    return block(value, from, to, `${fence}\n${text}\n${fence}`, [fence.length + 1, fence.length + 1 + text.length]);
  }
  const L = lineStart(value, a);
  const ticksBefore = (value.slice(L, a).match(/`/g) || []).length;
  const insideSpan = ticksBefore % 2 === 1 && value.slice(b, lineEnd(value, b)).includes('`');
  if (a === b) {
    if (insideSpan || value[a - 1] === '`' || value[a] === '`') return same(value, start, end);
    return { value: `${value.slice(0, a)}\`código\`${value.slice(a)}`, start: a + 1, end: a + 7 };
  }
  // The span picked with its backticks counts as the text between them.
  const whole = /^`[^`]+`$/.test(picked) && ticksBefore % 2 === 0;
  if (whole) return { value: value.slice(0, a) + picked.slice(1, -1) + value.slice(b), start: a, end: b - 2 };
  if (picked.includes('`')) return same(value, start, end);
  if (insideSpan) {
    // The whole span takes its backticks off; a part of a span cannot be marked again.
    if (value[a - 1] === '`' && value[b] === '`') return { value: value.slice(0, a - 1) + picked + value.slice(b + 1), start: a - 1, end: b - 1 };
    return same(value, start, end);
  }
  return { value: `${value.slice(0, a)}\`${picked}\`${value.slice(b)}`, start: a + 1, end: b + 1 };
}

// --- Link ------------------------------------------------------------------------------------------
function link(value, start, end) {
  let [a, b] = tidy(value, start, end);
  // Inside a link, or with a whole link picked, the link comes off and its name stays.
  const L = lineStart(value, a);
  for (const m of value.slice(L, lineEnd(value, a)).matchAll(LINK)) {
    const s = L + m.index;
    if (s <= a && b <= s + m[0].length) return { value: value.slice(0, s) + m[1] + value.slice(s + m[0].length), start: s, end: s + m[1].length };
  }
  if (a === b) [a, b] = wordAt(value, a);
  const picked = value.slice(a, b);
  if (/[[\]]/.test(picked)) return same(value, start, end); // a name with brackets is not drawn as a link
  // Nor one inside a code span, or one that takes one end of a code span.
  const ticks = (text) => (text.match(/`/g) || []).length;
  if (ticks(value.slice(L, a)) % 2 === 1 || ticks(picked) % 2 === 1) return same(value, start, end);
  // A selected address becomes the link's target and its name is asked for; any other text is the name,
  // on one line (a link does not cross a line break).
  const isUrl = /^https:\/\/[^\s()]+$/.test(picked);
  const name = isUrl || !picked ? 'enlace' : picked.replace(/\s*\n\s*/g, ' ');
  const url = isUrl ? picked : 'https://';
  const at = isUrl ? [a + 1, a + 1 + name.length] : [a + name.length + 3, a + name.length + 3 + url.length];
  return { value: `${value.slice(0, a)}[${name}](${url})${value.slice(b)}`, start: at[0], end: at[1] };
}

// --- Heading, list, task list ----------------------------------------------------------------------
// A prefix on every line the selection touches. Pressed again when every line has it, it comes off.
// A line that holds another of these prefixes swaps it, so a list turns into a task list in one press.
// A selection that ends at the start of a line (a whole line picked with its line break, as a triple
// click or Shift+Down leaves it) does not touch that line. With several lines, blank ones are left as
// they are.
const PREFIX = /^(#{1,4} |- \[[ xX]\] |[-*+] |\d{1,9}[.)] )/;
// What a line's prefix is: a heading of any level, a task checked or not, a list item, a numbered item.
const kindOf = (text) => { const m = PREFIX.exec(text)?.[0] ?? ''; return m.startsWith('#') ? 'heading' : m.startsWith('- [') ? 'tasks' : /^\d/.test(m) ? 'numbered' : m ? 'list' : ''; };
function prefix(value, start, end, mark) {
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const from = lineStart(value, start);
  const to = Math.max(from, lineEnd(value, last));
  const lines = value.slice(from, to).split('\n');
  const skip = (l) => lines.length > 1 && !l.trim();
  if (lines.every(skip)) return same(value, start, end);
  const kind = kindOf(mark);
  const all = lines.every((l) => skip(l) || kindOf(l) === kind);
  const out = lines.map((l) => (skip(l) ? l : all ? l.replace(PREFIX, '') : kindOf(l) === kind ? l : mark + l.replace(PREFIX, ''))).join('\n');
  return { value: value.slice(0, from) + out + value.slice(to), start: from, end: from + out.length };
}

// A block on lines of its own: a blank line before and after it, unless the text already has them.
function block(value, start, end, text, pick) {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const tail = !after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const at = before.length + lead.length;
  return { value: before + lead + text + tail + after, start: at + pick[0], end: at + pick[1] };
}

/** The value and selection after pressing `tool` on `value` with `start`..`end` selected. */
export function applyTool(tool, value, start, end) {
  if (end > start && !value.slice(start, end).trim() && tool !== 'table') return same(value, start, end);
  switch (tool) {
    case 'bold': return emphasis(value, start, end, 2);
    case 'italic': return emphasis(value, start, end, 1);
    case 'heading': return prefix(value, start, end, '## ');
    case 'list': return prefix(value, start, end, '- ');
    case 'tasks': return prefix(value, start, end, '- [ ] ');
    case 'table': {
      // After the line the selection ends in, which stays as it was: a table never replaces text and
      // never cuts a line. «Columna 1» is left selected, ready to be typed over.
      const at = end > start && value[end - 1] === '\n' ? end : lineEnd(value, end);
      return block(value, at, at, TABLE, [2, 11]);
    }
    case 'link': return link(value, start, end);
    case 'code': return code(value, start, end);
    default: return same(value, start, end);
  }
}

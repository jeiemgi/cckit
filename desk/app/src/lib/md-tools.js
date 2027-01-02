// The short toolbar of a Markdown field: what each tool does to the text. `applyTool` takes the field's
// value and its selection and returns the new value with the selection to set, so a tool never touches
// the page and is tested as plain text (test/md-toolbar.test.mjs).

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

// Marks around the selection; with nothing selected, around a sample word that is left selected, so
// typing replaces it. Pressed again on marked text, the marks come off.
function wrap(value, start, end, mark, sample) {
  const picked = value.slice(start, end);
  const n = mark.length;
  if (picked && value.slice(start - n, start) === mark && value.slice(end, end + n) === mark) {
    return { value: value.slice(0, start - n) + picked + value.slice(end + n), start: start - n, end: end - n };
  }
  const inner = picked || sample;
  return { value: value.slice(0, start) + mark + inner + mark + value.slice(end), start: start + n, end: start + n + inner.length };
}

// Bold and italic share the asterisk, so the marks around a selection are counted, not matched: one
// asterisk on each side is italic, two bold, three both. A tool takes off only its own marks and leaves
// the other's: italic on a bold word gives bold italic, and italic again gives back the bold word.
// The selection may hold the marks themselves («**word**» picked whole): they count the same way.
function emphasis(value, start, end, n) {
  let from = start;
  let to = end;
  if (from < to) {
    // Marks inside the selection's edges are moved out of it, as long as text is left between them.
    const lead = /^\*{0,3}/.exec(value.slice(from, to))[0].length;
    const trail = /\*{0,3}$/.exec(value.slice(from, to))[0].length;
    const inside = Math.min(lead, trail);
    if (to - from > inside * 2) { from += inside; to -= inside; }
  }
  const before = /\*{0,3}$/.exec(value.slice(0, from))[0].length;
  const after = /^\*{0,3}/.exec(value.slice(to))[0].length;
  const run = Math.min(before, after); // 0 plain, 1 italic, 2 bold, 3 both
  const picked = value.slice(from, to);
  if (picked && (n === 1 ? run % 2 === 1 : run >= 2)) {
    return { value: value.slice(0, from - n) + picked + value.slice(to + n), start: from - n, end: to - n };
  }
  const mark = '*'.repeat(n);
  const inner = picked || 'texto';
  return { value: value.slice(0, from) + mark + inner + mark + value.slice(to), start: from + n, end: from + n + inner.length };
}

// A prefix on every line the selection touches. Pressed again when every line has it, it comes off.
// A line that holds another of these prefixes swaps it, so a list turns into a task list in one press.
// A selection that ends at the start of a line (a whole line picked with its line break, as a triple
// click or Shift+Down leaves it) does not touch that line.
const PREFIX = /^(#{1,4} |- \[[ xX]\] |[-*+] )/;
function prefix(value, start, end, mark) {
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const from = value.lastIndexOf('\n', start - 1) + 1;
  const stop = value.indexOf('\n', last);
  const to = stop === -1 ? value.length : stop;
  const lines = value.slice(from, to).split('\n');
  const all = lines.every((l) => l.startsWith(mark));
  const out = lines.map((l) => (all ? l.slice(mark.length) : mark + l.replace(PREFIX, ''))).join('\n');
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
  const picked = value.slice(start, end);
  switch (tool) {
    case 'bold': return emphasis(value, start, end, 2);
    case 'italic': return emphasis(value, start, end, 1);
    case 'heading': return prefix(value, start, end, '## ');
    case 'list': return prefix(value, start, end, '- ');
    case 'tasks': return prefix(value, start, end, '- [ ] ');
    // After the selection, which stays as it was: a table never replaces text. «Columna 1» is left
    // selected, ready to be typed over.
    case 'table': return block(value, end, end, TABLE, [2, 11]);
    case 'link': {
      // A selected address becomes the link's target and its name is asked for; any other text is the name.
      const isUrl = /^https:\/\/\S+$/.test(picked);
      const name = isUrl ? 'enlace' : picked || 'enlace';
      const url = isUrl ? picked : 'https://';
      const text = `[${name}](${url})`;
      const at = isUrl ? [start + 1, start + 1 + name.length] : [start + name.length + 3, start + name.length + 3 + url.length];
      return { value: value.slice(0, start) + text + value.slice(end), start: at[0], end: at[1] };
    }
    case 'code': {
      if (!picked.includes('\n')) return wrap(value, start, end, '`', 'código');
      const fence = picked.includes('```') ? '````' : '```';
      return block(value, start, end, `${fence}\n${picked}\n${fence}`, [fence.length + 1, fence.length + 1 + picked.length]);
    }
    default: return { value, start, end };
  }
}

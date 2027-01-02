// A safe Markdown subset for card bodies and answer notes: paragraphs, line breaks, headings (# to ####),
// horizontal rules, block quotes, nested ordered and unordered lists, task lists, tables, fenced code
// blocks, **bold**, *italic*, ~~strikethrough~~, `code`, and https and mailto links. All text is escaped
// and only the tags below are ever produced, so no HTML in the input reaches the page. No inline styles:
// the pages' CSP forbids them.
//
// This file imports nothing: the few words a flow or a code block shows (`labels`) and the code
// highlighter come from the caller. The server passes its language and its highlighter (markdown.js); the
// app passes its own labels for the comment preview (app/src/MdToolbar.svelte) and no highlighter, so the
// app carries neither the server's copy files nor the highlighter.

// The labels and the highlighter of the render in progress. Rendering is synchronous, so one binding
// of each is enough.
let copy = {};
let highlight = () => null;

// How deep quotes and lists may nest; past it the text stays a paragraph.
const MAX_DEPTH = 12;

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Italic: one asterisk on each side, next to the text it marks and not inside a word, so the asterisks
// of "2 * 3 * 4" stay as written. The text reaching `emphasis` is escaped, so the only "<" in it starts a
// tag written by the bold pass: an italic may hold a whole <strong>…</strong> and never one end of it, so
// the tags always nest.
const ITALIC = /(^|[^*\w])\*(?!\s)((?:[^*\n<]|<strong>(?:[^<\n]|<\/?em>)*<\/strong>)+)(?<!\s)\*(?!\w)/g;
const italic = (text) => text.replace(ITALIC, '$1<em>$2</em>');

// Bold may hold italic spans (**one *two* three**, ***word***), which are drawn inside it; then the
// italics outside, which may hold a bold (*one **two** three*). An asterisk inside a bold is part of it
// only as such a span, next to its text, or alone between spaces (**2 * 3**), so a bold never reaches
// over another bold's marks.
const emphasis = (text) =>
  italic(text.replace(/\*\*((?:[^*\n]|(?<=\s)\*(?=\s)|\*(?![\s*])[^*\n]+(?<!\s)\*)+?)\*\*/g, (_, inner) => `<strong>${italic(inner)}</strong>`))
    .replace(/~~(?=\S)([^~\n]*[^~\s])~~/g, '<del>$1</del>');

const anchor = (href, label) => `<a href="${href}" rel="noopener noreferrer">${label}</a>`;

// Inline marks. Code spans and then links are cut out first, so nothing inside them (or inside a URL) is
// formatted. The source holds no NUL (renderMarkdown drops them), so the placeholders cannot be forged.
function inline(text) {
  const held = [];
  const hold = (html) => `\u0000${held.push(html) - 1}\u0000`;
  const out = esc(text)
    .replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`))
    .replace(/\[([^[\]\n]+)\]\(((?:https:\/\/|mailto:)[^\s()\u0000]+(?:\([^\s()\u0000]*\)[^\s()\u0000]*)*)\)/g, (_, label, href) => hold(anchor(href, emphasis(label))))
    .replace(/(^|[\s(*~])(https:\/\/[^\s<)\u0000*~]+(?:[*~](?![*~])[^\s<)\u0000*~]*)*[^\s<).,;:!?\u0000*~])/g, (_, lead, href) => `${lead}${hold(anchor(href, href))}`);
  // A link label may hold a code span, so placeholders are filled until none is left.
  const fill = (html) => html.replace(/\u0000(\d+)\u0000/g, (_, i) => fill(held[Number(i)]));
  return fill(emphasis(out));
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
// An opening fence: three or more backticks, then an optional language tag with no backtick in it.
const FENCE = /^(\s*)(`{3,})([^`]*)$/;
const HEADING = /^(#{1,4})\s+(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;

const blank = (line) => !line.trim();
const indentOf = (line) => /^\s*/.exec(line)[0].length;

// The cells of a table row: split on "|" (a "\|" is a literal bar), without the outer bars.
function cells(line) {
  const parts = line.trim().split(/(?<!\\)\|/);
  if (parts.length > 1 && parts[0] === '') parts.shift();
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  return parts.map((c) => c.replace(/\\\|/g, '|').trim());
}

// The column classes of a table that starts at lines[at] (a header row over a delimiter row), or null.
function tableAt(lines, at) {
  const head = lines[at];
  const rule = lines[at + 1];
  if (rule === undefined || !head.includes('|') || !rule.includes('|')) return null;
  const marks = cells(rule);
  if (!marks.every((c) => /^:?-+:?$/.test(c)) || marks.length !== cells(head).length) return null;
  return marks.map((c) => {
    if (!c.endsWith(':')) return c.startsWith(':') ? ' class="al-l"' : '';
    return c.startsWith(':') ? ' class="al-c"' : ' class="al-r"';
  });
}

// A `flow` block: one step per line, drawn top to bottom as boxes joined by arrows, the first marked
// as the start and the last as the end. Agents use it instead of a diagram drawn with text characters.
function flowBlock(code) {
  // A component like the code block: its own surface and bar, the steps as daisyUI vertical steps.
  const steps = code.split('\n').map((s) => s.trim()).filter(Boolean);
  const tag = (i) => (i === 0 ? copy.flowStart : i === steps.length - 1 ? copy.flowEnd : '');
  const item = (s, i) => {
    const t = steps.length > 1 ? tag(i) : '';
    return `<li class="step step-primary"><span class="flow-step">${t ? `<span class="flow-tag">${esc(t)}</span>` : ''}<span>${inline(s)}</span></span></li>`;
  };
  const count = `${steps.length} ${steps.length === 1 ? copy.flowStep : copy.flowSteps}`;
  return `<figure class="flowblock"><figcaption class="codebar"><span>${esc(copy.flowLabel)}</span><span>${esc(count)}</span></figcaption><ol class="steps steps-vertical flow">${steps.map(item).join('')}</ol></figure>`;
}

// A fenced block: a bar with the language and the Copy button (app/src/lib/copy-code.js), then the code, byte for byte.
function codeBlock(code, info) {
  const lang = (/^[A-Za-z0-9_+#.-]+/.exec(info.trim())?.[0] ?? '').toLowerCase();
  if (lang === 'flow') return flowBlock(code);
  const cls = lang ? ` class="language-${lang}"` : '';
  const button = `<button type="button" class="copy-code btn btn-ghost btn-xs" data-l-copied="${esc(copy.copiedCode)}">${esc(copy.copyCode)}</button>`;
  return `<div class="codeblock"><div class="codebar"><span>${esc(lang)}</span>${button}</div><pre><code${cls}>${highlight(code, lang) ?? esc(code)}</code></pre></div>`;
}

// One list from lines[at]: its items, each with the indented lines under it rendered as blocks.
function listAt(lines, at, depth) {
  const first = ITEM.exec(lines[at]);
  const tag = /^\d/.test(first[2]) ? 'ol' : 'ul';
  const base = first[1].length;
  const sibling = (line) => {
    const m = line === undefined ? null : ITEM.exec(line);
    return m && !RULE.test(line) && m[1].length < base + 2 && (/^\d/.test(m[2]) ? 'ol' : 'ul') === tag ? m : null;
  };
  const items = [];
  let next = at;
  for (let m = first; m; m = sibling(lines[next])) {
    const column = m[1].length + m[2].length + Math.min(m[3].length, 4);
    const body = [m[4]];
    for (next += 1; next < lines.length; next += 1) {
      const line = lines[next];
      if (blank(line)) {
        let after = next + 1;
        while (after < lines.length && blank(lines[after])) after += 1;
        if (after < lines.length && indentOf(lines[after]) >= base + 2) body.push('');
        else {
          // A blank line between two items does not end the list.
          if (sibling(lines[after])) next = after;
          break;
        }
      } else if (indentOf(line) >= base + 2) body.push(line.slice(Math.min(indentOf(line), column)));
      else break;
    }
    items.push(body);
  }
  const start = tag === 'ol' ? Number.parseInt(first[2], 10) : 1;
  const html = items.map((body) => {
    const task = /^\[([ xX])\](?:\s+|$)/.exec(body[0]);
    if (task) body[0] = body[0].slice(task[0].length);
    const inner = renderBlocks(body, depth + 1, !body.some(blank));
    if (!task) return `<li>${inner}</li>`;
    return `<li class="task"><input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'}> ${inner}</li>`;
  });
  // A numbered list that a code block or a paragraph interrupted goes on from its own number.
  return { next, html: `<${tag}${start === 1 ? '' : ` start="${start}"`}>${html.join('')}</${tag}>` };
}

// `tight` is a list item with no blank line in it: its text is not wrapped in <p>, and wrapped lines join.
function renderBlocks(lines, depth, tight = false) {
  const blocks = [];
  let para = [];
  const flush = () => {
    if (para.length) blocks.push(tight ? para.map((l) => inline(l.trim())).join(' ') : `<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    const fence = FENCE.exec(line);
    const heading = HEADING.exec(line);
    const nests = depth < MAX_DEPTH;
    let align;
    if (fence) {
      flush();
      const [, indent, ticks, info] = fence;
      const code = [];
      // Up to the closing fence, or to the end when it is never closed. The fence's own indent is dropped.
      for (at += 1; at < lines.length; at += 1) {
        const close = lines[at].trim();
        if (close.startsWith(ticks) && /^`+$/.test(close)) break;
        code.push(lines[at].slice(Math.min(indentOf(lines[at]), indent.length)));
      }
      at += 1;
      blocks.push(codeBlock(code.join('\n'), info));
    } else if (blank(line)) {
      flush();
      at += 1;
    } else if (heading) {
      flush();
      const level = heading[1].length + 2;
      blocks.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      at += 1;
    } else if (RULE.test(line)) {
      flush();
      blocks.push('<hr>');
      at += 1;
    } else if (nests && QUOTE.test(line)) {
      flush();
      const quoted = [];
      for (; at < lines.length && QUOTE.test(lines[at]); at += 1) quoted.push(lines[at].replace(QUOTE, ''));
      blocks.push(`<blockquote>${renderBlocks(quoted, depth + 1)}</blockquote>`);
    } else if (nests && ITEM.test(line)) {
      flush();
      const list = listAt(lines, at, depth);
      blocks.push(list.html);
      at = list.next;
    } else if ((align = tableAt(lines, at))) {
      flush();
      const row = (source, cell) => `<tr>${align.map((cls, i) => `<${cell}${cls}>${inline(source[i] ?? '')}</${cell}>`).join('')}</tr>`;
      const head = row(cells(line), 'th');
      const body = [];
      for (at += 2; at < lines.length && !blank(lines[at]) && lines[at].includes('|'); at += 1) body.push(row(cells(lines[at]), 'td'));
      blocks.push(`<div class="tablewrap" tabindex="0"><table><thead>${head}</thead>${body.length ? `<tbody>${body.join('')}</tbody>` : ''}</table></div>`);
    } else {
      para.push(line);
      at += 1;
    }
  }
  flush();
  return blocks.join('');
}

/** `labels`: copyCode, copiedCode, flowStart, flowEnd, flowLabel, flowStep, flowSteps. `paint(code, lang)`
 * returns the highlighted HTML of a code block, or null to show it as plain escaped text. */
export function renderMarkdownWith(source, labels, paint = () => null) {
  copy = labels;
  highlight = paint;
  const text = String(source ?? '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  return renderBlocks(text.split('\n'), 0);
}

// Box-drawing and arrow characters, or a line that is only a bar or a "v": a diagram drawn with text.
const DRAWN = /[\u2500-\u257F\u2190-\u21FF\u25B2-\u25C4\u27F5-\u27F9]|^\s*[|vV^]\s*$/m;
export const MAX_FLOW_STEPS = 7;

/** What an agent should fix in a card body: diagrams drawn with text inside a code block, and flows
 * too long to read on a phone. The card is still created; the warnings come back with it. */
export function diagramWarnings(source, where = 'body_md') {
  const warnings = [];
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (let at = 0; at < lines.length; at += 1) {
    const fence = FENCE.exec(lines[at]);
    if (!fence) continue;
    const lang = (/^[A-Za-z0-9_+#.-]+/.exec(fence[3].trim())?.[0] ?? '').toLowerCase();
    const code = [];
    for (at += 1; at < lines.length && !(lines[at].trim().startsWith(fence[2]) && /^`+$/.test(lines[at].trim())); at += 1) code.push(lines[at]);
    const text = code.join('\n');
    if (lang === 'flow') {
      const steps = code.filter((l) => l.trim()).length;
      if (steps > MAX_FLOW_STEPS) warnings.push(`${where}: a flow block has ${steps} steps; keep it to ${MAX_FLOW_STEPS} or fewer, or split it.`);
    } else if (DRAWN.test(text)) {
      warnings.push(`${where}: a code block holds a diagram drawn with text characters. Write steps for the person as a numbered list, or a flow as a \`\`\`flow block (one short step per line, at most ${MAX_FLOW_STEPS}). Code blocks are only for text to copy or code.`);
    }
  }
  return warnings;
}

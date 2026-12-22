// A small, safe Markdown subset for card bodies and answer notes: paragraphs, line breaks, **bold**,
// *italic*, `code`, fenced code blocks, ordered and unordered lists, headings (#, ##, ###) and https links. The text is
// escaped first and only the tags below are ever produced, so no HTML in the input reaches the page.

import copy from './copy.js';

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Inline marks on already-escaped text. Code spans are cut out first so nothing inside them is formatted.
function inline(text) {
  const codes = [];
  let out = esc(text).replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out
    .replace(/\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)/g, (_, label, href) => `<a href="${href}" rel="noopener noreferrer">${label}</a>`)
    .replace(/(^|[\s(])(https:\/\/[^\s<)]+[^\s<).,;:!?])/g, (_, lead, href) => `${lead}<a href="${href}" rel="noopener noreferrer">${href}</a>`)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>');
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

// A fence may be indented (inside a list item); that much indentation is taken off its lines.
const FENCE = /^(\s*)(`{3,})[^`]*$/;

// The whole block, as written, with a button static/copy-code.js turns on.
const codeBlock = (lines) =>
  `<div class="code"><button type="button" class="btn btn-sm copy" hidden data-l-copied="${esc(copy.copied)}">${esc(copy.copyCode)}</button><pre><code>${esc(lines.join('\n'))}</code></pre></div>`;

const LIST = { ol: /^\s*\d+[.)]\s+(.*)$/, ul: /^\s*[-*]\s+(.*)$/ };

export function renderMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  let list = null;
  const flushPara = () => {
    if (para.length) blocks.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  // Inside a fence: {indent, ticks, lines}. One left open runs to the end, so no text is lost.
  let fence = null;
  for (const line of lines) {
    if (fence) {
      const close = /^\s*(`{3,})\s*$/.exec(line);
      if (close && close[1].length >= fence.ticks) {
        blocks.push(codeBlock(fence.lines));
        fence = null;
      } else {
        fence.lines.push(line.slice(Math.min(fence.indent, line.length - line.trimStart().length)));
      }
      continue;
    }
    const open = FENCE.exec(line);
    if (open) {
      flushPara();
      flushList();
      fence = { indent: open[1].length, ticks: open[2].length, lines: [] };
      continue;
    }
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const ol = LIST.ol.exec(line);
    const ul = LIST.ul.exec(line);
    if (heading) {
      flushPara();
      flushList();
      blocks.push(`<h${heading[1].length + 2}>${inline(heading[2])}</h${heading[1].length + 2}>`);
    } else if (ol || ul) {
      flushPara();
      const tag = ol ? 'ol' : 'ul';
      if (list && list.tag !== tag) flushList();
      list ??= { tag, items: [] };
      list.items.push((ol ?? ul)[1]);
    } else if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  if (fence) blocks.push(codeBlock(fence.lines));
  return blocks.join('');
}

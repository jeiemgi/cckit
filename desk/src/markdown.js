// A small, safe Markdown subset for card bodies and answer notes: paragraphs, line breaks, **bold**,
// *italic*, `code`, fenced code blocks, ordered and unordered lists, headings (#, ##, ###) and https links.
// The text is escaped first and only the tags below are ever produced, so no HTML in the input reaches the page.

import copy from './copy.js';
import { highlight } from './highlight.js';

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

const LIST = { ol: /^\s*(\d+)[.)]\s+(.*)$/, ul: /^\s*[-*]\s+()(.*)$/ };

// An opening fence: three or more backticks, then an optional language tag with no backtick in it.
const FENCE = /^(\s*)(`{3,})([^`]*)$/;

// A fenced block: a bar with the language and the Copy button (static/copy.js), then the code, byte for byte.
function codeBlock(code, info) {
  const lang = (/^[A-Za-z0-9_+#.-]+/.exec(info.trim())?.[0] ?? '').toLowerCase();
  const cls = lang ? ` class="language-${lang}"` : '';
  const button = `<button type="button" class="copy-code" data-l-copied="${esc(copy.copiedCode)}">${esc(copy.copyCode)}</button>`;
  return `<div class="codeblock"><div class="codebar"><span>${esc(lang)}</span>${button}</div><pre><code${cls}>${highlight(code, lang) ?? esc(code)}</code></pre></div>`;
}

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
    // A numbered list that a code block or a blank line interrupted goes on from its own number.
    if (list) blocks.push(`<${list.tag}${list.start > 1 ? ` start="${list.start}"` : ''}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at];
    const fence = FENCE.exec(line);
    if (fence) {
      flushPara();
      flushList();
      const [, indent, ticks, info] = fence;
      const code = [];
      // Up to the closing fence, or to the end when it is never closed. The fence's own indent is dropped.
      for (at += 1; at < lines.length; at += 1) {
        const close = lines[at].trim();
        if (close.startsWith(ticks) && /^`+$/.test(close)) break;
        const own = /^\s*/.exec(lines[at])[0].length;
        code.push(lines[at].slice(Math.min(own, indent.length)));
      }
      blocks.push(codeBlock(code.join('\n'), info));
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
      list ??= { tag, items: [], start: Number((ol ?? ul)[1]) };
      list.items.push((ol ?? ul)[2]);
    } else if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return blocks.join('');
}

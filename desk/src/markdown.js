// A small, safe Markdown subset for card bodies and answer notes: paragraphs, line breaks, **bold**,
// *italic*, `code`, ordered and unordered lists, headings (#, ##, ###) and https links. The text is
// escaped first and only the tags below are ever produced, so no HTML in the input reaches the page.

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
  for (const line of lines) {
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
  return blocks.join('');
}

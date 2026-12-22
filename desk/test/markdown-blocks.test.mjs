import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderMarkdown as md } from '../src/markdown.js';

// Nothing but the renderer's own tags, with only their own attributes, may come out.
const ALLOWED = /^<(\/?(p|br|hr|h[3-6]|ol|ul|li|strong|em|del|code|pre|blockquote|div|table|thead|tbody|tr|th|td|a|span|button|input)\b)/;
const safe = (html) => {
  for (const [tag] of html.matchAll(/<[^>]*>?/g)) {
    assert.match(tag, ALLOWED, tag);
    assert.ok(!/\son\w+\s*=|\sstyle=|javascript:|data:(?!l-)/i.test(tag.replace(/="[^"]*"/g, '=""')), tag);
    for (const [, href] of tag.matchAll(/ href="([^"]*)"/g)) assert.match(href, /^(https:\/\/|mailto:)/, tag);
  }
};
const EVIL = '<img src=x onerror=alert(1)><script>alert(1)</script>"\'';

test('tables: header row, body, alignment, inline marks, escaped and missing cells', () => {
  const html = md('Intro\n| Name | Qty | Note | Left |\n|:---:|----:|---|:--|\n| **a** | 1 | x \\| y | `c` |\n| b |');
  assert.equal(
    html,
    '<p>Intro</p><div class="tablewrap" tabindex="0"><table><thead><tr><th class="al-c">Name</th><th class="al-r">Qty</th><th>Note</th><th class="al-l">Left</th></tr></thead>'
      + '<tbody><tr><td class="al-c"><strong>a</strong></td><td class="al-r">1</td><td>x | y</td><td class="al-l"><code>c</code></td></tr>'
      + '<tr><td class="al-c">b</td><td class="al-r"></td><td></td><td class="al-l"></td></tr></tbody></table></div>',
  );
  assert.ok(md('a | b\n--- | ---\n1 | 2').includes('<td>2</td>'), 'outer bars are optional');
  assert.ok(!md('a | b\nplain').includes('<table'), 'no delimiter row, no table');
  assert.ok(!md('| a | b |\n|---|').includes('<table'), 'the column counts must match');
  safe(md(`| ${EVIL} |\n|---|\n| ${EVIL} |`));
});

test('nested ordered and unordered lists', () => {
  assert.equal(
    md('1. one\n   - a\n     1. deep\n   - b\n2. two'),
    '<ol><li>one<ul><li>a<ol><li>deep</li></ol></li><li>b</li></ul></li><li>two</li></ol>',
  );
  assert.equal(md('- a\n  - b\n+ c'), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  assert.equal(md('1. a\n\n2. b\n\n3. c'), '<ol><li>a</li><li>b</li><li>c</li></ol>', 'blank lines between items keep one list');
  assert.equal(md('1. a\n\n   more\n2. b'), '<ol><li><p>a</p><p>more</p></li><li>b</li></ol>');
  safe(md(`- ${EVIL}\n  1. ${EVIL}`));
});

test('block quotes, nested, holding lists and code', () => {
  assert.equal(md('> a\n> b\n>\n> - c\n> > d'), '<blockquote><p>a<br>b</p><ul><li>c</li></ul><blockquote><p>d</p></blockquote></blockquote>');
  assert.ok(md('> ```\n> x\n> ```').startsWith('<blockquote><div class="codeblock">'));
  safe(md(`> ${EVIL}`));
});

test('links: https and mailto only, with rel=noopener', () => {
  assert.equal(md('[mail](mailto:a@example.com)'), '<p><a href="mailto:a@example.com" rel="noopener noreferrer">mail</a></p>');
  assert.ok(md('[w](https://en.wikipedia.org/wiki/A_(b))').includes('href="https://en.wikipedia.org/wiki/A_(b)"'));
  assert.equal(md('**https://example.com/a**'), '<p><strong><a href="https://example.com/a" rel="noopener noreferrer">https://example.com/a</a></strong></p>');
  assert.ok(md('https://example.com/a**b**c~~d~~').includes('<a href="https://example.com/a"'), 'marks never land inside a URL');
  assert.ok(md('[**b** `c`](https://example.com)').includes('><strong>b</strong> <code>c</code></a>'));
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'http://plain.example', 'vbscript:x', '//evil.example', '/relative']) {
    assert.ok(!md(`[x](${url})`).includes('<a '), url);
  }
  safe(md(`[${EVIL}](https://example.com/"onmouseover="x) [a](mailto:"><script>) [b](https://a\`"\`) \u00000\u0000`));
});

test('strikethrough', () => {
  assert.equal(md('~~old~~ new ~ not ~'), '<p><del>old</del> new ~ not ~</p>');
  safe(md(`~~${EVIL}~~`));
});

test('task lists are read-only checkboxes', () => {
  assert.equal(
    md('- [ ] open\n- [x] done'),
    '<ul><li class="task"><input type="checkbox" disabled> open</li><li class="task"><input type="checkbox" disabled checked> done</li></ul>',
  );
  safe(md(`- [x] ${EVIL}`));
});

test('headings h1 to h4 sit under the page title', () => {
  assert.equal(md('# a\n## b\n### c\n#### d'), '<h3>a</h3><h4>b</h4><h5>c</h5><h6>d</h6>');
  safe(md(`## ${EVIL}`));
});

test('horizontal rules', () => {
  assert.equal(md('a\n\n---\n***\n_ _ _\n- - -'), '<p>a</p><hr><hr><hr><hr>');
  safe(md(`---\n${EVIL}`));
});

test('raw HTML is shown as text, and deep nesting or a huge input does not blow up', () => {
  safe(md(`${EVIL}\n<iframe src="https://example.com"></iframe>\n<!-- c -->`));
  safe(md(`${'>'.repeat(5000)} x`));
  safe(md(Array.from({ length: 200 }, (_, i) => `${'  '.repeat(i)}- x`).join('\n')));
  const started = Date.now();
  md('['.repeat(65536));
  md('https://'.repeat(8192));
  md(`https://a${'.'.repeat(65536)}`);
  md('~~a'.repeat(20000));
  assert.ok(Date.now() - started < 5000);
});

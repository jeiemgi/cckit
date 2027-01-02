import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderMarkdown } from '../src/markdown.js';

test('bold, italic, code, paragraphs and line breaks', () => {
  const html = renderMarkdown('**Plan:** the *first* step uses `auth.example.com`.\nNext line.\n\nSecond paragraph.');
  assert.equal(
    html,
    '<p><strong>Plan:</strong> the <em>first</em> step uses <code>auth.example.com</code>.<br>Next line.</p><p>Second paragraph.</p>',
  );
});

test('ordered and unordered lists, with a continued item', () => {
  const html = renderMarkdown('1. one\n2. two\n   more of two\n\n- a\n- b');
  assert.equal(html, '<ol><li>one</li><li>two more of two</li></ol><ul><li>a</li><li>b</li></ul>');
});

test('headings', () => {
  assert.equal(renderMarkdown('# Top\n## Sub'), '<h3>Top</h3><h4>Sub</h4>');
});

test('code is not formatted inside', () => {
  assert.equal(renderMarkdown('`**x**`'), '<p><code>**x**</code></p>');
});

test('https links become links, other schemes stay text', () => {
  assert.equal(
    renderMarkdown('[PR](https://example.com/pr/1) and https://example.com/a.'),
    '<p><a href="https://example.com/pr/1" rel="noopener noreferrer">PR</a> and <a href="https://example.com/a" rel="noopener noreferrer">https://example.com/a</a>.</p>',
  );
  const bad = renderMarkdown('[x](javascript:alert(1)) http://plain.example');
  assert.ok(!bad.includes('<a '));
});

test('HTML in the source is escaped, never passed through', () => {
  const html = renderMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)> **"q"**');
  assert.ok(!html.includes('<script') && !html.includes('<img'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<strong>&quot;q&quot;</strong>'));
});

test('a link cannot break out of its attribute', () => {
  const html = renderMarkdown('https://example.com/"onmouseover="x');
  assert.ok(!html.includes('"onmouseover'));
});

test('bold holds italic and italic holds bold, and the tags always nest', () => {
  assert.equal(renderMarkdown('**one *two* three**'), '<p><strong>one <em>two</em> three</strong></p>');
  assert.equal(renderMarkdown('**a *b***'), '<p><strong>a <em>b</em></strong></p>');
  assert.equal(renderMarkdown('***a* b**'), '<p><strong><em>a</em> b</strong></p>');
  assert.equal(renderMarkdown('***word***'), '<p><strong><em>word</em></strong></p>');
  assert.equal(renderMarkdown('***one* two *three***'), '<p><strong><em>one</em> two <em>three</em></strong></p>');
  assert.equal(renderMarkdown('*one **two** three*'), '<p><em>one <strong>two</strong> three</em></p>');
  assert.equal(renderMarkdown('***one** two*'), '<p><em><strong>one</strong> two</em></p>');
  assert.equal(renderMarkdown('**one** *two* **three**'), '<p><strong>one</strong> <em>two</em> <strong>three</strong></p>');
  // An italic never takes one end of a bold: what cannot nest stays as written.
  assert.equal(renderMarkdown('*a **b *-* d**'), '<p>*a <strong>b <em>-</em> d</strong></p>');
  assert.equal(renderMarkdown('**a *b** c*'), '<p>**a <em>b</em>* c*</p>');
  for (const source of ['*a **b *-* d**', '**a *b** c*', '*a **b** c* **d *e***', '***a** *b* **c***']) {
    const open = [];
    for (const [, close, tag] of renderMarkdown(source).matchAll(/<(\/?)(strong|em)>/g)) {
      if (!close) open.push(tag);
      else assert.equal(open.pop(), tag, `${source}: a tag closes the one opened last`);
    }
    assert.deepEqual(open, [], `${source}: every tag is closed`);
  }
});

test('asterisks with a space beside them are not italic', () => {
  assert.equal(renderMarkdown('2 * 3 * 4'), '<p>2 * 3 * 4</p>');
  assert.equal(renderMarkdown('**2 * 3 * 4**'), '<p><strong>2 * 3 * 4</strong></p>');
  assert.equal(renderMarkdown('*a *'), '<p>*a *</p>');
  assert.equal(renderMarkdown('a*b*c'), '<p>a*b*c</p>', 'nor inside a word, as before');
  assert.equal(renderMarkdown('2 * *3* * 4'), '<p>2 * <em>3</em> * 4</p>');
});

test('emphasis escapes its text and writes only strong and em', () => {
  const html = renderMarkdown('**<b> *<i onclick=x>* "q"**');
  assert.equal(html, '<p><strong>&lt;b&gt; <em>&lt;i onclick=x&gt;</em> &quot;q&quot;</strong></p>');
});

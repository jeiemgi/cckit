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

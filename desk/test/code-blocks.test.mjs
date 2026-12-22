import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { renderMarkdown } from '../src/markdown.js';
import { COPY_PATH, makeDesk, sha256 } from './helpers.mjs';

const ORIGIN = 'https://desk.example.com';

async function signIn(d, role) {
  const start = await d.handler.fetch(new Request(`${ORIGIN}/login`), d.env, d.ctx);
  const target = new URL(start.headers.get('location'));
  d.issuer.nextIdToken = await d.personToken(role, { nonce: target.searchParams.get('nonce') });
  const back = await d.handler.fetch(new Request(`${ORIGIN}/auth/callback?code=abc&state=${target.searchParams.get('state')}`, {
    headers: { cookie: start.headers.getSetCookie()[0].split(';')[0] },
    redirect: 'manual',
  }), d.env, d.ctx);
  return back.headers.getSetCookie().find((c) => c.startsWith('desk_session=')).split(';')[0];
}

const unescape = (html) =>
  html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(39|x27);/g, "'").replace(/&amp;/g, '&');
// What the browser's textContent gives for each block: the text the Copy button puts on the clipboard.
// Only the highlighter's spans are removed, so any other tag inside a block fails the comparison.
const codeOf = (html) => [...html.matchAll(/<pre><code[^>]*>([\s\S]*?)<\/code><\/pre>/g)].map((m) => unescape(m[1].replace(/<span class="[a-z_ .-]*">|<\/span>/g, '')));
const fence = (lang, code) => `\`\`\`${lang}\n${code}\n\`\`\``;

test('a fence with a language colors its tokens and keeps the text exactly', () => {
  const code = '{\n  "name": "Mesa",\n\n  "on": true\n}';
  const html = renderMarkdown(fence('json', code));
  assert.ok(html.includes('<pre><code class="language-json">'));
  assert.ok(html.includes('<span class="hljs-attr">&quot;name&quot;</span>'));
  assert.deepEqual(codeOf(html), [code]);
});

test('every registered language and alias colors', () => {
  const samples = {
    bash: 'echo "hi"', sh: 'echo "hi"', shell: 'echo "hi"', console: '$ echo "hi"', js: 'const a = 1;', javascript: 'const a = 1;',
    ts: 'const a: number = 1;', typescript: 'const a = 1;', sql: 'SELECT 1 FROM t;', diff: '-a\n+b', yaml: 'a: 1', yml: 'a: 1', json: '{"a":1}',
  };
  for (const [lang, code] of Object.entries(samples)) {
    const html = renderMarkdown(fence(lang, code));
    assert.ok(html.includes('class="hljs-'), lang);
    assert.deepEqual(codeOf(html), [code], lang);
  }
});

test('an unknown, plaintext or missing language stays plain, with no auto-detection', () => {
  for (const lang of ['', 'cobol', 'plaintext', 'constructor', '__proto__']) {
    const html = renderMarkdown(fence(lang, 'const a = "1";'));
    assert.ok(!html.includes('hljs-'), lang);
    assert.deepEqual(codeOf(html), ['const a = "1";']);
  }
});

test('indentation, blank lines and Markdown inside a block are kept as written', () => {
  const code = '\n    deep **not bold** `x`\n\n\n\ttab  https://example.com  \n# no heading\n- no list\n';
  const html = renderMarkdown(fence('', code));
  assert.deepEqual(codeOf(html), [code]);
  assert.ok(!/<(strong|a|h3|ul)\b/.test(html));
});

test('HTML in a block is escaped, colored or not, and a tag cannot break out of the class', () => {
  const bad = '</code></pre><script>alert(1)</script><img src=x onerror=alert(1)>';
  for (const info of ['', 'js', 'json', 'diff', 'bash', 'x"onmouseover="y', '"><script>']) {
    const html = renderMarkdown(fence(info, bad));
    assert.ok(!html.includes('<script') && !html.includes('<img') && !html.includes('"onmouseover'), info);
    assert.deepEqual(codeOf(html), [bad], info);
  }
});

test('an unclosed fence is a block to the end; a longer fence holds a shorter one', () => {
  assert.deepEqual(codeOf(renderMarkdown('Run:\n```\none\n\ntwo')), ['one\n\ntwo']);
  assert.deepEqual(codeOf(renderMarkdown('````md\n```\nx\n```\n````')), ['```\nx\n```']);
});

test('a fence indented under a list item stays in it; after an unindented one the numbers go on', () => {
  const inside = renderMarkdown('5. Run:\n\n   ```sh\n   a\n     b\n   ```\n\n6. Then');
  assert.deepEqual(codeOf(inside), ['a\n  b']);
  assert.ok(inside.startsWith('<ol start="5"><li><p>Run:</p><div class="codeblock">'));
  assert.ok(inside.endsWith('</div></li><li>Then</li></ol>'));
  const between = renderMarkdown('5. Run:\n\n```sh\na\n```\n\n6. Then');
  assert.ok(between.startsWith('<ol start="5"><li>Run:</li></ol>'));
  assert.ok(between.endsWith('<ol start="6"><li>Then</li></ol>'));
});

test('one Copy button per block, none for inline code', () => {
  const html = renderMarkdown(`${fence('', 'a')}\n\ntext \`inline\`\n\n${fence('sql', 'select 1')}`);
  assert.equal(html.match(/<button type="button" class="copy-code" data-l-copied="Copied">Copy<\/button>/g).length, 2);
  assert.ok(html.includes('<p>text <code>inline</code></p>'));
  assert.ok(!renderMarkdown('`a` ```b```').includes('<button'));
});

test('a long block is never cut', () => {
  const code = Array.from({ length: 2000 }, (_, i) => `line ${i} ${'x'.repeat(i % 40)}`).join('\n');
  assert.deepEqual(codeOf(renderMarkdown(fence('', code))), [code]);
});

test('card bodies and answer notes show code blocks, and the page loads the copy script', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken('planner');
  const made = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'plan_draft', title: 'T', body_md: fence('js', 'const a = 1;'), options: ['ok'] },
  });
  const jar = await signIn(d, 'admin');
  const url = `${ORIGIN}/cards/${made.body.id}`;
  const view = await d.handler.fetch(new Request(url, { headers: { cookie: jar } }), d.env, d.ctx);
  const html = await view.text();
  assert.ok(html.includes('<pre><code class="language-js"><span class="hljs-keyword">const</span>'));
  assert.ok(html.includes('<script src="/static/copy.js" defer></script>'));
  const csrf = [...html.matchAll(/name="csrf" value="([^"]+)"/g)].at(-1)[1];
  const answered = await d.handler.fetch(new Request(`${url}/answer`, {
    method: 'POST',
    headers: { cookie: jar, origin: ORIGIN, 'hx-request': 'true', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf, choice: 'ok', note: fence('sql', 'select 1;') }).toString(),
  }), d.env, d.ctx);
  // Answered from the inbox, so the desk moves on; the note shows on the card.
  assert.equal(answered.status, 204);
  const after = await d.handler.fetch(new Request(url, { headers: { cookie: jar } }), d.env, d.ctx);
  assert.ok((await after.text()).includes('<pre><code class="language-sql"><span class="hljs-keyword">select</span>'));

  const script = await d.handler.fetch(new Request(`${ORIGIN}/static/copy.js`), d.env, d.ctx);
  assert.equal(script.status, 200);
  assert.equal(await script.text(), readFileSync(COPY_PATH, 'utf8'));
});

test('text colors pass 4.5:1 on the code background in both themes', () => {
  const css = readFileSync(new URL('../src/pages.js', import.meta.url), 'utf8');
  const lum = (hex) => {
    const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const themes = css.split('\n').filter((line) => line.includes('--hl-keyword:'));
  // One per daisyUI theme: the page follows data-theme, which static/theme.js sets.
  assert.equal(themes.length, 2);
  for (const line of themes) {
    const soft = lum(/--soft:(#[0-9a-f]+)/.exec(line)[1]);
    for (const [, name, hex] of line.matchAll(/--(hl-[a-z]+):(#[0-9a-f]+)/g)) {
      const ratio = (Math.max(lum(hex), soft) + 0.05) / (Math.min(lum(hex), soft) + 0.05);
      assert.ok(ratio >= 4.5, `${name} ${hex}: ${ratio.toFixed(2)}`);
    }
  }
});

test('the vendored highlight.js files match the hashes the vendor README names', () => {
  const vendor = new URL('../vendor/', import.meta.url);
  const rows = [...readFileSync(new URL('README.md', vendor), 'utf8').matchAll(/^\| `(highlight\/[^`]+)`.*`([0-9a-f]{64})`/gm)];
  assert.equal(rows.length, 10);
  for (const [, file, hash] of rows) assert.equal(sha256(readFileSync(new URL(file, vendor), 'utf8')), hash, file);
});

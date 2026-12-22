import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAISYUI_TEXT, makeDesk } from './helpers.mjs';
import { renderMarkdown } from '../src/markdown.js';
import { csrfIn, seedCard, send, signIn } from './session-helpers.mjs';

const rowsOf = (html) => [...html.matchAll(/class="row [^"]*"[^>]*><span class="tag[^"]*">[^<]*<\/span>([^<]*)</g)].map((m) => m[1]);

async function desk(cards) {
  const d = await makeDesk();
  const seeded = {};
  for (const [title, over] of cards) {
    d.clock.t += 1000;
    seeded[title] = (await seedCard(d, { title, ...over })).card;
  }
  const jar = await signIn(d, 'admin');
  const get = async (path) => (await send(d, 'GET', path, { jar })).text;
  const answer = async (card, { hx = false } = {}) => {
    const csrf = csrfIn(await get(`/cards/${card.id}`));
    return send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx, form: { csrf, choice: 'pass' } });
  };
  return { d, jar, get, answer, cards: seeded };
}

test('the inbox holds only open cards that ask for a decision; the rest stay reachable', async () => {
  const { d, get, answer, cards } = await desk([
    ['Decide', {}],
    ['No options, still a question', { kind: 'plan_draft', options: [] }],
    ['A trace note', { kind: 'trace_note' }],
    ['Probe (Ignorar)', {}],
    ['Probe (ignore)', {}],
    ['Closed', {}],
    ['Answered', {}],
  ]);
  await d.call('POST', `/api/cards/${cards.Closed.id}/close`, { token: await d.personToken('admin') });
  await answer(cards.Answered);

  assert.deepEqual(rowsOf(await get('/')).sort(), ['Decide', 'No options, still a question']);
  assert.deepEqual(rowsOf(await get('/?view=other')).sort(), ['A trace note', 'Probe (Ignorar)', 'Probe (ignore)']);
  const history = await get('/?view=history');
  assert.ok(history.includes('Answered') && history.includes('Closed'));
});

test('after an answer comes the next card of the inbox, then "Nothing to decide"', async () => {
  const { get, answer, cards } = await desk([['Oldest', {}], ['Middle', {}], ['Newest', {}], ['Noise', { kind: 'trace_note' }]]);

  const first = await answer(cards.Middle);
  assert.equal(first.status, 303);
  assert.equal(first.res.headers.get('location'), `/cards/${cards.Oldest.id}?done=1`);
  const next = await get(`/cards/${cards.Oldest.id}?done=1`);
  assert.ok(next.includes('Your answer was saved.'));

  // The last one of the list wraps to the top.
  const second = await answer(cards.Oldest, { hx: true });
  assert.equal(second.status, 204);
  assert.equal(second.res.headers.get('hx-redirect'), `/cards/${cards.Newest.id}?done=1`);
  assert.equal((await answer(cards.Newest)).res.headers.get('location'), '/?done=1');

  const empty = await get('/?done=1');
  assert.ok(empty.includes('<p class="empty nothing">Nothing to decide</p>'));
  assert.ok(empty.includes('Your answer was saved.'));
});

test('a card page shows the list beside the card, and only the list keeps itself current', async () => {
  const { d, jar, get, cards } = await desk([['One', {}], ['Two', {}]]);
  const html = await get(`/cards/${cards.One.id}`);
  assert.ok(html.includes('<main class="split at-card"><div class="pane">'));
  assert.match(html, new RegExp(`class="row [^"]*" aria-current="page" href="/cards/${cards.One.id}"`));
  assert.deepEqual(rowsOf(html), ['Two', 'One']);
  assert.ok(html.includes(`<div id="cards" hx-get="/?current=${cards.One.id}" hx-trigger="every 20s, desk-visible" data-live="20">`));
  assert.ok(!html.includes('/static/refresh.js') && !html.includes('data-l-pull'), 'no pull to reload over a draft');
  assert.ok((await get('/')).includes('<main class="split at-list">'));

  const version = /data-version="([\w-]+)"/.exec(html)[1];
  const poll = (headers) => d.handler.fetch(new Request(`https://desk.example.com/?current=${cards.One.id}&limit=20`, { headers }), d.env, d.ctx);
  const cookie = `desk_session=${jar.desk_session}`;
  assert.equal((await poll({ cookie, 'hx-request': 'true', 'x-desk-version': version })).status, 204);

  d.clock.t += 1000;
  await seedCard(d, { title: 'Three' }, 'other');
  const fresh = await poll({ cookie, 'hx-request': 'true', 'x-desk-version': version });
  const body = await fresh.text();
  assert.deepEqual(rowsOf(body), ['Three', 'Two', 'One']);
  assert.ok(!body.includes('<form') && !body.includes('<textarea'), 'the open card is not sent again');

  // Signed out: the poll must not take the person away from what they typed.
  const signedOut = await poll({ 'hx-request': 'true' });
  assert.equal(signedOut.status, 204);
  assert.equal(signedOut.headers.get('hx-redirect'), null);
});

test('daisyUI is served by the desk and the CSP opens styles to the desk only', async () => {
  const d = await makeDesk();
  const css = await send(d, 'GET', '/static/daisyui.css');
  assert.equal(css.status, 200);
  assert.equal(css.res.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(css.text, DAISYUI_TEXT);
  assert.equal([...css.text.matchAll(/daisyUI 5\.8\.3 - MIT License/g)].length, 8, 'every file keeps its header');
  const jar = await signIn(d, 'admin');
  const { res, text } = await send(d, 'GET', '/', { jar });
  assert.ok(text.includes('<link rel="stylesheet" href="/static/daisyui.css">'));
  assert.match(res.headers.get('content-security-policy'), /; style-src 'self' 'sha256-[^']+';/);
});

test('a long fenced code block renders in full, as written, with a copy button', async () => {
  const d = await makeDesk();
  const lines = Array.from({ length: 300 }, (_, i) => `  step_${i}: echo "<${i}> & done"  # **not bold** ${'x'.repeat(100)}`);
  const source = ['', ...lines, '', '```not a closing fence', 'last line'].join('\n');
  const { card } = await seedCard(d, { body_md: `Run this:\n\n\`\`\`\`sh\n${source}\n\`\`\`\`\n\nThen tell me.` });
  const jar = await signIn(d, 'admin');
  const { text } = await send(d, 'GET', `/cards/${card.id}`, { jar });
  const block = /<div class="code"><button type="button" class="btn btn-sm copy" hidden data-l-copied="Copied">Copy<\/button><pre><code>([\s\S]*?)<\/code><\/pre><\/div>/.exec(text);
  const unescaped = block[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
  assert.equal(unescaped, source);
  assert.ok(text.includes('<p>Then tell me.</p>'));
  assert.ok(text.includes('<script src="/static/copy-code.js" defer></script>'));
  const script = await send(d, 'GET', '/static/copy-code.js');
  assert.equal(script.status, 200);
  new Function(script.text);
});

test('an indented fence loses its indent, and an unclosed one keeps every line', () => {
  const code = (md) => /<pre><code>([\s\S]*?)<\/code>/.exec(renderMarkdown(md))[1];
  assert.equal(code('1. Do\n   ```\n   a\n     b\n   ```'), 'a\n  b');
  assert.equal(code('```\na\n\nb'), 'a\n\nb');
});

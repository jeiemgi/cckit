// The Board reads GitHub issues read-only and says when it is not configured or has no access.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardConfig, readBoard } from '../src/board.js';

const now = Date.parse('2026-12-27T12:00:00Z');
const issue = (n, extra = {}) => ({ number: n, title: `t${n}`, html_url: `https://github.com/o/r/issues/${n}`, labels: [{ name: 'kind:feat' }], updated_at: '2026-12-26T00:00:00Z', ...extra });

test('not configured without a repo or a token', async () => {
  const r = await readBoard({}, { now });
  assert.equal(r.configured, false);
  assert.deepEqual(r.cards, []);
  assert.equal(boardConfig({ DESK_BOARD_REPO: 'bad repo', DESK_BOARD_TOKEN: 'x' }).repo, '');
});

test('the token secret can be named by DESK_BOARD_TOKEN_SECRET', () => {
  const c = boardConfig({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN_SECRET: 'OTHER', OTHER: 'tok' });
  assert.deepEqual(c, { repo: 'o/r', token: 'tok' });
});

test('issues, pull requests and recently closed issues land in their columns', async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push([url, init.headers.authorization]);
    const body = url.includes('state=open')
      ? [issue(1), issue(2, { pull_request: {} })]
      : [issue(3, { closed_at: '2026-12-25T00:00:00Z' }), issue(4, { pull_request: {}, closed_at: '2026-12-25T00:00:00Z' })];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const r = await readBoard({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok' }, { fetcher, now });
  assert.equal(r.configured, true);
  assert.deepEqual(r.cards.map((c) => [c.id, c.column, c.kind]), [[1, 'open', 'issue'], [2, 'review', 'pr'], [3, 'done', 'issue']]);
  assert.ok(calls.every(([u, a]) => u.startsWith('https://api.github.com/repos/o/r/issues?') && a === 'Bearer tok'));
});

test('a refused token reads as no_access, not as an empty board', async () => {
  const fetcher = async () => new Response('{}', { status: 401 });
  const r = await readBoard({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok' }, { fetcher, now });
  assert.equal(r.error, 'no_access');
});

test('the built app loads every chunk and its stylesheet from /static/, where the Worker serves them', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../static/app.js', import.meta.url), 'utf8');
  // Vite's preload helper prefixes each dependency with the build base; '/' asked for /app-board.css (404).
  assert.match(app, /return`\/static\/`\+e/);
  assert.doesNotMatch(app, /return`\/`\+e/);
});

// The Board reads GitHub issues read-only and says when it is not configured or has no access.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardConfig, boardStages, clearBoardCache, readBoard } from '../src/board.js';

const now = Date.parse('2026-12-27T12:00:00Z');
const issue = (n, extra = {}) => ({ number: n, title: `t${n}`, html_url: `https://github.com/o/r/issues/${n}`, labels: [{ name: 'kind:feat' }], updated_at: '2026-12-26T00:00:00Z', ...extra });

test('not configured without a repo or a token', async () => {
  const r = await readBoard({}, { now });
  assert.equal(r.configured, false);
  assert.ok(r.columns.every((c) => c.cards.length === 0));
  assert.equal(boardConfig({ DESK_BOARD_REPO: 'bad repo', DESK_BOARD_TOKEN: 'x' }).repo, '');
});

test('the token secret can be named by DESK_BOARD_TOKEN_SECRET', () => {
  const c = boardConfig({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN_SECRET: 'OTHER', OTHER: 'tok' });
  assert.deepEqual(c, { repo: 'o/r', token: 'tok', app: null });
});

const found = (items, total = items.length) => new Response(JSON.stringify({ total_count: total, items }), { status: 200, headers: { etag: '"e1"' } });

test('with no stage list: open issues, open pull requests and recently closed issues, one search each', async () => {
  clearBoardCache();
  const calls = [];
  const fetcher = async (url, init) => {
    const q = new URL(url).searchParams.get('q');
    calls.push([q, init.headers.authorization]);
    if (q.includes('is:pr')) return found([issue(2, { pull_request: {} })]);
    if (q.includes('is:closed')) return found([issue(3, { closed_at: '2026-12-25T00:00:00Z' })]);
    return found([issue(1)]);
  };
  const r = await readBoard({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok' }, { fetcher, now });
  assert.equal(r.configured, true);
  assert.deepEqual(r.columns.map((c) => [c.id, c.cards.map((x) => [x.id, x.kind])]), [['open', [[1, 'issue']]], ['review', [[2, 'pr']]], ['done', [[3, 'issue']]]]);
  assert.deepEqual(calls.map(([q]) => q), ['repo:o/r is:issue is:open', 'repo:o/r is:pr is:open', 'repo:o/r is:issue is:closed closed:>=2026-12-13']);
  assert.ok(calls.every(([, a]) => a === 'Bearer tok'));
});

test('DESK_BOARD_STAGES sets the columns; bad entries are dropped and a bad list falls back', () => {
  const stages = boardStages({ DESK_BOARD_STAGES: JSON.stringify([
    { id: 'decide', title: 'Decidir', query: 'is:open label:needs-decision' },
    { id: 'bad id', title: 'x', query: 'y' },
    { id: 'ready', title: 'Listo' },
    { id: 'decide', title: 'Twice', query: 'z' },
    { id: 'ready', title: 'Listo', query: 'is:open label:roadmap:next' },
  ]) }, now);
  assert.deepEqual(stages.map((s) => s.id), ['decide', 'ready']);
  assert.deepEqual(boardStages({ DESK_BOARD_STAGES: 'not json' }, now).map((s) => s.id), ['open', 'review', 'done']);
  assert.deepEqual(boardStages({ DESK_BOARD_STAGES: '[]' }, now).map((s) => s.id), ['open', 'review', 'done']);
});

test('a column reads 25 at a time and says when there is more; a page beyond is asked by stage', async () => {
  clearBoardCache();
  const asked = [];
  const fetcher = async (url) => {
    const p = new URL(url).searchParams;
    asked.push([p.get('q'), p.get('page'), p.get('per_page')]);
    const page = Number(p.get('page'));
    return found(Array.from({ length: page === 1 ? 25 : 5 }, (_, i) => issue((page - 1) * 25 + i + 1)), 30);
  };
  const env = { DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok', DESK_BOARD_STAGES: JSON.stringify([{ id: 'ready', title: 'Listo', query: 'is:open label:roadmap:next' }]) };
  const first = await readBoard(env, { fetcher, now });
  assert.deepEqual([first.columns[0].total, first.columns[0].cards.length, first.columns[0].has_more], [30, 25, true]);
  const second = await readBoard(env, { fetcher, now, stage: 'ready', page: '2' });
  assert.deepEqual([second.column.page, second.column.cards.length, second.column.has_more, second.column.cards[0].id], [2, 5, false, 26]);
  assert.deepEqual(asked, [['repo:o/r is:open label:roadmap:next', '1', '25'], ['repo:o/r is:open label:roadmap:next', '2', '25']]);
  assert.equal((await readBoard(env, { fetcher, now, stage: 'nope' })).error, 'no_stage');
});

test('a column page is kept 5 minutes, then asked again with its ETag; a 304 keeps it', async () => {
  clearBoardCache();
  const seen = [];
  let n = 0;
  const fetcher = async (url, init) => {
    seen.push(init.headers['if-none-match'] || '');
    n += 1;
    return n === 1 ? found([issue(1)]) : new Response(null, { status: 304 });
  };
  const env = { DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok', DESK_BOARD_STAGES: JSON.stringify([{ id: 'a', title: 'A', query: 'is:open' }]) };
  await readBoard(env, { fetcher, now });
  await readBoard(env, { fetcher, now: now + 60000 });
  assert.equal(seen.length, 1, 'within 5 minutes GitHub is not asked');
  const later = await readBoard(env, { fetcher, now: now + 6 * 60000 });
  assert.deepEqual(seen, ['', '"e1"']);
  assert.deepEqual(later.columns[0].cards.map((c) => c.id), [1]);
});

test('a refused token reads as no_access, not as an empty board', async () => {
  clearBoardCache();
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

test('with an app id and key the Board reads as the GitHub App, and reuses its installation token', async () => {
  const { generateKeyPairSync, createPublicKey, verify } = await import('node:crypto');
  const { clearInstallationTokens } = await import('../src/github-app.js');
  clearInstallationTokens();
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  // GitHub hands out PKCS#1 ("BEGIN RSA PRIVATE KEY").
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const pub = createPublicKey(privateKey);
  const calls = [];
  const fetcher = async (url, init) => {
    const auth = init.headers.authorization.replace('Bearer ', '');
    calls.push([init.method || 'GET', url.replace('https://api.github.com', ''), auth]);
    if (url.endsWith('/repos/o/r/installation')) return new Response(JSON.stringify({ id: 77 }), { status: 200 });
    if (url.endsWith('/app/installations/77/access_tokens')) return new Response(JSON.stringify({ token: 'inst-tok', expires_at: new Date(now + 3600000).toISOString() }), { status: 201 });
    return found([issue(1)]);
  };
  clearBoardCache();
  const env = { DESK_BOARD_REPO: 'o/r', DESK_BOARD_APP_ID: '123', DESK_BOARD_APP_KEY: pem, DESK_BOARD_TOKEN: 'old' };
  const r = await readBoard(env, { fetcher, now });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.columns[0].cards.map((c) => c.id), [1]);
  const [jwtCall, tokCall, ...reads] = calls;
  assert.deepEqual([jwtCall[0], jwtCall[1]], ['GET', '/repos/o/r/installation']);
  assert.deepEqual([tokCall[0], tokCall[1]], ['POST', '/app/installations/77/access_tokens']);
  const [h, c, s] = jwtCall[2].split('.');
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).iss, '123');
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), pub, Buffer.from(s, 'base64url')), 'the JWT verifies with the app public key');
  assert.ok(reads.every((x) => x[2] === 'inst-tok'), 'issues are read with the installation token, not the old one');
  calls.length = 0;
  await readBoard(env, { fetcher, now: now + 60000 });
  assert.ok(calls.every((x) => !x[1].includes('installation')), 'a second read reuses the cached token');
});

test('an app GitHub refuses reads as no access', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { clearInstallationTokens } = await import('../src/github-app.js');
  clearInstallationTokens();
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const fetcher = async () => new Response('{}', { status: 404 });
  const r = await readBoard({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_APP_ID: '9', DESK_BOARD_APP_KEY: pem }, { fetcher, now });
  assert.equal(r.error, 'no_access');
});

test('a refused search carries GitHub\'s reason in detail', async () => {
  clearBoardCache();
  const fetcher = async () => new Response(JSON.stringify({ message: 'Validation Failed' }), { status: 422 });
  const r = await readBoard({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok' }, { fetcher, now });
  assert.equal(r.error, 'no_access');
  assert.equal(r.detail, 'GitHub 422: Validation Failed');
});

test('detail lists the reasons GitHub gives under errors', async () => {
  clearBoardCache();
  const body = { message: 'Validation Failed', errors: [{ message: 'The listed users cannot be searched' }, { code: 'invalid' }] };
  const fetcher = async () => new Response(JSON.stringify(body), { status: 422 });
  const r = await readBoard({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok' }, { fetcher, now });
  assert.equal(r.detail, 'GitHub 422: Validation Failed · The listed users cannot be searched · invalid');
});

test('a refused search names the permissions the app token holds and the ones GitHub asks for', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { clearInstallationTokens } = await import('../src/github-app.js');
  clearInstallationTokens();
  clearBoardCache();
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const fetcher = async (url) => {
    if (url.endsWith('/repos/o/r/installation')) return new Response(JSON.stringify({ id: 77 }), { status: 200 });
    if (url.endsWith('/access_tokens')) {
      return new Response(JSON.stringify({ token: 't', expires_at: new Date(now + 3600000).toISOString(), permissions: { pull_requests: 'write', metadata: 'read' } }), { status: 201 });
    }
    return new Response(JSON.stringify({ message: 'Validation Failed' }), { status: 422, headers: { 'x-accepted-github-permissions': 'issues=read' } });
  };
  const r = await readBoard({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_APP_ID: '9', DESK_BOARD_APP_KEY: pem }, { fetcher, now });
  assert.equal(r.detail, 'GitHub 422: Validation Failed · needs issues=read · token holds metadata:read, pull_requests:write');
});

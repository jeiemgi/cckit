// Ambientes reads each environment branch from GitHub: real PR addresses, paging, what has not reached the next branch.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENV_PAGE, clearEnvironmentCache, environmentList, prOf, readEnvironments } from '../src/environments.js';

const now = Date.parse('2026-12-31T01:00:00Z');
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
const commit = (subject, parents = 1, login = 'dev') => ({
  commit: { message: `${subject}\n\nbody`, committer: { date: '2026-12-30T00:00:00Z' }, author: { name: 'Dev' } },
  author: { login },
  parents: Array.from({ length: parents }, () => ({})),
});

test('a squash subject gives the PR number and a clean title', () => {
  assert.deepEqual(prOf('fix: Raise Meta purchase match quality [#6802] (#6808)'), { pr: 6808, title: 'Raise Meta purchase match quality' });
  assert.deepEqual(prOf('Change a payment seller in its own cell (#6824)'), { pr: 6824, title: 'Change a payment seller in its own cell' });
  assert.equal(prOf('Merge pull request #6814 from o/develop'), null);
});

test('the environment list defaults to develop and main; a bad list falls back', () => {
  assert.deepEqual(environmentList({}).map((e) => e.branch), ['develop', 'main']);
  assert.deepEqual(environmentList({ DESK_ENVIRONMENTS: 'nope' }).map((e) => e.branch), ['develop', 'main']);
  assert.deepEqual(environmentList({ DESK_ENVIRONMENTS: JSON.stringify([{ branch: 'develop' }, { branch: 'bad branch' }, { branch: 'release/1.x', label: 'R' }]) }).map((e) => e.branch), ['develop', 'release/1.x']);
});

test('not configured without a repo or a key', async () => {
  assert.equal((await readEnvironments({}, { now })).configured, false);
});

function fake(calls) {
  return async (url) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    if (u.pathname === '/repos/o/r/branches/staging') return new Response('{}', { status: 404 });
    if (u.pathname.startsWith('/repos/o/r/branches/')) return ok({ commit: { sha: 'abcdef1234', commit: { committer: { date: '2026-12-31T00:00:00Z' } } } });
    if (u.pathname === '/repos/o/r/compare/main...develop') return ok({ commits: [commit('feat: New thing [#10] (#11)')] });
    if (u.pathname === '/repos/o/r/commits') {
      const page = Number(u.searchParams.get('page'));
      if (u.searchParams.get('sha') === 'develop') {
        const list = Array.from({ length: ENV_PAGE }, (_, i) => commit(`fix: Item ${page}-${i} (#${1000 - (page - 1) * ENV_PAGE - i})`));
        return ok(page === 1 ? [commit('feat: New thing [#10] (#11)'), ...list.slice(1)] : list.slice(0, 3));
      }
      return ok([commit('Merge pull request #12 from o/develop', 2), commit('fix: Old fix (#9)')]);
    }
    return new Response('{}', { status: 500 });
  };
}

test('each branch lists its PRs with their own GitHub address, newest first, and what the next branch lacks', async () => {
  clearEnvironmentCache();
  const calls = [];
  const env = { DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok', DESK_ENVIRONMENTS: JSON.stringify([{ branch: 'develop', label: 'Desarrollo' }, { branch: 'staging' }, { branch: 'main', label: 'Producción' }]) };
  const r = await readEnvironments(env, { fetcher: fake(calls), now });
  assert.deepEqual(r.environments.map((e) => e.branch), ['develop', 'main'], 'a branch the repo lacks is left out');
  const [dev, main] = r.environments;
  assert.equal(dev.prs[0].url, 'https://github.com/o/r/pull/11');
  assert.equal(dev.prs[0].title, 'New thing');
  assert.equal(dev.sha, 'abcdef1');
  assert.equal(dev.next, 'main');
  assert.deepEqual(dev.waiting, [11]);
  assert.equal(main.next, null);
  assert.equal(dev.has_more, true);
  assert.equal(main.has_more, false);
  assert.deepEqual(main.prs.map((p) => p.pr), [9], 'merge commits are skipped');
  assert.ok(dev.prs.every((p) => p.url === `https://github.com/o/r/pull/${p.pr}`));
});

test('«Ver más» reads the next page of one branch', async () => {
  clearEnvironmentCache();
  const calls = [];
  const env = { DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok' };
  const r = await readEnvironments(env, { fetcher: fake(calls), now, branch: 'develop', page: 2 });
  assert.equal(r.environment.page, 2);
  assert.equal(r.environment.prs.length, 3);
  assert.equal(r.environment.has_more, false);
  assert.equal(r.environment.waiting, undefined);
  assert.equal((await readEnvironments(env, { fetcher: fake(calls), now, branch: 'nope' })).error, 'no_branch');
});

test('a GitHub refusal reads as no_access', async () => {
  clearEnvironmentCache();
  const r = await readEnvironments({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_TOKEN: 'tok' }, { fetcher: async () => new Response('{}', { status: 403 }), now });
  assert.equal(r.error, 'no_access');
});

test('an app refused on branches falls back to the token, which reads them', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { clearInstallationTokens } = await import('../src/github-app.js');
  clearInstallationTokens();
  clearEnvironmentCache();
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const calls = [];
  const inner = fake(calls);
  const fetcher = async (url, init) => {
    const auth = init?.headers?.authorization || '';
    if (url.endsWith('/repos/o/r/installation')) return ok({ id: 77 });
    if (url.endsWith('/app/installations/77/access_tokens')) return new Response(JSON.stringify({ token: 'inst-tok', expires_at: new Date(now + 3600000).toISOString() }), { status: 201 });
    if (auth === 'Bearer inst-tok') return new Response('{"message":"Resource not accessible by integration"}', { status: 403 });
    return inner(url, init);
  };
  const env = { DESK_BOARD_REPO: 'o/r', DESK_BOARD_APP_ID: '123', DESK_BOARD_APP_KEY: pem, DESK_BOARD_TOKEN: 'tok' };
  const r = await readEnvironments(env, { fetcher, now });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.environments.map((e) => e.branch), ['develop', 'main']);
});

test('an app refused with no token set reports no access', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { clearInstallationTokens } = await import('../src/github-app.js');
  clearInstallationTokens();
  clearEnvironmentCache();
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const fetcher = async (url) => {
    if (url.endsWith('/repos/o/r/installation')) return ok({ id: 77 });
    if (url.endsWith('/access_tokens')) return new Response(JSON.stringify({ token: 'inst-tok', expires_at: new Date(now + 3600000).toISOString() }), { status: 201 });
    return new Response('{}', { status: 403 });
  };
  const r = await readEnvironments({ DESK_BOARD_REPO: 'o/r', DESK_BOARD_APP_ID: '123', DESK_BOARD_APP_KEY: pem }, { fetcher, now });
  assert.equal(r.error, 'no_access');
});

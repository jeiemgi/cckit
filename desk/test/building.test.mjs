// The "Being built" view: open pull requests read from a stubbed GitHub API, never written to.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { checksState, clearBuildingCache, issuesOf, tokenFor } from '../src/github.js';
import { makeDesk } from './helpers.mjs';

const ORIGIN = 'https://desk.example.com';
const API = 'https://api.github.com';

const cookiesOf = (res) =>
  Object.fromEntries(res.headers.getSetCookie().map((c) => [c.split('=')[0], c.split(';')[0].slice(c.indexOf('=') + 1)]));

async function page(d, path, jar) {
  const headers = jar ? { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') } : {};
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { headers, redirect: 'manual' }), d.env, d.ctx);
  return { res, status: res.status, text: await res.text(), cookies: cookiesOf(res) };
}

async function signIn(d, role) {
  const start = await page(d, '/login');
  const target = new URL(start.res.headers.get('location'));
  d.issuer.nextIdToken = await d.personToken(role, { nonce: target.searchParams.get('nonce') });
  const back = await page(d, `/auth/callback?code=abc&state=${target.searchParams.get('state')}`, { desk_login: start.cookies.desk_login });
  return { desk_session: back.cookies.desk_session };
}

const pr = (over) => ({
  number: 1, title: 'A change', html_url: 'https://github.com/acme/app/pull/1', draft: false,
  user: { login: 'bot' }, updated_at: '2026-12-01T10:00:00Z', body: '', head: { sha: 'sha1', ref: 'feat/1-a' }, ...over,
});

// A GitHub stub: routes are `path -> body` or `path -> status number`; every request is recorded.
function github(routes) {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push({ url, method: init?.method ?? 'GET', auth: init?.headers?.authorization ?? null });
    const path = url.slice(API.length);
    const hit = routes[path];
    if (hit === undefined) return new Response('{"message":"Not Found"}', { status: 404 });
    if (typeof hit === 'number') return new Response('{}', { status: hit });
    return new Response(JSON.stringify(hit), { status: 200 });
  };
  return { seen, fetch };
}

// A request to the GitHub API host, compared by parsed host rather than by string prefix.
const toGitHub = (c) => new URL(c.url).host === 'api.github.com';

const PULLS = '/pulls?state=open&sort=updated&direction=desc&per_page=30';

beforeEach(() => clearBuildingCache());

test('closing keywords name the issue, else the branch number does', () => {
  assert.deepEqual(issuesOf({ body: 'Closes #12\nfixes: #13 and resolves #12', head: { ref: 'feat/99-x' } }), [12, 13]);
  assert.deepEqual(issuesOf({ body: 'No link', head: { ref: 'fix/42-thing' } }), [42]);
  assert.deepEqual(issuesOf({ body: null, head: { ref: 'claude/thread-x' } }), []);
});

test('one checks state out of check runs and commit statuses', () => {
  assert.equal(checksState([], []).state, 'none');
  assert.equal(checksState([{ name: 'a', status: 'completed', conclusion: 'success' }], []).state, 'passing');
  assert.equal(checksState([{ name: 'a', status: 'completed', conclusion: 'skipped' }], [{ state: 'pending', context: 'ci' }]).state, 'pending');
  const bad = checksState([{ name: 'a', status: 'in_progress' }, { name: 'lint', status: 'completed', conclusion: 'failure' }], [{ state: 'error', context: 'ci/build' }]);
  assert.equal(bad.state, 'failing');
  assert.deepEqual(bad.failed, ['lint', 'ci/build']);
});

test('a per-owner token wins over the shared one', () => {
  const env = { GITHUB_TOKEN: 'shared', GITHUB_TOKEN_ACME_CO: 'acme' };
  assert.equal(tokenFor(env, 'acme-co'), 'acme');
  assert.equal(tokenFor(env, 'other'), 'shared');
  assert.equal(tokenFor({}, 'x'), '');
});

test('without GITHUB_REPOS there is no tab and /building is 404', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'trainer');
  const list = await page(d, '/', jar);
  assert.equal(list.text.includes('/building'), false);
  assert.equal((await page(d, '/building', jar)).status, 404);
});

test('/building lists open pull requests with their issue and checks, read only', async () => {
  const gh = github({
    [`/repos/acme/app${PULLS}`]: [
      pr({ number: 7, title: 'Add export', html_url: 'https://github.com/acme/app/pull/7', body: 'Closes #5', head: { sha: 's7', ref: 'feat/5-export' }, updated_at: '2026-12-01T11:00:00Z' }),
      pr({ number: 8, title: 'Try a thing', html_url: 'https://github.com/acme/app/pull/8', draft: true, head: { sha: 's8', ref: 'spike/6-thing' } }),
    ],
    '/repos/acme/app/commits/s7/check-runs?per_page=100': { check_runs: [{ name: 'test', status: 'completed', conclusion: 'failure' }] },
    '/repos/acme/app/commits/s7/status?per_page=100': { statuses: [{ state: 'success', context: 'ci/build' }] },
    '/repos/acme/app/commits/s8/check-runs?per_page=100': { check_runs: [] },
    '/repos/acme/app/commits/s8/status?per_page=100': { statuses: [{ state: 'pending', context: 'ci/build' }] },
    // A fine-grained token cannot read check runs on a private repository: Actions runs stand in.
    [`/repos/acme/private${PULLS}`]: [pr({ number: 3, title: 'Fix login', html_url: 'https://github.com/acme/private/pull/3', head: { sha: 'p3', ref: 'fix/2-login' }, updated_at: '2026-12-01T09:00:00Z' })],
    '/repos/acme/private/commits/p3/check-runs?per_page=100': 403,
    '/repos/acme/private/actions/runs?head_sha=p3&per_page=100': {
      workflow_runs: [{ name: 'test', status: 'completed', conclusion: 'success' }, { name: 'test', status: 'completed', conclusion: 'failure' }],
    },
    '/repos/acme/private/commits/p3/status?per_page=100': { statuses: [] },
    [`/repos/other/gone${PULLS}`]: 401,
  });
  const d = await makeDesk({ callbackFetch: gh.fetch });
  Object.assign(d.env, { GITHUB_REPOS: 'acme/app, acme/private other/gone bad repo/x/y', GITHUB_TOKEN: 'tok-shared', GITHUB_TOKEN_OTHER: 'tok-other' });
  const jar = await signIn(d, 'trainer');

  const res = await page(d, '/building', jar);
  assert.equal(res.status, 200);
  const t = res.text;
  assert.ok(t.includes('<a href="/building" aria-current="page">Being built</a>'));
  assert.ok(t.includes('<nav class="tabbar" aria-label="Which cards"><a href="/">Waiting</a><a href="/building" aria-current="page">Being built</a><a href="/?view=history">History</a></nav>'));
  assert.ok(t.includes('<script src="/static/refresh.js" defer></script>') && t.includes('id="building" data-l-pull="Pull to refresh"'));
  // Newest update first: PR 7, PR 8, then PR 3.
  assert.ok(t.indexOf('Add export') < t.indexOf('Try a thing') && t.indexOf('Try a thing') < t.indexOf('Fix login'));
  assert.ok(t.includes('<span class="tag c-failing">Checks fail</span>Add export<span class="failed">Failed: test</span>'));
  assert.ok(t.includes('<a href="https://github.com/acme/app/issues/5">Issue #5</a>'));
  assert.ok(t.includes('<a href="https://github.com/acme/app/pull/7">PR 7</a>'));
  assert.ok(t.includes('<span class="tag c-draft">Draft</span><span class="tag c-pending">Checks running</span>Try a thing'));
  assert.ok(t.includes('<a href="https://github.com/acme/app/issues/6">Issue #6</a>'), 'branch number links the issue');
  assert.ok(t.includes('<span class="tag c-passing">Checks pass</span>Fix login'), 'the newest Actions run of a workflow counts');
  assert.ok(t.includes('Could not read other/gone (HTTP 401). Check the token.'));

  const githubCalls = gh.seen.filter(toGitHub);
  assert.ok(githubCalls.every((c) => c.method === 'GET'), 'nothing is written to GitHub');
  assert.ok(githubCalls.filter((c) => c.url.includes('/other/')).every((c) => c.auth === 'Bearer tok-other'));
  assert.ok(githubCalls.filter((c) => c.url.includes('/acme/')).every((c) => c.auth === 'Bearer tok-shared'));
  assert.equal(githubCalls.some((c) => c.url.includes('bad')), false, 'a malformed entry is ignored');

  // Within a minute the same read is served from memory; after it, GitHub is read again.
  const before = githubCalls.length;
  await page(d, '/building', jar);
  assert.equal(gh.seen.filter(toGitHub).length, before);
  d.clock.t += 61 * 1000;
  await page(d, '/building', jar);
  assert.ok(gh.seen.filter(toGitHub).length > before);

  // The other pages carry the third tab too.
  const list = await page(d, '/', jar);
  assert.ok(list.text.includes('<nav class="tabbar" aria-label="Which cards"><a href="/" aria-current="page">Waiting</a><a href="/building">Being built</a><a href="/?view=history">History</a></nav>'));
});

test('/building needs a session and a role that may read', async () => {
  const d = await makeDesk({ callbackFetch: github({}).fetch });
  d.env.GITHUB_REPOS = 'acme/app';
  const anon = await page(d, '/building');
  assert.equal(anon.status, 302);
  assert.equal(anon.res.headers.get('location'), '/login');
  const support = await page(d, '/building', await signIn(d, 'support'));
  assert.equal(support.status, 403);
});

test('no pull requests says so', async () => {
  const d = await makeDesk({ callbackFetch: github({ [`/repos/acme/app${PULLS}`]: [] }).fetch });
  d.env.GITHUB_REPOS = 'acme/app';
  const res = await page(d, '/building', await signIn(d, 'trainer'));
  assert.ok(res.text.includes('No open pull requests.'));
});

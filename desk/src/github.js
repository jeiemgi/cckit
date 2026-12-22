// What is being built: the open pull requests of the repositories the desk is configured to read, each
// with the issue it closes and the state of its checks. Read from the GitHub REST API on demand, never
// written to and never stored; the desk names no repository itself.
//
// Settings (see README, "Being built"):
//   GITHUB_REPOS          variable, "owner/name" entries separated by commas or spaces
//   GITHUB_TOKEN          secret, a read-only token for every listed repository
//   GITHUB_TOKEN_<OWNER>  secret, optional, used instead for that owner's repositories (a fine-grained
//                         token covers one owner only). <OWNER> is the owner upper-cased, with every
//                         character other than A-Z and 0-9 turned into _.

const API = 'https://api.github.com';
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const MAX_REPOS = 10;
const PER_REPO = 30;
const CACHE_MS = 60 * 1000;
// Check conclusions that mean the pull request is not ready; anything else completed counts as passing.
const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/gi;
const BRANCH_ISSUE = /^[a-z]+\/(\d+)-/;

let cache = null;
export const clearBuildingCache = () => {
  cache = null;
};

export function buildingRepos(env) {
  const raw = String(env.GITHUB_REPOS ?? '').trim();
  if (!raw) return [];
  const repos = [...new Set(raw.split(/[\s,]+/).filter(Boolean))];
  return repos.filter((r) => REPO.test(r)).slice(0, MAX_REPOS);
}

export const buildingEnabled = (env) => buildingRepos(env).length > 0;

export function tokenFor(env, owner) {
  const key = `GITHUB_TOKEN_${owner.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  return env[key] || env.GITHUB_TOKEN || '';
}

class GitHubError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function gh(deps, token, path) {
  const headers = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'review-desk',
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await deps.fetch(`${API}${path}`, { headers });
  if (!res.ok) throw new GitHubError(res.status);
  return res.json();
}

// The issue numbers a pull request closes: closing keywords in its body, else the number in a
// `<kind>/<N>-<slug>` branch name.
export function issuesOf(pr) {
  const found = new Set();
  for (const m of String(pr.body ?? '').matchAll(CLOSES)) found.add(Number(m[1]));
  if (found.size === 0) {
    const m = BRANCH_ISSUE.exec(String(pr.head?.ref ?? ''));
    if (m) found.add(Number(m[1]));
  }
  return [...found];
}

// One state for a commit out of its check runs and its commit statuses (CI may report either way).
export function checksState(runs, statuses) {
  const failed = [];
  let pending = 0;
  let passed = 0;
  for (const r of runs) {
    if (r.status !== 'completed') pending += 1;
    else if (FAILED.has(r.conclusion)) failed.push(r.name);
    else passed += 1;
  }
  for (const s of statuses) {
    if (s.state === 'pending') pending += 1;
    else if (s.state === 'failure' || s.state === 'error') failed.push(s.context);
    else passed += 1;
  }
  const state = failed.length ? 'failing' : pending ? 'pending' : passed ? 'passing' : 'none';
  return { state, failed, pending, passed };
}

// Check runs first. A fine-grained token cannot call the Checks API on a private repository (a gap GitHub
// documents), so when that read is refused the commit's GitHub Actions runs stand in for its check runs.
// Commit statuses (what most outside CI services post) are read either way. A part that cannot be read
// is left out; only when none can is the state `unknown`.
async function runsFor(deps, token, repo, sha) {
  try {
    return (await gh(deps, token, `/repos/${repo}/commits/${sha}/check-runs?per_page=100`)).check_runs ?? [];
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
  }
  try {
    const { workflow_runs: runs = [] } = await gh(deps, token, `/repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`);
    // Newest first; a re-run supersedes the earlier run of the same workflow.
    const latest = new Map();
    for (const r of runs) if (!latest.has(r.name)) latest.set(r.name, { name: r.name, status: r.status, conclusion: r.conclusion });
    return [...latest.values()];
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    return null;
  }
}

async function statusesFor(deps, token, repo, sha) {
  try {
    return (await gh(deps, token, `/repos/${repo}/commits/${sha}/status?per_page=100`)).statuses ?? [];
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    return null;
  }
}

async function checksFor(deps, token, repo, sha) {
  const [runs, statuses] = await Promise.all([runsFor(deps, token, repo, sha), statusesFor(deps, token, repo, sha)]);
  if (runs === null && statuses === null) return { state: 'unknown', failed: [], pending: 0, passed: 0 };
  return checksState(runs ?? [], statuses ?? []);
}

async function readRepo(env, deps, repo) {
  const token = tokenFor(env, repo.split('/')[0]);
  const pulls = await gh(deps, token, `/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=${PER_REPO}`);
  return Promise.all(
    pulls.map(async (pr) => ({
      repo,
      number: pr.number,
      title: pr.title,
      url: pr.html_url,
      draft: pr.draft === true,
      author: pr.user?.login ?? '',
      updated_at: pr.updated_at,
      issues: issuesOf(pr).map((n) => ({ number: n, url: `https://github.com/${repo}/issues/${n}` })),
      checks: await checksFor(deps, token, repo, pr.head.sha),
    })),
  );
}

// Every open pull request of every configured repository, newest update first, plus the repositories
// that could not be read. Cached for a minute per Worker instance, so a refresh storm costs one read.
export async function readBuilding(env, deps) {
  const repos = buildingRepos(env);
  const key = repos.join(',');
  const now = deps.now().getTime();
  if (cache && cache.key === key && now - cache.at < CACHE_MS) return cache.data;
  const items = [];
  const errors = [];
  await Promise.all(
    repos.map(async (repo) => {
      try {
        items.push(...(await readRepo(env, deps, repo)));
      } catch (e) {
        if (!(e instanceof GitHubError)) throw e;
        errors.push({ repo, status: e.status });
      }
    }),
  );
  items.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || a.repo.localeCompare(b.repo) || b.number - a.number);
  errors.sort((a, b) => a.repo.localeCompare(b.repo));
  const data = { items, errors, read_at: new Date(now).toISOString() };
  cache = { key, at: now, data };
  return data;
}

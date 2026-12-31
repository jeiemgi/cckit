// Ambientes: what each environment branch runs, read live from GitHub through the Board's access
// (src/board.js boardConfig: the GitHub App, else the token). DESK_ENVIRONMENTS is a JSON list of
// {branch, label}, oldest stage first; without it the desk shows `develop` (Desarrollo) and `main`
// (Producción). A branch with no merged PR is left out.
//
// A branch's rows are the pull requests merged into it, newest first, PAGE at a time, each with its own
// GitHub address. They come from the pulls API, which needs only Pull requests: read; the branch and
// commit endpoints need Contents: read, which the Board's GitHub App does not have. `waiting` lists the
// PRs merged into a branch after the newest PR merged into the next branch: not there yet.
import { boardConfig } from './board.js';
import { installationToken } from './github-app.js';

const API = 'https://api.github.com';
export const ENV_PAGE = 20;
const CACHE_MS = 2 * 60 * 1000;
const DEFAULT = [{ branch: 'develop', label: 'Desarrollo' }, { branch: 'main', label: 'Producción' }];

export function environmentList(env) {
  let list;
  try { list = JSON.parse(String(env.DESK_ENVIRONMENTS || '')); } catch { list = null; }
  if (!Array.isArray(list)) return DEFAULT;
  const ok = list
    .filter((e) => e && /^[\w./-]{1,100}$/.test(String(e.branch || '')))
    .map((e) => ({ branch: String(e.branch), label: String(e.label || e.branch).trim().slice(0, 40) }))
    .slice(0, 6);
  return ok.length ? ok : DEFAULT;
}

const cache = new Map();
export function clearEnvironmentCache() { cache.clear(); }

async function get(fetcher, token, path, now) {
  const hit = cache.get(path);
  if (hit && now - hit.at < CACHE_MS) return hit.body;
  const res = await fetcher(`${API}${path}`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'review-desk', 'x-github-api-version': '2022-11-28' },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const err = new Error(`github ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const body = await res.json();
  cache.set(path, { at: now, body });
  return body;
}

// "fix: Raise Meta match quality [#6802] (#6808)" -> {pr: 6808, title: 'Raise Meta match quality'}.
export function prOf(subject) {
  const m = /\(#(\d+)\)\s*$/.exec(subject);
  if (!m) return null;
  const title = subject.slice(0, m.index).replace(/\s*\[[^\]]*\]\s*$/, '').replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '').trim();
  return { pr: Number(m[1]), title };
}

// Closed PRs into `branch`, most recently updated first; only the merged ones become rows.
async function merged(fetcher, token, repo, branch, page, now) {
  const list = await get(fetcher, token, `/repos/${repo}/pulls?state=closed&base=${encodeURIComponent(branch)}&sort=updated&direction=desc&per_page=${ENV_PAGE}&page=${page}`, now);
  return { more: (list || []).length === ENV_PAGE, prs: (list || []).filter((p) => p.merged_at) };
}

function row(repo, p) {
  const title = String(p.title || '').replace(/\s*\[[^\]]*\]\s*$/, '').replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '').trim();
  return { pr: p.number, title, url: `https://github.com/${repo}/pull/${p.number}`, author: p.user?.login || '', at: p.merged_at };
}

const newest = (prs) => prs.reduce((m, p) => (p.merged_at > m ? p.merged_at : m), '');

async function one(fetcher, token, repo, e, first, next, page, now) {
  const got = page === 1 ? first : await merged(fetcher, token, repo, e.branch, page, now);
  const prs = got.prs.slice().sort((x, y) => (x.merged_at < y.merged_at ? 1 : -1));
  let waiting;
  if (page === 1) {
    const cut = next ? newest(next.prs) : '';
    waiting = next ? prs.filter((p) => p.merged_at > cut).map((p) => p.number) : [];
  }
  return {
    branch: e.branch,
    label: e.label,
    sha: String(prs[0]?.merge_commit_sha || '').slice(0, 7),
    at: prs[0]?.merged_at || null,
    url: `https://github.com/${repo}/tree/${encodeURIComponent(e.branch)}`,
    next: next ? next.e.branch : null,
    ...(waiting ? { waiting } : {}),
    page,
    has_more: got.more,
    prs: prs.map((p) => row(repo, p)),
  };
}

// The configured branches with at least one merged PR, each with its first page, in order.
async function existing(fetcher, token, repo, list, now) {
  const firsts = await Promise.all(list.map((e) => merged(fetcher, token, repo, e.branch, 1, now)));
  return list.map((e, i) => ({ e, first: firsts[i] })).filter((x) => x.first.prs.length);
}

// Without `branch`: {configured, repo, environments: [...]}, page 1 of each. With `branch` and
// `page`: {configured, repo, environment}, that page of one branch. `error` is no_access or unavailable.
export async function readEnvironments(env, { fetcher = fetch, now = Date.now(), branch = '', page = 1 } = {}) {
  const { repo, token: given, app } = boardConfig(env);
  const list = environmentList(env);
  if (!repo || (!given && !app)) return { configured: false, repo, environments: [] };
  const n = Math.max(1, Math.min(Math.floor(Number(page)) || 1, 50));
  const read = async (token) => {
    const live = await existing(fetcher, token, repo, list, now);
    if (branch) {
      const i = live.findIndex((x) => x.e.branch === branch);
      if (i < 0) return { configured: true, repo, error: 'no_branch' };
      return { configured: true, repo, environment: await one(fetcher, token, repo, live[i].e, live[i].first, live[i + 1] ? { e: live[i + 1].e, prs: live[i + 1].first.prs } : null, n, now) };
    }
    const all = await Promise.all(live.map((x, i) => one(fetcher, token, repo, x.e, x.first, live[i + 1] ? { e: live[i + 1].e, prs: live[i + 1].first.prs } : null, 1, now)));
    return { configured: true, repo, environments: all };
  };
  try {
    if (!app) return await read(given);
    try {
      const out = await read(await installationToken({ ...app, repo }, { fetcher, now }));
      // Nothing found as the app: the token, when one is set, may see more.
      if (given && (out.error === 'no_branch' || (out.environments && !out.environments.length))) return await read(given);
      return out;
    } catch (e) {
      // Refused as the app: try the token, when one is set.
      if (!given || ![401, 403, 404].includes(e.status)) throw e;
      return await read(given);
    }
  } catch (e) {
    const code = [401, 403, 404, 422].includes(e.status) ? 'no_access' : 'unavailable';
    return { configured: true, repo, environments: [], error: code };
  }
}

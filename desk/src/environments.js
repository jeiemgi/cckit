// Ambientes: what each environment branch runs, read live from GitHub through the Board's access
// (src/board.js boardConfig: the GitHub App, else the token). DESK_ENVIRONMENTS is a JSON list of
// {branch, label}, oldest stage first; without it the desk shows `develop` (Desarrollo) and `main`
// (Producción). A branch the repository does not have is left out.
//
// A branch's rows are its commits, newest first, PAGE at a time: a squash-merged PR's commit names it
// as "(#N)" at the end of its subject, so each row is a real PR with its own GitHub address. Merge
// commits (a release merged into main) are skipped; the PRs they bring show as their own commits.
// `waiting` lists the PRs on a branch that the next existing branch does not have yet (GitHub's compare).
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

function rows(repo, commits) {
  return (commits || [])
    .filter((c) => (c.parents || []).length < 2)
    .map((c) => {
      const subject = String(c.commit?.message || '').split('\n')[0];
      const p = prOf(subject);
      return p && {
        ...p,
        url: `https://github.com/${repo}/pull/${p.pr}`,
        author: c.author?.login || c.commit?.author?.name || '',
        at: c.commit?.committer?.date || null,
      };
    })
    .filter(Boolean);
}

async function waitingOf(fetcher, token, repo, branch, next, now) {
  if (!next) return [];
  const cmp = await get(fetcher, token, `/repos/${repo}/compare/${encodeURIComponent(next)}...${encodeURIComponent(branch)}`, now);
  return rows(repo, cmp?.commits).map((r) => r.pr);
}

async function one(fetcher, token, repo, e, head, next, page, now) {
  const commits = await get(fetcher, token, `/repos/${repo}/commits?sha=${encodeURIComponent(e.branch)}&per_page=${ENV_PAGE}&page=${page}`, now);
  const waiting = page === 1 ? await waitingOf(fetcher, token, repo, e.branch, next, now) : undefined;
  return {
    branch: e.branch,
    label: e.label,
    sha: String(head.commit?.sha || '').slice(0, 7),
    at: head.commit?.commit?.committer?.date || null,
    url: `https://github.com/${repo}/tree/${encodeURIComponent(e.branch)}`,
    next: next || null,
    ...(waiting ? { waiting } : {}),
    page,
    has_more: (commits || []).length === ENV_PAGE,
    prs: rows(repo, commits),
  };
}

// The configured branches the repository has, each with its head commit, in order.
async function existing(fetcher, token, repo, list, now) {
  const heads = await Promise.all(list.map((e) => get(fetcher, token, `/repos/${repo}/branches/${encodeURIComponent(e.branch)}`, now)));
  return list.map((e, i) => ({ e, head: heads[i] })).filter((x) => x.head);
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
      return { configured: true, repo, environment: await one(fetcher, token, repo, live[i].e, live[i].head, live[i + 1]?.e.branch, n, now) };
    }
    const all = await Promise.all(live.map((x, i) => one(fetcher, token, repo, x.e, x.head, live[i + 1]?.e.branch, 1, now)));
    return { configured: true, repo, environments: all };
  };
  try {
    if (!app) return await read(given);
    try {
      const out = await read(await installationToken({ ...app, repo }, { fetcher, now }));
      // A private repo answers 404 on branches the app may not read: try the token too.
      if (given && (out.error === 'no_branch' || (out.environments && !out.environments.length))) return await read(given);
      return out;
    } catch (e) {
      // A GitHub App without Contents: read is refused on branches and commits; the token, when
      // one is set, may still read them.
      if (!given || ![401, 403, 404].includes(e.status)) throw e;
      return await read(given);
    }
  } catch (e) {
    const code = [401, 403, 404, 422].includes(e.status) ? 'no_access' : 'unavailable';
    return { configured: true, repo, environments: [], error: code };
  }
}

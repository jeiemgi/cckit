// The Board: the project's GitHub issues and pull requests, read-only.
// DESK_BOARD_REPO names the repository (owner/name). With DESK_BOARD_APP_ID and DESK_BOARD_APP_KEY
// the desk reads as that GitHub App (src/github-app.js); otherwise with the token in the secret named
// by DESK_BOARD_TOKEN_SECRET, else DESK_BOARD_TOKEN. GitHub stays the source: nothing is stored here.
import { installationToken } from './github-app.js';

const API = 'https://api.github.com';
const CLOSED_DAYS = 14;
const MAX = 100;

export function boardConfig(env) {
  const repo = String(env.DESK_BOARD_REPO || '').trim();
  const token = env[String(env.DESK_BOARD_TOKEN_SECRET || 'DESK_BOARD_TOKEN')];
  const appId = String(env.DESK_BOARD_APP_ID || '').trim();
  const key = String(env.DESK_BOARD_APP_KEY || '').trim();
  const app = /^\d+$/.test(appId) && key.includes('PRIVATE KEY') ? { appId, key } : null;
  return { repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '', token: token ? String(token) : '', app };
}

const pick = (it, column) => ({
  id: it.number,
  column,
  kind: it.pull_request ? 'pr' : 'issue',
  title: String(it.title || ''),
  url: String(it.html_url || ''),
  labels: (it.labels || []).map((l) => String(l.name || '')).filter(Boolean).slice(0, 4),
  assignee: it.assignee?.login || null,
  updated_at: it.updated_at,
  closed_at: it.closed_at || null,
});

async function gh(fetcher, token, path) {
  const res = await fetcher(`${API}${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'user-agent': 'review-desk',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!res.ok) {
    const err = new Error(`github ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// {configured, repo, columns, cards, error?}: columns are Abiertos, En revisión, Cerrados (last 14 days).
export async function readBoard(env, { fetcher = fetch, now = Date.now() } = {}) {
  const { repo, token: given, app } = boardConfig(env);
  const columns = [
    { id: 'open', label: 'Abiertos' },
    { id: 'review', label: 'En revisión' },
    { id: 'done', label: 'Cerrados' },
  ];
  if (!repo || (!given && !app)) return { configured: false, repo, columns, cards: [] };
  const since = new Date(now - CLOSED_DAYS * 86400000).toISOString();
  try {
    const token = app ? await installationToken({ ...app, repo }, { fetcher, now }) : given;
    const [open, closed] = await Promise.all([
      gh(fetcher, token, `/repos/${repo}/issues?state=open&per_page=${MAX}&sort=updated`),
      gh(fetcher, token, `/repos/${repo}/issues?state=closed&per_page=${MAX}&sort=updated&since=${encodeURIComponent(since)}`),
    ]);
    const cards = [
      ...open.map((it) => pick(it, it.pull_request ? 'review' : 'open')),
      ...closed.filter((it) => !it.pull_request && it.closed_at && it.closed_at >= since).map((it) => pick(it, 'done')),
    ];
    return { configured: true, repo, columns, cards };
  } catch (e) {
    return { configured: true, repo, columns, cards: [], error: e.status === 401 || e.status === 403 || e.status === 404 ? 'no_access' : 'unavailable' };
  }
}

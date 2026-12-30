// The Board: the project's GitHub issues and pull requests by pipeline stage, read-only.
// DESK_BOARD_REPO names the repository (owner/name). With DESK_BOARD_APP_ID and DESK_BOARD_APP_KEY
// the desk reads as that GitHub App (src/github-app.js); otherwise with the token in the secret named
// by DESK_BOARD_TOKEN_SECRET, else DESK_BOARD_TOKEN. GitHub stays the source: nothing is stored here.
//
// The columns are the stages in DESK_BOARD_STAGES, a JSON list of {id, title, query}: `query` is a
// GitHub issue-search fragment (labels, state, is:pr …) added after `repo:<owner/name>`. Each column
// is read one page of PAGE tickets at a time with one search, so a column with more tickets than a
// page loads the rest as the person scrolls. With no list the Board shows three columns: open issues,
// open pull requests, and issues closed in the last 14 days.
import { installationToken, tokenPermissions } from './github-app.js';

const API = 'https://api.github.com';
const CLOSED_DAYS = 14;
export const PAGE = 25;
// GitHub search returns at most 1000 results for a query.
const SEARCH_CAP = 1000;
const CACHE_MS = 5 * 60 * 1000;
const MAX_STAGES = 12;

export function boardConfig(env) {
  const repo = String(env.DESK_BOARD_REPO || '').trim();
  const token = env[String(env.DESK_BOARD_TOKEN_SECRET || 'DESK_BOARD_TOKEN')];
  const appId = String(env.DESK_BOARD_APP_ID || '').trim();
  const key = String(env.DESK_BOARD_APP_KEY || '').trim();
  const app = /^\d+$/.test(appId) && key.includes('PRIVATE KEY') ? { appId, key } : null;
  return { repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '', token: token ? String(token) : '', app };
}

function defaultStages(now) {
  const since = new Date(now - CLOSED_DAYS * 86400000).toISOString().slice(0, 10);
  return [
    { id: 'open', title: 'Abiertos', query: 'is:issue is:open' },
    { id: 'review', title: 'En revisión', query: 'is:pr is:open' },
    { id: 'done', title: 'Cerrados', query: `is:issue is:closed closed:>=${since}` },
  ];
}

// The stage list, or the three default columns when DESK_BOARD_STAGES is unset or not a valid list.
// An entry needs an id (letters, digits, - and _), a title and a query; a bad entry is dropped.
export function boardStages(env, now = Date.now()) {
  let list;
  try { list = JSON.parse(String(env.DESK_BOARD_STAGES || '')); } catch { list = null; }
  if (!Array.isArray(list)) return defaultStages(now);
  const seen = new Set();
  const stages = list
    .filter((s) => s && /^[\w-]{1,40}$/.test(String(s.id || '')) && String(s.title || '').trim() && String(s.query || '').trim())
    .map((s) => ({ id: String(s.id), title: String(s.title).trim().slice(0, 60), query: String(s.query).trim().slice(0, 256) }))
    .filter((s) => !seen.has(s.id) && seen.add(s.id))
    .slice(0, MAX_STAGES);
  return stages.length ? stages : defaultStages(now);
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

// One search page per (repo, query, page), kept CACHE_MS per isolate. After that GitHub is asked
// again with the page's ETag: a 304 keeps the page and does not count against the rate limit.
const cache = new Map();
export function clearBoardCache() { cache.clear(); }

async function search(fetcher, token, repo, query, page, now) {
  const q = `repo:${repo} ${query}`;
  const key = `${q}|${page}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.body;
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'user-agent': 'review-desk',
    'x-github-api-version': '2022-11-28',
  };
  if (hit?.etag) headers['if-none-match'] = hit.etag;
  const url = `${API}/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=${PAGE}&page=${page}`;
  const res = await fetcher(url, { headers });
  if (res.status === 304 && hit) {
    hit.at = now;
    return hit.body;
  }
  if (!res.ok) {
    // GitHub's own message (no secret in it) says why a search was refused: a bad qualifier, a
    // missing permission, a rate limit.
    const why = await res.json().then(
      (b) => [b?.message, ...(Array.isArray(b?.errors) ? b.errors.map((x) => x?.message || x?.code) : [])]
        .filter(Boolean).join(' · '),
      () => '',
    );
    const err = new Error(`github ${res.status}`);
    err.status = res.status;
    const needs = res.headers.get('x-accepted-github-permissions') || '';
    err.detail = `GitHub ${res.status}${why ? `: ${why.slice(0, 400)}` : ''}${needs ? ` · needs ${needs.slice(0, 200)}` : ''}`;
    throw err;
  }
  const body = await res.json();
  cache.set(key, { at: now, etag: res.headers.get('etag') || '', body });
  return body;
}

function columnPage(stage, body, page) {
  const total = Math.min(Number(body.total_count) || 0, SEARCH_CAP);
  return {
    id: stage.id,
    label: stage.title,
    total,
    page,
    has_more: page * PAGE < total,
    cards: (body.items || []).map((it) => pick(it, stage.id)),
  };
}

const errorCode = (e) => (e.status === 401 || e.status === 403 || e.status === 404 || e.status === 422 ? 'no_access' : 'unavailable');

// Without `stage`: {configured, repo, columns: [{id, label, total, page, has_more, cards}], error?},
// the first page of every column. With `stage` (and `page`, from 1): {configured, repo, column},
// that column's page. `error` is no_access when GitHub refuses the token or the app.
export async function readBoard(env, { fetcher = fetch, now = Date.now(), stage = '', page = 1 } = {}) {
  const { repo, token: given, app } = boardConfig(env);
  const stages = boardStages(env, now);
  const empty = stages.map((s) => ({ id: s.id, label: s.title, total: 0, page: 1, has_more: false, cards: [] }));
  if (!repo || (!given && !app)) return { configured: false, repo, columns: empty };
  const one = stage ? stages.find((s) => s.id === stage) : null;
  if (stage && !one) return { configured: true, repo, error: 'no_stage' };
  const n = Math.max(1, Math.min(Math.floor(Number(page)) || 1, SEARCH_CAP / PAGE));
  try {
    const token = app ? await installationToken({ ...app, repo }, { fetcher, now }) : given;
    if (one) return { configured: true, repo, column: columnPage(one, await search(fetcher, token, repo, one.query, n, now), n) };
    const pages = await Promise.all(stages.map((s) => search(fetcher, token, repo, s.query, 1, now)));
    return { configured: true, repo, columns: stages.map((s, i) => columnPage(s, pages[i], 1)) };
  } catch (e) {
    const held = app && e.detail ? tokenPermissions({ ...app, repo }) : '';
    const detail = e.detail ? `${e.detail}${held ? ` · token holds ${held}` : ''}` : '';
    return { configured: true, repo, columns: empty, error: errorCode(e), ...(detail ? { detail } : {}) };
  }
}

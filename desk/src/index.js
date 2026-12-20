// Review desk Worker: cards that agents post, answers that people append.

import { authenticate } from './auth.js';
import { HttpError, json } from './http.js';
import { deliver, enqueueStatement, runDueNotices } from './notice.js';
import { KINDS, canAnswer, canClose, canCreate, canRead, canStartLap } from './roles.js';

const STATUSES = ['open', 'answered', 'closed'];
const MAX_TITLE = 200;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_OPTIONS = 10;
const MAX_LINKS = 20;
const MAX_NOTE_BYTES = 16 * 1024;
const encoder = new TextEncoder();

const nowIso = (deps) => deps.now().toISOString();

async function readJson(request) {
  const text = await request.text();
  if (encoder.encode(text).length > MAX_REQUEST_BYTES) throw new HttpError(413, 'request body too large');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'body must be JSON');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, 'body must be a JSON object');
  }
  return data;
}

const text = (value, name, { max, required = false } = {}) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `${name} is required`);
    return null;
  }
  if (typeof value !== 'string') throw new HttpError(400, `${name} must be a string`);
  if (max && value.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  return value;
};

function httpsUrl(value, name) {
  const raw = text(value, name, { max: 2048 });
  if (raw === null) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, `${name} must be a URL`);
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new HttpError(400, `${name} must be an https URL without credentials`);
  }
  return url.toString();
}

const serializeCard = (row) => {
  const { options_json, links_json, ...rest } = row;
  return { ...rest, options: JSON.parse(options_json), links: JSON.parse(links_json) };
};

const serializeAnswer = (row) => {
  const { marks_json, ...rest } = row;
  return { ...rest, marks: marks_json === null ? null : JSON.parse(marks_json) };
};

const mayRead = (who) => who.type === 'agent' || canRead(who.role);

async function loadCard(db, id) {
  const row = await db.prepare('SELECT * FROM cards WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'no such card');
  return row;
}

async function createCard(request, env, who, deps) {
  const data = await readJson(request);
  const kind = data.kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  if (who.type === 'person' && !canCreate(who.role, kind)) {
    throw new HttpError(403, `role ${who.role} may not create ${kind} cards`);
  }
  const title = text(data.title, 'title', { max: MAX_TITLE, required: true });
  const body = text(data.body_md ?? '', 'body_md') ?? '';
  if (encoder.encode(body).length > MAX_BODY_BYTES) throw new HttpError(400, 'body_md is longer than 64 KiB');

  const options = data.options ?? [];
  if (!Array.isArray(options) || options.length > MAX_OPTIONS) {
    throw new HttpError(400, `options must be a list of at most ${MAX_OPTIONS} strings`);
  }
  for (const o of options) text(o, 'option', { max: 200, required: true });
  const links = data.links ?? [];
  if (!Array.isArray(links) || links.length > MAX_LINKS) {
    throw new HttpError(400, `links must be a list of at most ${MAX_LINKS} URLs`);
  }
  const linkList = links.map((l) => httpsUrl(l, 'link'));
  const callback = httpsUrl(data.callback_url, 'callback_url');

  const lapId = text(data.lap_id, 'lap_id', { max: 100 });
  if (lapId && !(await env.DB.prepare('SELECT id FROM laps WHERE id = ?').bind(lapId).first())) {
    throw new HttpError(400, 'no such lap');
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO cards (id, kind, title, body_md, options_json, links_json, lap_id, status, callback_url,
                        created_by_kind, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
  )
    .bind(
      id, kind, title, body, JSON.stringify(options), JSON.stringify(linkList), lapId, callback,
      who.type, who.type === 'agent' ? who.name : who.id, nowIso(deps),
    )
    .run();
  return json(serializeCard(await loadCard(env.DB, id)), 201);
}

async function listCards(url, env) {
  const status = url.searchParams.get('status');
  const kind = url.searchParams.get('kind');
  if (status && !STATUSES.includes(status)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`);
  if (kind && !KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1), 200);
  const { results } = await env.DB.prepare(
    `SELECT * FROM cards
      WHERE (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR kind = ?2)
      ORDER BY created_at DESC, id LIMIT ?3`,
  )
    .bind(status, kind, limit)
    .all();
  return json({ cards: results.map(serializeCard) });
}

async function readCard(id, env) {
  const card = await loadCard(env.DB, id);
  const { results } = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid')
    .bind(id)
    .all();
  return json({ ...serializeCard(card), answers: results.map(serializeAnswer) });
}

async function appendAnswer(id, request, env, ctx, who, deps) {
  if (who.type !== 'person') throw new HttpError(403, 'agents do not answer');
  const card = await loadCard(env.DB, id);
  if (!canAnswer(who.role, card.kind)) {
    throw new HttpError(403, `role ${who.role} may not answer ${card.kind} cards`);
  }
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');

  const data = await readJson(request);
  const choice = text(data.choice, 'choice', { max: 200 });
  const note = text(data.note, 'note');
  if (note && encoder.encode(note).length > MAX_NOTE_BYTES) throw new HttpError(400, 'note is longer than 16 KiB');
  const marks = data.marks ?? null;
  if (marks !== null && typeof marks !== 'object') throw new HttpError(400, 'marks must be an object or a list');
  const marksJson = marks === null ? null : JSON.stringify(marks);
  if (marksJson && encoder.encode(marksJson).length > MAX_NOTE_BYTES) throw new HttpError(400, 'marks is longer than 16 KiB');
  if (choice === null && note === null && marks === null) throw new HttpError(400, 'send a choice, a note or marks');
  const options = JSON.parse(card.options_json);
  if (choice !== null && options.length > 0 && !options.includes(choice)) {
    throw new HttpError(400, 'choice is not one of the card options');
  }

  const answerId = crypto.randomUUID();
  const noticeId = card.callback_url ? crypto.randomUUID() : null;
  const now = deps.now();
  const batch = [
    env.DB.prepare(
      `INSERT INTO answers (id, card_id, choice, note, marks_json, answered_by, answered_by_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(answerId, id, choice, note, marksJson, who.id, who.role, now.toISOString()),
    env.DB.prepare("UPDATE cards SET status = 'answered' WHERE id = ?").bind(id),
  ];
  if (noticeId) batch.push(enqueueStatement(env.DB, { id: noticeId, answerId, cardId: id, url: card.callback_url, now }));
  await env.DB.batch(batch);

  if (noticeId) {
    const send = deliver(noticeId, env, deps).catch(() => false);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(send);
    else await send;
  }
  const answer = await env.DB.prepare('SELECT * FROM answers WHERE id = ?').bind(answerId).first();
  return json({ answer: serializeAnswer(answer), card_status: 'answered' }, 201);
}

async function closeCard(id, env, who, deps) {
  const card = await loadCard(env.DB, id);
  const own = who.type === 'agent' && card.created_by_kind === 'agent' && card.created_by === who.name;
  if (who.type === 'agent' ? !own : !canClose(who.role, card.kind)) {
    throw new HttpError(403, 'you may not close this card');
  }
  if (card.status === 'closed') throw new HttpError(409, 'card is already closed');
  await env.DB.prepare("UPDATE cards SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?")
    .bind(nowIso(deps), who.type === 'agent' ? who.name : who.id, id)
    .run();
  return json(serializeCard(await loadCard(env.DB, id)));
}

async function createLap(request, env, who, deps) {
  if (who.type === 'person' && !canStartLap(who.role)) throw new HttpError(403, `role ${who.role} may not start laps`);
  const data = await readJson(request);
  const name = text(data.name, 'name', { max: MAX_TITLE, required: true });
  const id = crypto.randomUUID();
  const startedAt = nowIso(deps);
  const by = who.type === 'agent' ? who.name : who.id;
  await env.DB.prepare('INSERT INTO laps (id, name, started_at, created_by) VALUES (?, ?, ?, ?)')
    .bind(id, name, startedAt, by)
    .run();
  return json({ id, name, started_at: startedAt, ended_at: null, created_by: by }, 201);
}

async function route(request, env, ctx, deps) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  if (!pathname.startsWith('/api/')) throw new HttpError(404, 'not found');
  if (pathname === '/api/health' && method === 'GET') return json({ ok: true });

  const who = await authenticate(request, env, deps);
  if (who.type === 'person' && !canRead(who.role)) throw new HttpError(403, `role ${who.role} has no access`);

  if (pathname === '/api/cards' && method === 'POST') return createCard(request, env, who, deps);
  if (pathname === '/api/cards' && method === 'GET') return listCards(url, env);
  if (pathname === '/api/laps' && method === 'POST') return createLap(request, env, who, deps);

  const m = /^\/api\/cards\/([^/]+)(?:\/(answers|close))?$/.exec(pathname);
  if (m) {
    const [, id, action] = m;
    if (!action && method === 'GET' && mayRead(who)) return readCard(id, env);
    if (action === 'answers' && method === 'POST') return appendAnswer(id, request, env, ctx, who, deps);
    if (action === 'close' && method === 'POST') return closeCard(id, env, who, deps);
  }
  throw new HttpError(404, 'not found');
}

export function createHandler(overrides = {}) {
  const deps = { fetch: (...a) => fetch(...a), now: () => new Date(), ...overrides };
  return {
    async fetch(request, env, ctx) {
      try {
        return await route(request, env, ctx, deps);
      } catch (e) {
        if (e instanceof HttpError) return json({ error: e.message }, e.status);
        console.error(e);
        return json({ error: 'internal error' }, 500);
      }
    },
    async scheduled(_event, env, ctx) {
      const work = runDueNotices(env, deps);
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
      else await work;
    },
  };
}

export default createHandler();

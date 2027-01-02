// Review desk Worker: cards that agents post, answers that people append.
// `createHandler({appJs, appCss, appMode, protoPins, daisyui, icons, …})` takes the text of the static files; src/worker.js passes them in.

import { readBoard } from './board.js';
import { diagramWarnings } from './markdown.js';
import { insertAnswer, loadAnswerableCard, loadCard, serializeAnswer, text } from './answers.js';
import { listUnread, markRead, readsByCard } from './reads.js';
import { answerImagesByAnswer, serveAnswerImage } from './answer-images.js';
import { authenticate } from './auth.js';
import { answerDesk, callerDesk, cardDesk, deskList, deskOfCard, desksOf, setMember, tokenDesks } from './desks.js';
import { runBackup } from './backup.js';
import {
  EDITABLE_FIELDS, MAX_TITLE, cardBody, cardItems, cardItemsRequired, cardShape, cardLinks, cardTags, cardOptionsWithDetails, cardTitle, editCard, httpsUrl, listVersions,
} from './cards.js';
import { expireImages, listImages, markedSvg, serializeImages, deleteImage, replaceImage, serveImage, setImageItem, uploadImage } from './images.js';
import { answerMarks, marksByAnswer } from './marks.js';
import { annotatedRows, imageRows } from './annotated.js';
import { healthReport } from './health.js';
import { inForce, today } from './postpone.js';
import { HttpError, json } from './http.js';
import { myPending, proposeAnswer } from './drafts.js';
import { serveInstall } from './install.js';
import { useLanguage } from './lang.js';
import { handleOauthApi, isOauthApiPath } from './oauth.js';
import { handlePage, isPagePath } from './pages.js';
import { runDueNotices } from './notice.js';
import { handleModels } from './settings.js';
import { handleTheme } from './theme.js';
import { createTags, tagsGuide } from './tags.js';
import { deletePrototype, describePrototype, isProtoRequest, serveProto, uploadFile } from './prototype.js';
import { handleSlack, isSlackPath, markBlocking, runSlackSync, scheduleSync } from './slack.js';
import { KINDS, canClose, canCreate, canKeepExample, canRead, canStartLap } from './roles.js';

// Must match the daily entry under triggers.crons in wrangler.jsonc.
const BACKUP_CRON = '0 6 * * *';
const STATUSES = ['open', 'answered', 'closed'];
const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_ORIGIN = 200;
const MAX_MODEL = 100;
const MAX_REQUESTED_FROM = 500;
const MAX_AUTHOR = 120;
const MAX_CONVERSATION = 200;
// The long poll of /api/cards/:id/wait, in seconds: the most a caller may ask for, and how often D1 is read.
const MAX_WAIT_S = 25;
const WAIT_STEP_S = 2;
const TRACE_ID = /^[0-9a-f]{32}$/;
const OBSERVATION_ID = /^[0-9a-f]{16}$/;
// Script files the Worker serves from text it is given. They change with a deploy, so they are not
// cached for a year.
const STATIC = {
  '/static/app.js': 'appJs',
  '/static/app-board.js': 'appBoardJs',
  '/static/app-agents.js': 'appAgentsJs',
  '/static/app-mode.js': 'appMode',
};
const FIRST_PARTY_CACHE = 'public, max-age=300';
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

// A trace or observation id: absent, or exactly the lowercase hex the trace store uses.
function hexId(value, name, pattern, digits) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new HttpError(400, `${name} must be ${digits} lowercase hex characters`);
  }
  return value;
}

const serializeCard = (row) => {
  const { options_json, option_details_json, links_json, items_json, tags_json, items_required, keep_as_example, blocking, irreversible, ...rest } = row;
  return { ...rest, option_details: option_details_json ? JSON.parse(option_details_json) : null, keep_as_example: keep_as_example === 1, blocking: blocking === 1, irreversible: irreversible === 1, options: JSON.parse(options_json), links: JSON.parse(links_json), items: JSON.parse(items_json), items_required: items_required === 1, tags: tags_json ? JSON.parse(tags_json) : [] };
};

const mayRead = (who) => who.type === 'agent' || canRead(who.role);

async function createCard(request, env, ctx, who, deps) {
  const data = await readJson(request);
  const kind = data.kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  if (who.type === 'person' && !canCreate(who.role, kind)) {
    throw new HttpError(403, `role ${who.role} may not create ${kind} cards`);
  }
  const title = cardTitle(data.title);
  const body = cardBody(data.body_md);
  const [options, optionDetails] = cardOptionsWithDetails(data.options);
  const linkList = cardLinks(data.links);
  const items = cardItems(data.items);
  cardShape(body, items);
  const itemsRequired = cardItemsRequired(data.items_required, items);
  const callback = httpsUrl(data.callback_url, 'callback_url');
  const origin = text(data.origin, 'origin', { max: MAX_ORIGIN });
  const traceId = hexId(data.trace_id, 'trace_id', TRACE_ID, 32);
  const observationId = hexId(data.observation_id, 'observation_id', OBSERVATION_ID, 16);

  const model = text(data.model, 'model', { max: MAX_MODEL });
  const requestedFrom = text(data.requested_from, 'requested_from', { max: MAX_REQUESTED_FROM });
  // author is who the desk knows asked: the token's name, with the model when given. What the agent calls
  // itself is kept beside it as author_note, shown but never used to say who asked.
  const authorNote = text(data.author, 'author', { max: MAX_AUTHOR });
  const author = who.type === 'agent' ? [who.name, model].filter(Boolean).join(' · ') : null;
  const { tags, warnings: tagWarnings } = await createTags(env, who.desk, data.tags, { author: authorNote, agent: who.type === 'agent' ? who.name : null, model, kind });
  const conversationId = text(data.conversation_id, 'conversation_id', { max: MAX_CONVERSATION });
  const conversationTitle = text(data.conversation_title, 'conversation_title', { max: MAX_CONVERSATION });

  const flag = (name) => {
    if (data[name] === undefined || data[name] === null) return 0;
    if (typeof data[name] !== 'boolean') throw new HttpError(400, `${name} must be true or false`);
    return data[name] ? 1 : 0;
  };
  const blocking = flag('blocking');
  const irreversible = flag('irreversible');

  // A newer proposal on the same topic: the card it replaces closes and points at it.
  const replacesId = text(data.replaces, 'replaces', { max: 100 });
  const replaced = replacesId ? await env.DB.prepare('SELECT * FROM cards WHERE id = ?').bind(replacesId).first() : null;
  if (replacesId && (!replaced || replaced.desk_id !== who.desk)) throw new HttpError(400, 'no such card to replace');
  if (replaced) {
    const own = who.type === 'agent' && replaced.created_by_kind === 'agent' && replaced.created_by === who.name;
    if (who.type === 'agent' ? !own : !canClose(who.role, replaced.kind)) throw new HttpError(403, 'you may not replace this card');
  }

  const lapId = text(data.lap_id, 'lap_id', { max: 100 });
  if (lapId && !(await env.DB.prepare('SELECT id FROM laps WHERE id = ?').bind(lapId).first())) {
    throw new HttpError(400, 'no such lap');
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO cards (id, kind, title, body_md, options_json, links_json, lap_id, status, callback_url,
                        created_by_kind, created_by, created_at, origin, trace_id, observation_id,
                        model, requested_from, author, conversation_id, conversation_title, blocking, irreversible,
                        items_json, items_required, option_details_json, replaces, tags_json, desk_id, author_note)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id, kind, title, body, JSON.stringify(options), JSON.stringify(linkList), lapId, callback,
      who.type, who.type === 'agent' ? who.name : who.id, nowIso(deps), origin, traceId, observationId,
      model, requestedFrom, author, conversationId, conversationTitle, blocking, irreversible,
      JSON.stringify(items), itemsRequired, optionDetails ? JSON.stringify(optionDetails) : null, replacesId, tags.length ? JSON.stringify(tags) : replaced?.tags_json ?? null, who.desk, authorNote,
    )
    .run();
  if (replaced) {
    const by = who.type === 'agent' ? who.name : who.id;
    await env.DB.prepare(
      "UPDATE cards SET replaced_by = ?1, status = 'closed', closed_at = coalesce(closed_at, ?2), closed_by = coalesce(closed_by, ?3) WHERE id = ?4",
    ).bind(id, nowIso(deps), by, replaced.id).run();
    scheduleSync(env, ctx, deps, replaced.id);
  }
  if (blocking) scheduleSync(env, ctx, deps, id);
  const card = await loadCard(env.DB, id);
  return json(withWarnings(serializeCard(card), data, [...originWarnings(card), ...tagWarnings]), 201);
}

async function listCards(url, env, desk) {
  const status = url.searchParams.get('status');
  const kind = url.searchParams.get('kind');
  if (status && !STATUSES.includes(status)) throw new HttpError(400, `status must be one of ${STATUSES.join(', ')}`);
  if (kind && !KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  const conversation = url.searchParams.get('conversation_id') || null;
  if (conversation && conversation.length > MAX_CONVERSATION) {
    throw new HttpError(400, `conversation_id must be at most ${MAX_CONVERSATION} characters`);
  }
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1), 200);
  const { results } = await env.DB.prepare(
    `SELECT * FROM cards
      WHERE desk_id = ?5 AND (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR kind = ?2) AND (?4 IS NULL OR conversation_id = ?4)
      ORDER BY created_at DESC, id LIMIT ?3`,
  )
    .bind(status, kind, limit, conversation, desk)
    .all();
  return json({ cards: results.map(serializeCard) });
}

async function readCard(id, env, who = null, deps = {}) {
  const card = await loadCard(env.DB, id);
  if (who?.type === 'agent') await markRead(env.DB, id, who, nowIso(deps));
  const reads = await readsByCard(env.DB, id);
  const { results } = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid')
    .bind(id)
    .all();
  const marks = await marksByAnswer(env.DB, id);
  const prototype = await describePrototype(env, id);
  const attached = await answerImagesByAnswer(env.DB, id);
  const images = await listImages(env.DB, id);
  // Rows the person marked or noted on their images without choosing an option: feedback, not approval.
  const itemIds = JSON.parse(card.items_json || '[]').map((it) => it.id);
  const rows = imageRows(images, itemIds);
  // Who put the card off and until when: a person's choice to answer later, never an answer.
  const { results: later } = await env.DB.prepare('SELECT * FROM card_postponements WHERE card_id = ? ORDER BY created_at, rowid').bind(id).all();
  const byPerson = Map.groupBy(later, (r) => r.person_id);
  const day = today(env, deps?.now?.() ?? new Date());
  const postponed = [...byPerson.values()].map((list) => inForce(list, day)).filter(Boolean);
  return json({
    ...serializeCard(card),
    postponed,
    versions: (await listVersions(env.DB, id)).map(({ version, note, edited_at }) => ({ version, note, edited_at })),
    ...(prototype ? { prototype } : {}),
    images: serializeImages(images),
    answers: results.map((a) => ({
      ...serializeAnswer(a, marks.get(a.id), attached.get(a.id)),
      annotated_items: annotatedRows({ marks: marks.get(a.id), imageNotes: JSON.parse(a.image_notes_json ?? '{}') }, rows, itemIds),
      read_by_agent_at: reads.get(a.id) ?? null,
    })),
  });
}

// GET /api/cards/:id/wait: returns as soon as the card has an answer newer than `after` (any answer without
// it) or is closed; 204 when `timeout` seconds pass first. For an agent that has no https endpoint.
async function waitForAnswer(id, url, env, ctx, deps, who) {
  const after = url.searchParams.get('after') || null;
  const asked = url.searchParams.get('timeout') ?? String(MAX_WAIT_S);
  if (!/^\d+$/.test(asked)) throw new HttpError(400, 'timeout must be a whole number of seconds');
  let left = Math.min(Number(asked), MAX_WAIT_S);
  await loadCard(env.DB, id);
  // A waiting agent is blocked by this card: Slack gets it now (see README, Slack).
  await markBlocking(env, ctx, deps, id);
  // Answers are append-only, so a later answer always has a higher rowid.
  let seen = 0;
  if (after) {
    const row = await env.DB.prepare('SELECT rowid AS n FROM answers WHERE id = ? AND card_id = ?').bind(after, id).first();
    if (!row) throw new HttpError(400, 'after is not an answer of this card');
    seen = row.n;
  }
  for (;;) {
    const state = await env.DB.prepare(
      `SELECT status, EXISTS (SELECT 1 FROM answers WHERE card_id = ?1 AND rowid > ?2) AS answered
         FROM cards WHERE id = ?1`,
    )
      .bind(id, seen)
      .first();
    if (state.answered || state.status === 'closed') return readCard(id, env, who, deps);
    if (left <= 0) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    const step = Math.min(WAIT_STEP_S, left);
    await deps.sleep(step * 1000);
    left -= step;
  }
}

async function appendAnswer(id, request, env, ctx, who, deps) {
  const card = await loadAnswerableCard(id, env, who);
  const answer = await insertAnswer(card, await readJson(request), env, ctx, who, deps);
  return json({ answer: serializeAnswer(answer, await answerMarks(env.DB, answer.id)), card_status: 'answered' }, 201);
}

async function addImage(id, request, env, ctx, who, deps, item) {
  const card = await loadCard(env.DB, id);
  if (who.type === 'person' && !canCreate(who.role, card.kind)) {
    throw new HttpError(403, `role ${who.role} may not add images to ${card.kind} cards`);
  }
  const image = await uploadImage(request, card, env, who, deps, item);
  scheduleSync(env, ctx, deps, id);
  return json(image, 201);
}

// /api/cards/:id/images/:image_id: the agent that created the card (or a person who may create it)
// moves an image into one row (PATCH), replaces its bytes (PUT) or deletes it (DELETE).
async function changeImage(method, id, imageId, request, env, ctx, who, deps) {
  const card = await loadCard(env.DB, id);
  const own = who.type === 'agent' && card.created_by_kind === 'agent' && card.created_by === who.name;
  if (who.type === 'agent' ? !own : !canCreate(who.role, card.kind)) throw new HttpError(403, 'only the agent that created a card may change its images');
  let response;
  if (method === 'PATCH') response = json(await setImageItem(card, imageId, await readJson(request), env));
  else if (method === 'PUT') response = json(await replaceImage(request, card, imageId, env, who, deps));
  else {
    await deleteImage(card, imageId, env);
    response = new Response(null, { status: 204 });
  }
  scheduleSync(env, ctx, deps, id);
  return response;
}

// PATCH /api/cards/:id is two changes: a person keeping a card as an example, and the creating agent editing it.
async function patchCard(id, request, env, ctx, who, deps) {
  const data = await readJson(request);
  const isEdit = [...EDITABLE_FIELDS, 'note'].some((name) => Object.hasOwn(data, name));
  if (Object.hasOwn(data, 'keep_as_example') || (who.type === 'person' && !isEdit)) {
    if (who.type !== 'person' || !canKeepExample(who.role)) throw new HttpError(403, 'only an admin may change this');
    if (isEdit) throw new HttpError(400, 'send keep_as_example on its own');
    if (typeof data.keep_as_example !== 'boolean') throw new HttpError(400, 'keep_as_example must be true or false');
    await loadCard(env.DB, id);
    await env.DB.prepare('UPDATE cards SET keep_as_example = ? WHERE id = ?').bind(data.keep_as_example ? 1 : 0, id).run();
    return json(serializeCard(await loadCard(env.DB, id)));
  }
  await editCard(env.DB, await loadCard(env.DB, id), data, who, deps.now());
  scheduleSync(env, ctx, deps, id);
  const card = await loadCard(env.DB, id);
  return json(withWarnings(serializeCard(card), data, originWarnings(card)));
}

// The fields that carry an answer back to where it was asked and to what it is scored on. A card an agent
// creates without one is saved anyway; `warnings` names each missing one and why it matters. These fields
// are set when the card is created, so an edit repeats the warnings and a new card is how to fix them.
const ORIGIN_FIELDS = [
  ['trace_id', 'the answer cannot be scored on the trace of the session that asked. Send the 32-hex trace id when the session is traced'],
  ['requested_from', 'the person cannot see where the request was made, and the answer cannot be followed back to the conversation that asked. Send a link to that conversation, or plain text'],
  ['lap_id', 'the card belongs to no lap, so its answer is not counted with the run of work it came from. Start one with POST /api/laps and send its id'],
];

function originWarnings(card) {
  if (card.created_by_kind !== 'agent') return [];
  return ORIGIN_FIELDS.filter(([name]) => !card[name]).map(([name, why]) => `${name} is missing: ${why}.`);
}

// Diagrams drawn with text and over-long flows in the text an agent just sent: the card is saved
// anyway, and `warnings` tells the agent what to fix (README § Diagrams and code in a card).
function withWarnings(card, data, more = []) {
  const warnings = [
    ...more,
    ...diagramWarnings(data?.body_md),
    ...(Array.isArray(data?.items) ? data.items : []).flatMap((it, i) => diagramWarnings(it?.body_md, `items[${i}].body_md`)),
  ];
  return warnings.length ? { ...card, warnings } : card;
}

async function closeCard(id, env, ctx, who, deps) {
  const card = await loadCard(env.DB, id);
  const own = who.type === 'agent' && card.created_by_kind === 'agent' && card.created_by === who.name;
  if (who.type === 'agent' ? !own : !canClose(who.role, card.kind)) {
    throw new HttpError(403, 'you may not close this card');
  }
  if (card.status === 'closed') throw new HttpError(409, 'card is already closed');
  await env.DB.prepare("UPDATE cards SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?")
    .bind(nowIso(deps), who.type === 'agent' ? who.name : who.id, id)
    .run();
  scheduleSync(env, ctx, deps, id);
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
  // First, so that nothing of the desk answers on the prototype host.
  if (isProtoRequest(url, env)) return serveProto(request, url, env, deps);
  const css = { '/static/app.css': 'appCss', '/static/app-board.css': 'appBoardCss', '/static/app-agents.css': 'appAgentsCss' }[pathname];
  if (method === 'GET' && css && typeof deps[css] === 'string') {
    return new Response(deps[css], {
      headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': FIRST_PARTY_CACHE, 'x-content-type-options': 'nosniff' },
    });
  }
  if (method === 'GET' && pathname === '/static/daisyui.css' && typeof deps.daisyui === 'string') {
    return new Response(deps.daisyui, {
      headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': FIRST_PARTY_CACHE, 'x-content-type-options': 'nosniff' },
    });
  }
  if (method === 'GET' && Object.hasOwn(STATIC, pathname) && typeof deps[STATIC[pathname]] === 'string') {
    return new Response(deps[STATIC[pathname]], {
      headers: {
        'content-type': 'text/javascript',
        'cache-control': FIRST_PARTY_CACHE,
        'x-content-type-options': 'nosniff',
      },
    });
  }
  if (method === 'GET') {
    const install = await serveInstall(pathname, env, deps);
    if (install) return install;
  }
  if (isSlackPath(pathname)) return handleSlack(request, env, ctx, deps);
  if (isPagePath(pathname)) return handlePage(request, env, ctx, deps);
  if (isOauthApiPath(pathname)) return handleOauthApi(request, env, deps);
  if (pathname === '/mcp') {
    // Loaded on demand: the MCP SDKs are the desk's only dependencies, and nothing else needs them.
    const { handleMcp } = await import('./mcp.js');
    return handleMcp(request, env, ctx, deps, (req) => respond(req, env, ctx, deps));
  }
  if (!pathname.startsWith('/api/')) throw new HttpError(404, 'not found');
  if (pathname === '/api/health' && method === 'GET') {
    const report = await healthReport(env, deps);
    const res = json(report, report.ok ? 200 : 503);
    res.headers.set('cache-control', 'public, max-age=15');
    return res;
  }

  const who = await authenticate(request, env, deps);
  if (who.type === 'person' && !canRead(who.role)) throw new HttpError(403, `role ${who.role} has no access`);
  // Every call acts on one desk (desks.js); a card or answer of another desk answers 404 below.
  if (who.type === 'agent' && who.desk) who.tokenDesk = who.desk;
  who.desk = await callerDesk(request, env, who);
  const cardPath = /^\/api\/cards\/([^/]+)(?:\/|$)/.exec(pathname);
  if (cardPath && !request.headers.get('x-desk')) who.desk = await deskOfCard(env, who, cardPath[1], who.desk);
  if (cardPath) await cardDesk(env.DB, cardPath[1], who.desk);
  const answerPath = /^\/api\/answers\/([^/]+)\/marked\//.exec(pathname);
  if (answerPath) await answerDesk(env.DB, answerPath[1], who.desk);
  if (pathname === '/api/desks' && method === 'GET') {
    const mine = who.type === 'agent' && who.id && !who.person ? await tokenDesks(env, who) : [who.desk];
    const list = who.type === 'person' ? await desksOf(env, who) : deskList(env).filter((d) => mine.includes(d.id));
    return json({ current: who.desk, desks: list });
  }
  const members = /^\/api\/desks\/([^/]+)\/members$/.exec(pathname);
  if (members && method === 'PUT') return json(await setMember(env, who, members[1], await readJson(request), nowIso(deps)));

  if (pathname === '/api/cards' && method === 'POST') return createCard(request, env, ctx, who, deps);
  if (pathname === '/api/cards' && method === 'GET') return listCards(url, env, who.desk);
  if (pathname === '/api/tags' && method === 'GET') return tagsGuide(env, who.desk);
  if (pathname === '/api/laps' && method === 'POST') return createLap(request, env, who, deps);
  if (pathname === '/api/answers/unread' && method === 'GET' && mayRead(who)) return json(await listUnread(env.DB, url.origin, who.desk));
  if (pathname === '/api/me/pending' && method === 'GET') return myPending(env, who, url.origin, who.desk);
  if (pathname === '/api/settings/models') return handleModels(method, request, env, who, deps, readJson);
  if (pathname === '/api/settings/theme') return handleTheme(method, request, env, who, deps, readJson);
  if (pathname === '/api/board' && method === 'GET') {
    const q = new URL(request.url).searchParams;
    return json(await readBoard(env, { fetcher: deps?.fetch || fetch, stage: q.get('stage') || '', page: q.get('page') || 1 }));
  }

  const proto = /^\/api\/cards\/([^/]+)\/prototype(?:\/(.*))?$/.exec(pathname);
  if (proto) {
    const [, id, path] = proto;
    if (path !== undefined && method === 'PUT') {
      const file = await uploadFile(request, id, path, env, who);
      scheduleSync(env, ctx, deps, id);
      return json(file, 201);
    }
    if (path === undefined && method === 'DELETE') return json(await deletePrototype(id, env, who));
  }

  const m = /^\/api\/cards\/([^/]+)(?:\/(answers|close|images|wait|drafts))?$/.exec(pathname);
  if (m) {
    const [, id, action] = m;
    if (!action && method === 'GET' && mayRead(who)) return readCard(id, env, who, deps);
    if (!action && method === 'PATCH') return patchCard(id, request, env, ctx, who, deps);
    if (action === 'answers' && method === 'POST') return appendAnswer(id, request, env, ctx, who, deps);
    if (action === 'close' && method === 'POST') return closeCard(id, env, ctx, who, deps);
    if (action === 'wait' && method === 'GET' && mayRead(who)) return waitForAnswer(id, url, env, ctx, deps, who);
    if (action === 'images' && method === 'POST') return addImage(id, request, env, ctx, who, deps, url.searchParams.get('item'));
    if (action === 'drafts' && method === 'POST') return proposeAnswer(id, await readJson(request), env, who, deps, url.origin);
  }
  // /api/cards/:id/images/:image_id, /api/cards/:id/answers/:answer_id/images/:n and /api/answers/:id/marked/:image_id.svg
  const parts = pathname.split('/');
  if (['PATCH', 'PUT', 'DELETE'].includes(method) && parts.length === 6 && parts[2] === 'cards' && parts[4] === 'images') {
    return changeImage(method, parts[3], parts[5], request, env, ctx, who, deps);
  }
  if (method === 'GET' && mayRead(who)) {
    const download = url.searchParams.get('download') === '1';
    if (parts.length === 6 && parts[2] === 'cards' && parts[4] === 'images') return serveImage(env, parts[3], parts[5], { download });
    if (parts.length === 8 && parts[2] === 'cards' && parts[4] === 'answers' && parts[6] === 'images') {
      return serveAnswerImage(env, parts[3], parts[5], parts[7], { download });
    }
    if (parts.length === 6 && parts[2] === 'answers' && parts[4] === 'marked' && parts[5].endsWith('.svg')) {
      return markedSvg(env, parts[3], parts[5].slice(0, -'.svg'.length));
    }
  }
  throw new HttpError(404, 'not found');
}

// route() with errors turned into responses: what fetch() answers, and what the MCP client sees in process.
async function respond(request, env, ctx, deps) {
  try {
    return await route(request, env, ctx, deps);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: 'internal error' }, 500);
  }
}

// The daily cron: back up first, so the backup still holds the image rows the expiry then deletes.
async function runDaily(env, deps) {
  try {
    await runBackup(env, deps);
  } finally {
    await expireImages(env, deps);
  }
}

export function createHandler(overrides = {}) {
  const deps = { fetch: (...a) => fetch(...a), now: () => new Date(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), ...overrides };
  return {
    async fetch(request, env, ctx) {
      useLanguage(env);
      return respond(request, env, ctx, deps);
    },
    async scheduled(event, env, ctx) {
      useLanguage(env);
      const work = event?.cron === BACKUP_CRON ? runDaily(env, deps) : Promise.all([runDueNotices(env, deps), runSlackSync(env, deps)]);
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
      else await work;
    },
  };
}


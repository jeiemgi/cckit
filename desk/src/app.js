// The desk app at /app: one page that loads static/app.js (Svelte, built from app/) and the JSON it reads.
// It sits beside the server-rendered pages and uses the same session, cards and answers. A card's state
// (your turn, sent, replaced) comes from the stored answers, as on the card page.
import { themeIcon } from './theme-icon.js';
import { readBoard } from './board.js';
import { readEnvironments } from './environments.js';
import { agentsNow } from './agents-now.js';
import { PREFIX as AGENT_PREFIX, hasAgent, proxyAgent } from './agent.js';
import { MissingItemsError, StaleCardError, insertAnswer, loadAnswerableCard } from './answers.js';
import { HttpError } from './http.js';
import { renderMarkdown } from './markdown.js';
import { readsByCard } from './reads.js';
import { KINDS, canAnswer, canClose, canSetModels } from './roles.js';
import { scheduleSync } from './slack.js';
import { cardTags } from './cards.js';
import { parseSuggestions, personTags, readSuggestions, writeSuggestions } from './tags.js';
import { readProject, parseProject, writeProject } from './project.js';
import { colours, handleTheme, readTheme, themeCss as cssOfTheme, PRESETS } from './theme.js';
import { handleModels, clients, idsFor } from './settings.js';
import { grantsOf, revokeGrant } from './oauth.js';
import { prototypeUrl } from './prototype.js';
import { listImages } from './images.js';
import { csrfToken } from './session.js';
import { MANIFEST_PATH, THEME_COLORS, iconPath } from './install.js';
import { publicAnswerImage, readAnswerImages } from './answer-images.js';
import { parseProtoNotes } from './proto-notes.js';
import { annotatedRows, imageRows } from './annotated.js';
import { confirmDraft, discardDraft, loadDraft } from './drafts.js';
import { ALL, MAIN, allName, cardDesk, deskCookie, deskKey, deskList, deskSlug, desksOf, mayUseAll, mayUseDesk, switchDesk } from './desks.js';
import { inForce, parseUntil, postpone, today } from './postpone.js';

// A card without rows asks one choice: the app shows it as one question with this id.
const ONE = '_';
const ASKS_NOTHING = ['trace_note'];
const MAX_CARDS = 200;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

// The deployment's secrets vault, when it has one: an https address in DESK_VAULT_URL. The desk
// only links to it; it never reads or stores a secret.
function vaultUrl(env) {
  try {
    const u = new URL(String(env.DESK_VAULT_URL || ''));
    return u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

// JSON with an ETag: a request that sends the same tag in If-None-Match gets an empty 304, so the
// app's refresh every 30 seconds downloads the inbox only when it changed.
async function withEtag(request, body) {
  const text = JSON.stringify(body);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const etag = `"${[...digest.slice(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('')}"`;
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-cache', etag, 'x-content-type-options': 'nosniff' };
  const sent = (request.headers.get('if-none-match') ?? '').split(',').map((t) => t.trim().replace(/^W\//, ''));
  if (sent.includes(etag)) return new Response(null, { status: 304, headers });
  return new Response(text, { status: 200, headers });
}

// A desk's own address: /app/<slug> (desks.js deskSlug).
export const APP_DESK_PATH = /^\/app\/([a-z0-9][a-z0-9-]{0,31})\/?$/;
export const isAppPath = (pathname) => pathname === '/app' || pathname === '/app/' || pathname.startsWith('/app/api/') || (APP_DESK_PATH.test(pathname) && !/^\/app\/api\/?$/.test(pathname));

const parse = (text, fallback) => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};

function option(label, details) {
  const d = details?.[label] ?? {};
  return { label, detail: d.detail ?? null, pros: d.pros ?? [], cons: d.cons ?? [] };
}

// The rows the app asks, one per screen. A card with options and no rows is one row.
// `summary` leaves out what only an opened card shows: each row's text and each option's detail.
function itemsOf(card, summary = false) {
  const items = parse(card.items_json, []);
  if (items.length) {
    return items.map((i) => ({
      id: i.id,
      label: i.label,
      body_html: !summary && i.body_md ? renderMarkdown(i.body_md) : '',
      options: i.options.map((o) => option(o, summary ? null : i.option_details)),
      final: Boolean(i.final),
      pros: i.pros ?? [],
      cons: i.cons ?? [],
      suggestion: i.suggestion ?? null,
      prototype: Boolean(i.prototype),
    }));
  }
  const options = parse(card.options_json, []);
  const details = summary ? {} : parse(card.option_details_json, {});
  return [{ id: ONE, label: card.title, body_html: '', options: options.map((o) => option(o, details)), final: false }];
}

// `extra` carries what the answer put on the card's images and prototype, and the images it attached.
function answerOf(a, single, extra = {}) {
  const base = {
    id: a.id,
    at: a.created_at,
    by: a.answered_by,
    marks: extra.marks ?? [],
    image_notes: parse(a.image_notes_json, {}),
    // Rows marked or noted on their images in this answer: answered, but with no option chosen.
    annotated: extra.annotated ?? [],
    proto_notes: parseProtoNotes(a.proto_notes_json),
    attached: extra.attached ?? [],
  };
  if (single) return { ...base, choices: a.choice ? { [ONE]: a.choice } : {}, notes: a.note ? { [ONE]: a.note } : {} };
  return { ...base, choices: parse(a.choices_json, {}), notes: parse(a.item_notes_json, {}), note: a.note ?? null };
}

async function cardJson(env, card, answers, reads, pre = null) {
  const single = parse(card.items_json, []).length === 0;
  const summary = Boolean(pre?.summary);
  const items = itemsOf(card, summary);
  const marksOf = pre?.marks ?? new Map();
  const attachedOf = pre?.attached ?? new Map();
  const itemIds = items.map((i) => i.id);
  const imgs = pre ? pre.images : await listImages(env.DB, card.id);
  const rows = imageRows(pre ? pre.imageRows : imgs, itemIds);
  const markImages = pre?.markImages ?? marksOf;
  const list = answers.map((a) => answerOf(a, single, {
    marks: marksOf.get(a.id),
    attached: attachedOf.get(a.id),
    annotated: annotatedRows({ marks: markImages.get(a.id), imageNotes: parse(a.image_notes_json, {}) }, rows, itemIds),
  }));
  const last = list.at(-1);
  // An answer that chose no row and noted no row (a card note only) counts as sent whole, as on the
  // server-rendered desk: the person said what they had to say about the card as a whole.
  const noteOnly = last && !single && !Object.keys(last.choices).length && !Object.keys(last.notes).length && !!last.note;
  const pending = noteOnly ? 0 : items.filter((i) => !(last && (Object.hasOwn(last.choices, i.id) || Object.hasOwn(last.notes, i.id) || last.annotated.includes(i.id)))).length;
  const replaced = card.status === 'closed' && card.replaced_by;
  const state = card.status === 'closed' ? (replaced ? 'replaced' : 'closed') : ASKS_NOTHING.includes(card.kind) ? 'read' : pending ? 'your_turn' : 'sent';
  const proto = pre ? pre.proto : await prototypeUrl(env, card.id);
  const versions = pre?.versions ?? [];
  const images = imgs.map((img, i) => ({
    id: img.id,
    src: `/cards/${encodeURIComponent(card.id)}/images/${encodeURIComponent(img.id)}`,
    alt: `Imagen ${i + 1} de ${imgs.length}`,
    width: img.width,
    height: img.height,
    created_at: img.created_at,
    item_id: img.item_id ?? null,
  }));
  return {
    id: card.id,
    // The card's desk: All (desks.js) lists every desk's cards and names each one's.
    desk: card.desk_id ?? MAIN,
    kind: card.kind,
    title: card.title,
    author: card.author ?? card.created_by,
    from: card.requested_from ?? null,
    created_at: card.created_at,
    version: card.version,
    status: replaced ? 'replaced' : card.status === 'closed' ? 'closed' : 'open',
    state,
    pending,
    agent_read: last ? reads.has(answers.at(-1).id) : false,
    why_html: !summary && card.body_md ? renderMarkdown(card.body_md) : '',
    // A summary (the inbox) leaves out the text, the images and the prototype; the app reads the
    // whole card from /app/api/cards/:id when it is opened.
    full: !summary,
    prototype: proto ?? null,
    // The question that shows the prototype: the marked row, else the first (cards made before the mark).
    prototype_item: proto ? (items.find((i) => i.prototype) ?? items[0]).id : null,
    tags: parse(card.tags_json, []),
    links: parse(card.links_json, []),
    // Each earlier version and the agent's note on what it changed when it moved past it.
    edits: versions.map((v) => ({ version: v.version, note: v.note ?? null, at: v.edited_at })),
    // Answers an agent drafted for this person: still to confirm or discard.
    drafts: (pre?.drafts ?? []).map((d) => ({ id: d.id, by: d.drafted_by, choice: d.choice, note: d.note, at: d.created_at, expires_at: d.expires_at, stale: d.card_version !== card.version })),
    replaces: card.replaces ?? null,
    replaced_by: card.replaced_by ?? null,
    // This person put the card off until that day (YYYY-MM-DD, the desk's time zone): it waits out of
    // Pendientes and comes back by itself that day. Not an answer.
    postponed: pre?.postponed ?? null,
    blocking: card.blocking === 1,
    irreversible: card.irreversible === 1,
    items,
    images,
    answers: list,
  };
}

async function answersOf(db, id) {
  const { results } = await db.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid').bind(id).all();
  return results;
}

// A topic is a chain of cards joined by `replaces`: its root is the first round.
function topics(cards) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const rootOf = (c) => {
    let at = c;
    let round = 1;
    const seen = new Set([at.id]);
    while (at.replaces && byId.has(at.replaces) && !seen.has(at.replaces)) {
      at = byId.get(at.replaces);
      seen.add(at.id);
      round += 1;
    }
    return { topic: at.id, round };
  };
  return cards.map((c) => ({ ...c, ...rootOf(c) }));
}

// The desks a list reads: every desk on All, else the person's own.
const listDesks = (env, session) => (session.all ? deskList(env).map((d) => d.id) : [session.desk]);
const deskMarks = (ids) => ids.map(() => '?').join(', ');

// Every live card the person can answer, newest first, with the earlier rounds of each topic.
async function inbox(env, session, deps = {}) {
  const kinds = KINDS.filter((k) => canAnswer(session.role, k));
  if (!kinds.length) return { cards: [] };
  const marks = kinds.map(() => '?').join(', ');
  const desks = listDesks(env, session);
  const { results: live } = await env.DB.prepare(`SELECT * FROM cards WHERE desk_id IN (${deskMarks(desks)}) AND status != 'closed' AND kind IN (${marks}) ORDER BY created_at DESC LIMIT ${MAX_CARDS}`)
    .bind(...desks, ...kinds)
    .all();
  return { cards: await withRounds(env, live, session, { summary: true, now: deps?.now?.() }), me: session.id };
}

// The cards as the app reads them, with the earlier rounds of each chain so a card can show the
// rounds it replaced.
async function withRounds(env, list, session = null, { summary = false, now: clock } = {}) {
  const rows = [...list];
  const have = new Set(rows.map((c) => c.id));
  let wanted = list.map((c) => c.replaces).filter((id) => id && !have.has(id));
  for (let depth = 0; wanted.length && depth < 20; depth += 1) {
    const ids = [...new Set(wanted)];
    const { results } = await env.DB.prepare(`SELECT * FROM cards WHERE id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all();
    for (const c of results) {
      if (!have.has(c.id)) rows.push(c), have.add(c.id);
    }
    wanted = results.map((c) => c.replaces).filter((id) => id && !have.has(id));
  }
  const ids = rows.map((c) => c.id);
  // One query per table for every card, and the prototype checks side by side: the inbox used to
  // make four round trips per card, one after the other.
  const now = (clock ?? new Date()).toISOString();
  const day = today(env, clock ?? new Date());
  // A summary skips the images, the prototype checks (one storage read per card), the versions, the
  // marks and the attached images: only an opened card shows them.
  const none = Promise.resolve(new Map());
  const [answers, reads, images, protos, versions, drafts, marks, attached, imageItems, markImages, postponed] = await Promise.all([
    groupBy(env.DB, 'SELECT * FROM answers WHERE card_id IN ({ids}) ORDER BY created_at, rowid', ids, 'card_id'),
    groupBy(env.DB, 'SELECT a.card_id, r.answer_id, r.read_at FROM answer_reads r JOIN answers a ON a.id = r.answer_id WHERE a.card_id IN ({ids})', ids, 'card_id'),
    summary ? none : groupBy(env.DB, 'SELECT * FROM images WHERE card_id IN ({ids}) ORDER BY created_at, rowid', ids, 'card_id'),
    summary ? Promise.resolve(ids.map(() => null)) : Promise.all(ids.map((id) => prototypeUrl(env, id))),
    summary ? none : groupBy(env.DB, 'SELECT card_id, version, note, edited_at FROM card_versions WHERE card_id IN ({ids}) ORDER BY version', ids, 'card_id'),
    session ? groupBy(env.DB, 'SELECT * FROM answer_drafts WHERE card_id IN ({ids}) AND confirmed_at IS NULL AND discarded_at IS NULL ORDER BY created_at', ids, 'card_id') : new Map(),
    summary ? none : groupBy(
      env.DB,
      `SELECT m.*, a.card_id FROM answer_marks m JOIN answers a ON a.id = m.answer_id WHERE a.card_id IN ({ids})
         AND NOT EXISTS (SELECT 1 FROM withdrawn_marks w WHERE w.answer_id = m.answer_id AND w.image_id = m.image_id AND w.n = m.n)
         ORDER BY m.answer_id, m.image_id, m.n`,
      ids,
      'card_id',
    ),
    summary ? none : groupBy(env.DB, 'SELECT i.*, a.card_id FROM answer_images i JOIN answers a ON a.id = i.answer_id WHERE a.card_id IN ({ids}) ORDER BY i.answer_id, i.n', ids, 'card_id'),
    // A summary still needs which image is in which row and which images were marked, so a row
    // answered by marking its image counts as answered in the inbox too.
    summary ? groupBy(env.DB, 'SELECT id, card_id, item_id FROM images WHERE card_id IN ({ids})', ids, 'card_id') : none,
    summary ? groupBy(
      env.DB,
      `SELECT m.answer_id, m.image_id, a.card_id FROM answer_marks m JOIN answers a ON a.id = m.answer_id WHERE a.card_id IN ({ids})
         AND NOT EXISTS (SELECT 1 FROM withdrawn_marks w WHERE w.answer_id = m.answer_id AND w.image_id = m.image_id AND w.n = m.n)`,
      ids,
      'card_id',
    ) : none,
    session ? groupBy(env.DB, 'SELECT * FROM card_postponements WHERE card_id IN ({ids}) ORDER BY created_at, rowid', ids, 'card_id') : none,
  ]);
  // answer id -> rows, per card.
  const byAnswer = (rows, shape) => {
    const out = new Map();
    for (const r of rows ?? []) {
      if (!out.has(r.answer_id)) out.set(r.answer_id, []);
      out.get(r.answer_id).push(shape(r));
    }
    return out;
  };
  const markOf = (r) => ({ image_id: r.image_id, n: r.n, kind: r.kind, x: r.x, y: r.y, w: r.w, h: r.h, note: r.note });
  const imageOf = (cardId) => (r) => ({ ...publicAnswerImage(cardId, r), src: `/cards/${encodeURIComponent(cardId)}/answers/${encodeURIComponent(r.answer_id)}/images/${r.n}` });
  const mine = (id) => (drafts.get(id) ?? []).filter((d) => d.person_id === session?.id && d.expires_at > now);
  const cards = rows.map((c, i) => cardJson(env, c, answers.get(c.id) ?? [], new Map((reads.get(c.id) ?? []).map((r) => [r.answer_id, r.read_at])), { summary, images: images.get(c.id) ?? [], imageRows: summary ? imageItems.get(c.id) ?? [] : images.get(c.id) ?? [], markImages: summary ? byAnswer(markImages.get(c.id), (r) => ({ image_id: r.image_id })) : null, proto: protos[i], versions: versions.get(c.id) ?? [], drafts: mine(c.id), postponed: inForce((postponed.get(c.id) ?? []).filter((r) => r.person_id === session?.id), day), marks: byAnswer(marks.get(c.id), markOf), attached: byAnswer(attached.get(c.id), imageOf(c.id)) }));
  return topics(await Promise.all(cards));
}

// Rows of `sql` for every id, grouped by `key`. `{ids}` stands for the id placeholders; ids go in chunks
// that stay under D1's limit of bound parameters.
async function groupBy(db, sql, ids, key) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const { results } = await db.prepare(sql.replaceAll('{ids}', chunk.map(() => '?').join(', '))).bind(...chunk).all();
    for (const r of results) {
      if (!out.has(r[key])) out.set(r[key], []);
      out.get(r[key]).push(r);
    }
  }
  return out;
}

const HISTORY_PAGE = 30;

// History: every card that no longer waits for the person, newest first. A replaced round is not a
// row of its own; it is read inside the round that replaced it. `q` matches the title; `before` is
// the created_at of the last row of the previous page.
async function history(env, session, url) {
  const kinds = KINDS.filter((k) => canAnswer(session.role, k));
  if (!kinds.length) return { cards: [], next: null };
  const desks = listDesks(env, session);
  const where = [`desk_id IN (${deskMarks(desks)})`, `kind IN (${kinds.map(() => '?').join(', ')})`, 'replaced_by IS NULL', "(status = 'closed' OR EXISTS (SELECT 1 FROM answers a WHERE a.card_id = cards.id))"];
  const args = [...desks, ...kinds];
  const before = url.searchParams.get('before');
  if (before) where.push('created_at < ?'), args.push(before);
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q) where.push("title LIKE ? ESCAPE '\\'"), args.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  const { results } = await env.DB.prepare(`SELECT * FROM cards WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ${HISTORY_PAGE + 1}`).bind(...args).all();
  const page = results.slice(0, HISTORY_PAGE);
  const next = results.length > HISTORY_PAGE ? page.at(-1).created_at : null;
  const cards = await withRounds(env, page, session);
  const ids = new Set(page.map((c) => c.id));
  // An open card that still waits for a row stays in Pendientes, not here.
  return { cards: cards.filter((c) => !ids.has(c.id) || c.state !== 'your_turn'), next };
}

async function oneCard(env, id, session = null) {
  const card = await env.DB.prepare('SELECT * FROM cards WHERE id = ?').bind(id).first();
  if (!card || (session && card.desk_id !== session.desk)) throw new HttpError(404, 'no such card');
  return (await withRounds(env, [card], session)).find((c) => c.id === id);
}

// An earlier version of a card, as the agent first asked it.
async function cardVersion(env, id, version) {
  const v = await env.DB.prepare('SELECT * FROM card_versions WHERE card_id = ? AND version = ?').bind(id, version).first();
  if (!v) throw new HttpError(404, 'no such version');
  return { version: v.version, title: v.title, why_html: v.body_md ? renderMarkdown(v.body_md) : '', items: itemsOf(v), links: parse(v.links_json, []), at: v.edited_at, note: v.note ?? null };
}

// The person confirms or discards an answer an agent drafted for them.
async function draftAction(request, env, ctx, session, deps, id, action) {
  sameOrigin(request);
  const draft = await loadDraft(env, deps, id, session, { forUse: true });
  if (session.all) session = await onCardDesk(env, session, draft.card_id);
  await cardDesk(env.DB, draft.card_id, session.desk);
  if (action === 'confirm') {
    try {
      await confirmDraft(env, ctx, deps, id, session);
    } catch (e) {
      if (e instanceof StaleCardError) return json({ error: 'stale', card: await oneCard(env, draft.card_id, session) }, 409);
      throw e;
    }
  }
  else await discardDraft(env, deps, id, session);
  return json(await oneCard(env, draft.card_id, session));
}

// The person confirms that a newer card replaces an older one (Borradores suggests it when a newer plan
// came from the same place). The older card closes and points at the newer one, as `replaces` does.
async function markReplaced(request, env, ctx, session, deps, id) {
  sameOrigin(request);
  let data;
  try {
    data = JSON.parse(await request.text());
  } catch {
    throw new HttpError(400, 'body must be JSON');
  }
  const by = typeof data.by === 'string' ? data.by : '';
  const db = env.DB;
  const [card, newer] = await Promise.all([db.prepare('SELECT rowid AS seq, * FROM cards WHERE id = ?').bind(id).first(), db.prepare('SELECT rowid AS seq, * FROM cards WHERE id = ?').bind(by).first()]);
  if (!card || !newer || card.desk_id !== session.desk || newer.desk_id !== session.desk) throw new HttpError(404, 'no such card');
  if (!canClose(session.role, card.kind)) throw new HttpError(403, 'you may not close this card');
  if (card.status === 'closed') throw new HttpError(409, 'card is already closed');
  if (newer.created_at < card.created_at || (newer.created_at === card.created_at && newer.seq <= card.seq)) throw new HttpError(400, 'by must be a newer card');
  await db.prepare("UPDATE cards SET replaced_by = ?1, status = 'closed', closed_at = ?2, closed_by = ?3 WHERE id = ?4")
    .bind(newer.id, (deps?.now?.() ?? new Date()).toISOString(), session.id, card.id).run();
  scheduleSync(env, ctx, deps, card.id);
  return json(await oneCard(env, card.id, session));
}

async function readBody(request) {
  sameOrigin(request);
  try {
    return JSON.parse(await request.text());
  } catch {
    throw new HttpError(400, 'body must be JSON');
  }
}

// The person sets a card's tags; agents set them only when they create the card.
async function setTags(request, env, session, id) {
  const data = await readBody(request);
  const card = await env.DB.prepare('SELECT kind FROM cards WHERE id = ?').bind(id).first();
  if (!card) throw new HttpError(404, 'no such card');
  if (!canAnswer(session.role, card.kind)) throw new HttpError(403, 'you may not change this card');
  const tags = await personTags(env, session.desk, data.tags);
  await env.DB.prepare('UPDATE cards SET tags_json = ? WHERE id = ?').bind(tags.length ? JSON.stringify(tags) : null, id).run();
  return json(await oneCard(env, id, session));
}

// The person puts a card off until a day, or brings it back with `until: null`. Only someone who may
// answer the card may put it off; agents read it on the card and never set it.
async function postponeCard(request, env, session, deps, id) {
  const data = await readBody(request);
  const card = await env.DB.prepare('SELECT kind, status FROM cards WHERE id = ?').bind(id).first();
  if (!card) throw new HttpError(404, 'no such card');
  if (!canAnswer(session.role, card.kind)) throw new HttpError(403, 'you may not put off this card');
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  const now = deps?.now?.() ?? new Date();
  await postpone(env.DB, id, session.id, parseUntil(data.until, env, now), now.toISOString());
  const c = await env.DB.prepare('SELECT * FROM cards WHERE id = ?').bind(id).first();
  return json((await withRounds(env, [c], session, { now })).find((x) => x.id === id));
}

// No red: red is kept for errors. A tag saved as red before that shows with no colour.
export const TAG_COLORS = ['gray', 'blue', 'green', 'amber', 'purple', 'teal', 'pink'];
const COLORS_KEY = 'tag_colors';

async function readColors(db, desk) {
  const row = await db.prepare('SELECT value_json FROM settings WHERE key = ?').bind(deskKey(COLORS_KEY, desk)).first();
  const stored = row ? parse(row.value_json, {}) : {};
  return Object.fromEntries(Object.entries(stored).filter(([, c]) => TAG_COLORS.includes(c)));
}

// One tag's colour, kept for every card that carries the tag. `color: null` drops it (grey again).
async function setColor(request, env, session, deps) {
  const data = await readBody(request);
  if (!canAnswer(session.role, 'plan_draft')) throw new HttpError(403, 'you may not change tag colours');
  const [tag] = cardTags([data.tag]);
  if (data.color !== null && !TAG_COLORS.includes(data.color)) throw new HttpError(400, `color must be one of ${TAG_COLORS.join(', ')} or null`);
  const colors = await readColors(env.DB, session.desk);
  const key = deskKey(COLORS_KEY, session.desk);
  if (data.color === null) delete colors[tag];
  else colors[tag] = data.color;
  const value = JSON.stringify(colors);
  const at = (deps?.now?.() ?? new Date()).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value_json = ?2, updated_at = ?3, updated_by = ?4`,
    ).bind(key, value, at, session.id),
    env.DB.prepare('INSERT INTO settings_history (key, value_json, changed_at, changed_by) VALUES (?, ?, ?, ?)').bind(key, value, at, session.id),
  ]);
  return json({ tag_colors: colors });
}

// The desk's suggested tags (Ajustes › Etiquetas): a start for people and agents, not a limit.
async function setSuggestions(request, env, session, deps) {
  const data = await readBody(request);
  if (!canAnswer(session.role, 'plan_draft')) throw new HttpError(403, 'you may not change the suggested tags');
  const tags = parseSuggestions(data.tags);
  return json({ tag_suggestions: await writeSuggestions(env, session.desk, tags, session.id, (deps?.now?.() ?? new Date()).toISOString()) });
}

// The desks a person may use: id, name (its project name), its theme icon (src/theme-icon.js, or null),
// its logo (the theme icon, else the project logo, else null) and the primary colour of its theme in
// each mode.
// All comes last, with `all: true`, for a person who may use every desk.
async function deskChoices(env, session) {
  const desks = await Promise.all((await desksOf(env, session)).map(async (d) => {
    const [p, t] = await Promise.all([readProject(env, d.id), readTheme(env.DB, d.id)]);
    const [light, dark] = [colours(t, 'light'), colours(t, 'dark')];
    return { id: d.id, slug: deskSlug(env, d.id), name: p.name || d.name || d.id, icon: themeIcon(env, t), logo: themeIcon(env, t) || p.logo || null, color: light.primary, text: light['primary-content'], color_dark: dark.primary, text_dark: dark['primary-content'] };
  }));
  if (await mayUseAll(env, session)) desks.push({ id: ALL, slug: ALL, name: allName(env), all: true, icon: null, logo: null, color: null, text: null, color_dark: null, text_dark: null });
  return desks;
}

// On All a card call acts on the card's own desk: its answers, tags and postponements are stored there,
// where its agent reads them. An unknown card keeps the session, and the desk check answers 404.
async function onCardDesk(env, session, cardId) {
  const row = await env.DB.prepare('SELECT desk_id FROM cards WHERE id = ?').bind(cardId).first();
  if (!row || !(await mayUseDesk(env, session, row.desk_id))) return session;
  return { ...session, desk: row.desk_id };
}

// The person's connected agents (clients approved over MCP): one row per client, its newest grant, so a
// client approved several times shows once. Revoked ones are left out.
async function agentsOf(env, session) {
  const seen = new Set();
  return (await grantsOf(env, session.id))
    .filter((g) => !g.revoked_at && !seen.has(g.name) && seen.add(g.name))
    .map((g) => ({ id: g.id, name: g.name, since: g.created_at, last_used_at: g.last_used_at }));
}

// Settings for the app: one read with every section, and a write per section. The theme and the model
// scales go through the same handlers as /api/settings/*, as this person.
async function settingsRoute(pathname, request, env, session, deps) {
  const method = request.method;
  const who = { type: 'person', id: session.id, role: session.role, desk: session.desk };
  const readJson = async () => readBody(request);
  if (pathname === '/app/api/settings' && method === 'GET') {
    return json({
      editable: canSetModels(session.role),
      project: await readProject(env, session.desk),
      theme: { ...(await readTheme(env.DB, session.desk)), presets: Object.keys(PRESETS), colors: Object.fromEntries(Object.entries(PRESETS).map(([k, v]) => [k, v.light.primary ?? '#166534'])) },
      agents: await agentsOf(env, session),
      connect_url: '/connect',
      model_choices: { usage: Object.fromEntries(clients(env).map((c) => [c.id, idsFor(env, 'usage', c.id)])), api: idsFor(env, 'api') },
    });
  }
  if (pathname === '/app/api/settings/project' && method === 'PUT') {
    if (!canSetModels(session.role)) throw new HttpError(403, 'only an admin may change the project');
    const changes = parseProject(await readBody(request));
    return json(await writeProject(env, changes, session.id, (deps?.now?.() ?? new Date()).toISOString(), session.desk));
  }
  if (pathname === '/app/api/settings/theme') {
    if (method !== 'GET') sameOrigin(request);
    return handleTheme(method, request, env, who, deps, readJson);
  }
  if (pathname === '/app/api/settings/models') {
    if (method !== 'GET') sameOrigin(request);
    return handleModels(method, request, env, who, deps, readJson);
  }
  throw new HttpError(404, 'not found');
}

// JSON from this desk's own page only: a cross-site form cannot send application/json without a
// preflight the desk never allows, and a browser's same-origin fetch says so in Sec-Fetch-Site.
// A form with images can be sent cross-site without a preflight, so it must name this desk as its Origin.
function sameOrigin(request, { files = false } = {}) {
  const type = request.headers.get('content-type') ?? '';
  const multipart = files && type.startsWith('multipart/form-data');
  if (!type.startsWith('application/json') && !multipart) throw new HttpError(415, 'send application/json');
  if (multipart && request.headers.get('origin') !== new URL(request.url).origin) throw new HttpError(403, 'cross-site request');
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') throw new HttpError(403, 'cross-site request');
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'cross-site request');
}

// Sends some rows. The stored answer is the person's whole answer at that moment, so the rows sent
// before are kept and these replace theirs.
async function answer(request, env, ctx, session, deps, id) {
  sameOrigin(request, { files: true });
  // JSON, or a form with the same JSON in `data` and up to five `images` attached to the answer.
  let data;
  let files = [];
  const multipart = (request.headers.get('content-type') ?? '').startsWith('multipart/form-data');
  try {
    if (multipart) {
      const form = await request.formData();
      data = JSON.parse(String(form.get('data') ?? '{}'));
      files = form.getAll('images');
    } else {
      data = JSON.parse(await request.text());
    }
  } catch {
    throw new HttpError(400, 'body must be JSON');
  }
  if (!data || typeof data !== 'object') throw new HttpError(400, 'body must be JSON');
  const attachedImages = await readAnswerImages(files);
  const who = { type: 'person', id: session.id, role: session.role, desk: session.desk };
  const card = await loadAnswerableCard(id, env, who);
  const single = parse(card.items_json, []).length === 0;
  const answers = await answersOf(env.DB, id);
  const own = answers.filter((a) => a.answered_by === session.id).at(-1);
  const sentChoices = data.choices && typeof data.choices === 'object' ? data.choices : {};
  const sentNotes = data.notes && typeof data.notes === 'object' ? data.notes : {};
  const version = data.version ?? card.version;
  // Marks, prototype notes and images belong to the answer they come with, so they are not carried
  // over; image notes are kept like row notes, and replaced one by one.
  const sentImageNotes = data.image_notes && typeof data.image_notes === 'object' && !Array.isArray(data.image_notes) ? data.image_notes : {};
  const extra = {
    marks: Array.isArray(data.marks) && data.marks.length ? data.marks : undefined,
    proto_notes: Array.isArray(data.proto_notes) && data.proto_notes.length ? data.proto_notes : undefined,
    image_notes: Object.keys(sentImageNotes).length || own?.image_notes_json ? { ...parse(own?.image_notes_json, {}), ...sentImageNotes } : undefined,
  };
  const body = single
    ? { choice: sentChoices[ONE] ?? own?.choice ?? null, note: sentNotes[ONE] ?? own?.note ?? null, version, ...extra }
    : {
        choices: { ...parse(own?.choices_json, {}), ...sentChoices },
        item_notes: { ...parse(own?.item_notes_json, {}), ...sentNotes },
        note: typeof data.note === 'string' ? data.note.slice(0, 4000) || null : own?.note ?? null,
        version,
        ...extra,
      };
  try {
    await insertAnswer(card, body, env, ctx, who, deps, attachedImages, { partial: true });
  } catch (e) {
    if (e instanceof StaleCardError) return json({ error: 'stale', card: await oneCard(env, id, session) }, 409);
    if (e instanceof MissingItemsError) throw new HttpError(400, e.message);
    throw e;
  }
  return json(await oneCard(env, id, session));
}

// The person who placed a mark takes it back: {answer_id, image_id, n}. The mark row stays and a
// withdrawn_marks row hides it, as on the card page.
async function withdrawMark(request, env, session, deps, id) {
  sameOrigin(request);
  let data;
  try {
    data = JSON.parse(await request.text());
  } catch {
    throw new HttpError(400, 'body must be JSON');
  }
  const card = await env.DB.prepare('SELECT id, status FROM cards WHERE id = ?').bind(id).first();
  if (!card) throw new HttpError(404, 'no such card');
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  const n = Number(data.n);
  if (!Number.isInteger(n) || typeof data.answer_id !== 'string' || typeof data.image_id !== 'string') throw new HttpError(400, 'answer_id, image_id and n are required');
  const answer = await env.DB.prepare('SELECT card_id, answered_by FROM answers WHERE id = ?').bind(data.answer_id).first();
  if (!answer || answer.card_id !== id) throw new HttpError(404, 'no such answer');
  if (answer.answered_by !== session.id) throw new HttpError(403, 'only who placed a mark can remove it');
  const mark = await env.DB.prepare('SELECT 1 FROM answer_marks WHERE answer_id = ? AND image_id = ? AND n = ?').bind(data.answer_id, data.image_id, n).first();
  if (!mark) throw new HttpError(404, 'no such mark');
  await env.DB.prepare('INSERT OR IGNORE INTO withdrawn_marks (answer_id, image_id, n, withdrawn_by, withdrawn_at) VALUES (?, ?, ?, ?, ?)')
    .bind(data.answer_id, data.image_id, n, session.id, deps.now().toISOString())
    .run();
  return json(await oneCard(env, id, session));
}

function appPage(env, themeCss, themeHash, project, deskId) {
  const title = project.name || 'Desk';
  const icon = project.favicon ? `<link rel="icon" href="${project.favicon.replace(/[<&"]/g, '')}">` : '';
  const theme = themeCss ? `<style>${themeCss}</style>` : '';
  return new Response(
    `<!doctype html><html lang="${env.DESK_LANG === 'es' ? 'es' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${title.replace(/[<&"]/g, '')}</title><meta name="desk" content="${String(deskId).replace(/[<&"]/g, '')}">${icon}<meta name="theme-color" content="${THEME_COLORS.light}"><link rel="manifest" href="${MANIFEST_PATH}"><link rel="apple-touch-icon" href="${iconPath(180)}"><script src="/static/app-mode.js"></script><link rel="stylesheet" href="/static/app.css">${theme}<script type="module" src="/static/app.js"></script></head><body><div id="app"></div></body></html>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': `default-src 'self'; script-src 'self'; img-src 'self' data: https:; style-src 'self'${themeHash ? ` 'sha256-${themeHash}'` : ''}; frame-src https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
      },
    },
  );
}

export async function handleApp(request, env, ctx, deps, person, { themeCss = '', themeHash = '' } = {}) {
  const { pathname } = new URL(request.url);
  const method = request.method;
  // On All (desks.js) the lists read every desk, a card call acts on the card's desk, and what belongs
  // to a desk (settings, theme, tag colours) is the first desk's.
  const all = person.desk === ALL;
  let session = all ? { ...person, desk: MAIN, all: true } : person;
  const shown = all ? ALL : session.desk;
  if ((pathname === '/app' || pathname === '/app/' || APP_DESK_PATH.test(pathname)) && method === 'GET') {
    const [p, t] = await Promise.all([readProject(env, session.desk), readTheme(env.DB, session.desk)]);
    return appPage(env, themeCss, themeHash, { ...p, ...(all ? { name: allName(env) } : {}), favicon: themeIcon(env, t) || p.favicon }, shown);
  }
  // Every card route checks the card's desk first: another desk's card answers 404 (desks.js).
  const anyCard = /^\/app\/api\/cards\/([^/]+)(?:\/|$)/.exec(pathname);
  if (anyCard) {
    let id;
    try {
      id = decodeURIComponent(anyCard[1]);
    } catch {
      throw new HttpError(404, 'no such card');
    }
    if (all) session = await onCardDesk(env, session, id);
    await cardDesk(env.DB, id, session.desk);
  }
  // The desks this person may use, each with its name and colour, for the switcher at the top of the rail.
  if (pathname === '/app/api/desks' && method === 'GET') return json({ current: shown, desks: await deskChoices(env, session) });
  if (pathname === '/app/api/desk' && method === 'POST') {
    const data = await readBody(request);
    const id = await switchDesk(env, session, data.id);
    const res = json({ current: id });
    res.headers.append('set-cookie', deskCookie(id));
    return res;
  }
  if (pathname === '/app/api/inbox' && method === 'GET') return withEtag(request, await inbox(env, session, deps));
  if (pathname === '/app/api/history' && method === 'GET') return json(await history(env, session, new URL(request.url)));
  // Who is signed in and what the app's frame shows: the project's name and the sign-out token.
  // The current desk's colours as a stylesheet: Ajustes loads it after a colour is picked, so the page
  // recolours without a reload (the inline theme <style> is pinned by its CSP hash and cannot change).
  if (pathname === '/app/api/theme.css' && method === 'GET') {
    return new Response(cssOfTheme(await readTheme(env.DB, session.desk)), { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' } });
  }
  if (pathname === '/app/api/me' && method === 'GET') {
    const p = await readProject(env, session.desk);
    return json({ id: session.id, project: all ? allName(env) : p.name || '', logo: themeIcon(env, await readTheme(env.DB, session.desk)) || p.logo, role: session.role, logout_csrf: await csrfToken(env, session, 'logout'), tag_colors: await readColors(env.DB, session.desk), tag_suggestions: await readSuggestions(env, session.desk), vault_url: vaultUrl(env), agent: hasAgent(env), desk: shown, home: session.desk, desks: await deskChoices(env, session) });
  }
  const card = /^\/app\/api\/cards\/([^/]+)$/.exec(pathname);
  if (card && method === 'GET') return json(await oneCard(env, decodeURIComponent(card[1]), session));
  const ver = /^\/app\/api\/cards\/([^/]+)\/versions\/(\d+)$/.exec(pathname);
  if (ver && method === 'GET') return json(await cardVersion(env, decodeURIComponent(ver[1]), Number(ver[2])));
  const drafted = /^\/app\/api\/drafts\/([^/]+)\/(confirm|discard)$/.exec(pathname);
  if (drafted && method === 'POST') return draftAction(request, env, ctx, session, deps, decodeURIComponent(drafted[1]), drafted[2]);
  const old = /^\/app\/api\/cards\/([^/]+)\/replaced$/.exec(pathname);
  if (old && method === 'POST') return markReplaced(request, env, ctx, session, deps, decodeURIComponent(old[1]));
  const later = /^\/app\/api\/cards\/([^/]+)\/postpone$/.exec(pathname);
  if (later && method === 'POST') return postponeCard(request, env, session, deps, decodeURIComponent(later[1]));
  const tagged = /^\/app\/api\/cards\/([^/]+)\/tags$/.exec(pathname);
  if (tagged && method === 'PUT') return setTags(request, env, session, decodeURIComponent(tagged[1]));
  if (pathname === '/app/api/tag-colors' && method === 'PUT') return setColor(request, env, session, deps);
  if (pathname === '/app/api/tag-suggestions' && method === 'PUT') return setSuggestions(request, env, session, deps);
  if (pathname.startsWith(AGENT_PREFIX)) return proxyAgent(request, env, session);
  if (pathname === '/app/api/environments' && method === 'GET') {
    const q = new URL(request.url).searchParams;
    return json(await readEnvironments(env, { fetcher: deps?.fetch || fetch, branch: q.get('branch') || '', page: q.get('page') || 1 }));
  }
  if (pathname === '/app/api/agents/now' && method === 'GET') return json(await agentsNow(env, session));
  if (pathname === '/app/api/board' && method === 'GET') {
    const q = new URL(request.url).searchParams;
    return json(await readBoard(env, { fetcher: deps?.fetch || fetch, stage: q.get('stage') || '', page: q.get('page') || 1 }));
  }
  if (pathname.startsWith('/app/api/settings')) return settingsRoute(pathname, request, env, session, deps);
  const revoke = /^\/app\/api\/agents\/([^/]+)\/revoke$/.exec(pathname);
  if (revoke && method === 'POST') {
    sameOrigin(request);
    if (!(await revokeGrant(env, deps, session.id, decodeURIComponent(revoke[1])))) throw new HttpError(404, 'not found');
    return json({ agents: await agentsOf(env, session) });
  }
  const withdrawn = /^\/app\/api\/cards\/([^/]+)\/marks\/withdraw$/.exec(pathname);
  if (withdrawn && method === 'POST') return withdrawMark(request, env, session, deps, decodeURIComponent(withdrawn[1]));
  const sent = /^\/app\/api\/cards\/([^/]+)\/answer$/.exec(pathname);
  if (sent && method === 'POST') return answer(request, env, ctx, session, deps, decodeURIComponent(sent[1]));
  throw new HttpError(404, 'not found');
}

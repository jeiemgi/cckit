// Desks: one deployment serves several organizations, each with its own cards, agent tokens, name,
// colour theme and tag colours. The list is the deployment's DESKS var, comma-separated `id:Name`
// pairs (`main:Acme,lab:Acme Lab`). The desk `main` always exists: every card and token made before
// desks existed belongs to it.
//
// Who acts on which desk:
//   agent token (dsk_)   its own desk (agent_tokens.desk_id); with X-Desk, a desk agent_token_desks
//                        lists for it (any other X-Desk is refused)
//   MCP client (dsa_)    the desk in the X-Desk header when the approving person may use it, else main
//   person               the desk they picked (X-Desk header, or the desk_current cookie in a browser)
// A person may use `main` with any role, every desk as superadmin, and another desk when desk_members
// lists them. Every card read or write checks the card's desk against the caller's (cardDesk).
//
// All (`all`, at /app/all) is a view for a person who may use every desk: the app lists every desk's
// cards, and each card call acts on the card's own desk. It is never a desk of its own: no card, token
// or setting belongs to it, and the /api callers (agent tokens, MCP clients) can never pick it.
import { HttpError } from './http.js';

export const MAIN = 'main';
export const ALL = 'all';
export const DESK_COOKIE = 'desk_current';
const DESK_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_NAME = 60;

// [{id, name}], main first. A pair with a bad id is skipped; `main` without a name takes the project name.
export function deskList(env = {}) {
  const out = [];
  for (const pair of String(env.DESKS || '').split(',')) {
    const i = pair.indexOf(':');
    const id = (i < 0 ? pair : pair.slice(0, i)).trim();
    const name = (i < 0 ? '' : pair.slice(i + 1)).trim().slice(0, MAX_NAME);
    if (!DESK_ID.test(id) || id === ALL || out.some((d) => d.id === id)) continue;
    out.push({ id, name: name || null });
  }
  const main = out.find((d) => d.id === MAIN) ?? { id: MAIN, name: null };
  return [main, ...out.filter((d) => d.id !== MAIN)];
}

export const deskExists = (env, id) => deskList(env).some((d) => d.id === id);

// A desk's address in the app, /app/<slug>: its id, except main, which takes its name (main:Acme is
// /app/acme) so no URL reads "main". "main" still opens it. "api" and "all" are never a desk's slug.
const slugOf = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
export function deskSlug(env, id) {
  if (id !== MAIN) return id;
  const name = slugOf(deskList(env)[0].name);
  return name && name !== 'api' && name !== ALL && !deskList(env).some((d) => d.id === name) ? name : MAIN;
}
export function deskBySlug(env, slug) {
  if (slug === MAIN) return MAIN;
  return deskList(env).find((d) => deskSlug(env, d.id) === slug)?.id ?? null;
}

// May this person (id, role) use this desk?
export async function mayUseDesk(env, person, deskId) {
  if (!deskExists(env, deskId)) return false;
  if (deskId === MAIN || person.role === 'superadmin') return true;
  const row = await env.DB.prepare('SELECT 1 AS yes FROM desk_members WHERE desk_id = ? AND person_id = ?').bind(deskId, person.id).first();
  return Boolean(row);
}

// All's name in the switcher and the page title.
export const allName = (env) => (env.DESK_LANG === 'es' ? 'Todas las mesas' : 'All desks');

// May this person open All? Only with more than one desk, every one of which they may use.
export async function mayUseAll(env, person) {
  const all = deskList(env);
  return all.length > 1 && (await desksOf(env, person)).length === all.length;
}

// The desks a person may use, in the order of the list.
export async function desksOf(env, person) {
  const all = deskList(env);
  if (person.role === 'superadmin') return all;
  const { results } = await env.DB.prepare('SELECT desk_id FROM desk_members WHERE person_id = ?').bind(person.id).all();
  const mine = new Set([MAIN, ...results.map((r) => r.desk_id)]);
  return all.filter((d) => mine.has(d.id));
}

export function readDeskCookie(request) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === DESK_COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}

// The desk a person acts on. An X-Desk header names it outright and is refused when they may not use
// it; a cookie is a preference, so a desk they lost falls back to main. `all: true` (the app's pages and
// JSON only) also accepts All for a person who may open it.
export async function personDesk(request, env, person, { all = false } = {}) {
  const may = (id) => (id === ALL ? all && mayUseAll(env, person) : mayUseDesk(env, person, id));
  const asked = request.headers.get('x-desk');
  if (asked) {
    if (!(await may(asked))) throw new HttpError(403, `you may not use desk ${asked}`);
    return asked;
  }
  const kept = readDeskCookie(request);
  if (kept && kept !== MAIN && (await may(kept))) return kept;
  return MAIN;
}

// The desks a hand-minted agent token may act on: its own first, then those agent_token_desks adds.
export async function tokenDesks(env, who) {
  const own = who.tokenDesk ?? who.desk;
  const { results } = await env.DB.prepare('SELECT desk_id FROM agent_token_desks WHERE token_id = ? ORDER BY added_at, desk_id').bind(who.id).all();
  return [...new Set([own, ...results.map((r) => r.desk_id)])].filter((d) => deskExists(env, d));
}

// May this caller of /api act on this desk?
export async function callerMayUse(env, who, deskId) {
  if (who.type === 'agent' && who.tokenDesk) return (await tokenDesks(env, who)).includes(deskId);
  if (who.type === 'agent' && who.person) return mayUseDesk(env, { id: who.person, role: who.personRole }, deskId);
  if (who.type === 'agent') return deskId === MAIN;
  return mayUseDesk(env, who, deskId);
}

// The desk of an authenticated caller of /api (see the table at the top).
export async function callerDesk(request, env, who) {
  if (who.type === 'agent' && who.desk) {
    const asked = request.headers.get('x-desk');
    if (!asked || asked === who.desk) return who.desk;
    if (await callerMayUse(env, who, asked)) return asked;
    throw new HttpError(403, `this token may not use desk ${asked}`);
  }
  if (who.type === 'agent' && who.person) {
    const asked = request.headers.get('x-desk');
    if (asked && (await mayUseDesk(env, { id: who.person, role: who.personRole }, asked))) return asked;
    if (asked) throw new HttpError(403, `you may not use desk ${asked}`);
    return MAIN;
  }
  if (who.type === 'agent') return MAIN;
  return personDesk(request, env, who);
}

// The desk a card-id call acts on: the card's own desk when the caller may use it (so a card that
// moved desk keeps its links and waits), else the caller's desk, where cardDesk then answers 404.
export async function deskOfCard(env, who, cardId, fallback) {
  const row = await env.DB.prepare('SELECT desk_id FROM cards WHERE id = ?').bind(cardId).first();
  if (row && row.desk_id !== fallback && (await callerMayUse(env, who, row.desk_id))) return row.desk_id;
  return fallback;
}

// Refuses a card of another desk as if it did not exist, so an id from elsewhere reveals nothing.
export async function cardDesk(db, cardId, desk) {
  const row = await db.prepare('SELECT desk_id FROM cards WHERE id = ?').bind(cardId).first();
  if (!row || row.desk_id !== desk) throw new HttpError(404, 'no such card');
}

// The same for an answer, through its card.
export async function answerDesk(db, answerId, desk) {
  const row = await db.prepare('SELECT c.desk_id FROM answers a JOIN cards c ON c.id = a.card_id WHERE a.id = ?').bind(answerId).first();
  if (!row || row.desk_id !== desk) throw new HttpError(404, 'no such answer');
}

// A per-desk settings key: main keeps the key it always had, so its stored theme and colours stay.
export const deskKey = (key, desk = MAIN) => (desk === MAIN ? key : `${key}@${desk}`);

// Sets the desk cookie for a year; the value is checked against the person every time it is read.
export const deskCookie = (desk) => `${DESK_COOKIE}=${desk}; Path=/; Max-Age=31536000; SameSite=Lax; Secure; HttpOnly`;

// POST {id}: a person switches desk. Answers the desk, with the cookie set.
export async function switchDesk(env, person, id) {
  const may = id === ALL ? await mayUseAll(env, person) : typeof id === 'string' && (await mayUseDesk(env, person, id));
  if (!may) throw new HttpError(403, 'you may not use that desk');
  return id;
}

// PUT /api/desks/:id/members {person_id, member: true|false}: a superadmin adds or removes a member.
export async function setMember(env, who, deskId, data, at) {
  if (who.type !== 'person' || who.role !== 'superadmin') throw new HttpError(403, 'only a superadmin may change desk members');
  if (!deskExists(env, deskId) || deskId === MAIN) throw new HttpError(404, 'no such desk');
  const person = typeof data?.person_id === 'string' ? data.person_id.trim() : '';
  if (!person || person.length > 200) throw new HttpError(400, 'person_id is required');
  if (typeof data.member !== 'boolean') throw new HttpError(400, 'member must be true or false');
  if (data.member) {
    await env.DB.prepare('INSERT OR IGNORE INTO desk_members (desk_id, person_id, added_at, added_by) VALUES (?, ?, ?, ?)').bind(deskId, person, at, who.id).run();
  } else {
    await env.DB.prepare('DELETE FROM desk_members WHERE desk_id = ? AND person_id = ?').bind(deskId, person).run();
  }
  const { results } = await env.DB.prepare('SELECT person_id, added_at, added_by FROM desk_members WHERE desk_id = ? ORDER BY added_at').bind(deskId).all();
  return { desk: deskId, members: results };
}

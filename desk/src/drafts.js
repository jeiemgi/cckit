// Answering from a chat. A chat app signed in with a person's account (oauth.js) lists the cards that wait
// for that person and drafts an answer. A draft is not an answer: the person opens its desk link, signed in
// with their own session, and presses Confirm. Nothing the app holds can confirm it, so a model cannot
// answer for the person even if it sees every response the desk sends it.

import { inForce, today } from './postpone.js';
import { StaleCardError, answerFields, insertAnswer, loadAnswerableCard, loadCard } from './answers.js';
import { HttpError, json } from './http.js';
import { canAnswer, isRole } from './roles.js';

export const DRAFT_SECONDS = 24 * 60 * 60;
const PENDING_LIMIT = 50;

// The person behind an OAuth access token, with the role they had when they approved the app. A hand-minted
// agent token (dsk_) has no person, so it gets 403.
function personOf(who) {
  if (who.type !== 'agent' || !who.person) {
    throw new HttpError(403, 'only a chat app signed in with a person\'s account can do this');
  }
  if (!isRole(who.personRole)) throw new HttpError(403, 'sign in again from the chat app to list and draft answers');
  return { id: who.person, role: who.personRole };
}

const cardLink = (origin, id) => `${origin}/cards/${encodeURIComponent(id)}`;

// GET /api/me/pending: the open cards the person may answer, newest first.
export async function myPending(env, who, origin, desk = 'main') {
  const person = personOf(who);
  const { results } = await env.DB.prepare(
    "SELECT id, kind, title, options_json, created_by, created_at, conversation_title FROM cards WHERE status = 'open' AND desk_id = ? ORDER BY created_at DESC, id LIMIT 500",
  ).bind(desk).all();
  // Cards this person put off wait out of the list until their day, as in the app's Pendientes.
  const { results: later } = await env.DB.prepare('SELECT * FROM card_postponements WHERE person_id = ? ORDER BY created_at, rowid').bind(person.id).all();
  const day = today(env, new Date());
  const off = new Set([...Map.groupBy(later, (r) => r.card_id)].filter(([, list]) => inForce(list, day)).map(([id]) => id));
  const cards = results
    .filter((c) => canAnswer(person.role, c.kind) && !off.has(c.id))
    .slice(0, PENDING_LIMIT)
    .map(({ options_json, ...c }) => ({ ...c, options: JSON.parse(options_json), url: cardLink(origin, c.id) }));
  return json({ person: person.id, cards });
}

// POST /api/cards/:id/drafts {choice?, note?}: stores a draft and returns the link the person confirms it on.
export async function proposeAnswer(cardId, data, env, who, deps, origin) {
  const person = personOf(who);
  const card = await loadCard(env.DB, cardId);
  if (!canAnswer(person.role, card.kind)) throw new HttpError(403, `role ${person.role} may not answer ${card.kind} cards`);
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  if (card.items_required) throw new HttpError(409, 'this card asks a choice for every item: answer it on the desk');
  const { choice, note } = answerFields(card, data);
  if (choice === null && note === null) throw new HttpError(400, 'send a choice or a note');
  const id = crypto.randomUUID();
  const now = deps.now();
  const expires = new Date(now.getTime() + DRAFT_SECONDS * 1000).toISOString();
  await env.DB.prepare(
    `INSERT INTO answer_drafts (id, card_id, grant_id, drafted_by, person_id, card_version, choice, note, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, card.id, who.grant, who.client, person.id, card.version, choice, note, now.toISOString(), expires)
    .run();
  return json(
    {
      draft_id: id,
      confirm_url: `${origin}/drafts/${id}`,
      expires_at: expires,
      saved: false,
      next: 'Not an answer yet. Give the person confirm_url: they open it on the desk and press Confirm.',
    },
    201,
  );
}

// The draft a signed-in person opens. Another person's draft is 403, an expired one 410, a used one 409.
export async function loadDraft(env, deps, id, session, { forUse = false } = {}) {
  const draft = await env.DB.prepare('SELECT * FROM answer_drafts WHERE id = ?').bind(id).first();
  if (!draft) throw new HttpError(404, 'no such draft');
  if (draft.person_id !== session.id) throw new HttpError(403, 'this draft is for another person');
  if (forUse) {
    if (draft.confirmed_at || draft.discarded_at) throw new HttpError(409, 'this draft was already confirmed or discarded');
    if (draft.expires_at <= deps.now().toISOString()) throw new HttpError(410, 'this draft expired');
  }
  return draft;
}

// Confirm: the person's own session answers the card with the draft's choice and note. The draft is claimed
// first, so a double submit stores one answer. A card edited after the draft was written voids it: the person
// answers the new version on the card.
export async function confirmDraft(env, ctx, deps, id, session) {
  const draft = await loadDraft(env, deps, id, session, { forUse: true });
  const who = { type: 'person', id: session.id, role: session.role };
  const card = await loadAnswerableCard(draft.card_id, env, who);
  if (draft.card_version !== card.version) throw new StaleCardError(card.version);
  answerFields(card, draft);
  const claimed = await env.DB.prepare(
    'UPDATE answer_drafts SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL AND discarded_at IS NULL',
  )
    .bind(deps.now().toISOString(), id)
    .run();
  if (!claimed.meta || claimed.meta.changes !== 1) throw new HttpError(409, 'this draft was already confirmed or discarded');
  let answer;
  try {
    answer = await insertAnswer(
      card, { choice: draft.choice, note: draft.note, version: draft.card_version }, env, ctx, who, deps, [], { draftedBy: draft.drafted_by },
    );
  } catch (e) {
    // Nothing was saved, so the draft is open again.
    await env.DB.prepare('UPDATE answer_drafts SET confirmed_at = NULL WHERE id = ?').bind(id).run();
    throw e;
  }
  await env.DB.prepare('UPDATE answer_drafts SET answer_id = ? WHERE id = ?').bind(answer.id, id).run();
  return { card, answer };
}

export async function discardDraft(env, deps, id, session) {
  const draft = await loadDraft(env, deps, id, session, { forUse: true });
  await env.DB.prepare('UPDATE answer_drafts SET discarded_at = ? WHERE id = ? AND confirmed_at IS NULL AND discarded_at IS NULL')
    .bind(deps.now().toISOString(), id)
    .run();
  return draft;
}

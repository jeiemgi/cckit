// Storing an answer. The JSON route and the page both go through here, so the rules, the
// append-only insert and the notice are written once.

import { HttpError } from './http.js';
import { cardImageIds, markStatements, validateMarks } from './marks.js';
import { deliver, enqueueStatement, noticeTargets } from './notice.js';
import { canAnswer } from './roles.js';

export const MAX_NOTE_BYTES = 16 * 1024;
const encoder = new TextEncoder();

export const text = (value, name, { max, required = false } = {}) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `${name} is required`);
    return null;
  }
  if (typeof value !== 'string') throw new HttpError(400, `${name} must be a string`);
  if (max && value.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  return value;
};

// `marks` are the answer's rows from answer_marks (see marks.js). marks_json is the column the first
// schema had; nothing writes it now and it is left out of the answer.
export const serializeAnswer = (row, marks = []) => {
  const { marks_json, ...rest } = row;
  return { ...rest, marks: marks.map(({ answer_id, ...m }) => m) };
};

export async function loadCard(db, id) {
  const row = await db.prepare('SELECT * FROM cards WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'no such card');
  return row;
}

// Loads the card and checks that this person may answer it now.
export async function loadAnswerableCard(id, env, who) {
  if (who.type !== 'person') throw new HttpError(403, 'agents do not answer');
  const card = await loadCard(env.DB, id);
  if (!canAnswer(who.role, card.kind)) {
    throw new HttpError(403, `role ${who.role} may not answer ${card.kind} cards`);
  }
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  return card;
}

const marksGiven = (raw) => raw !== undefined && raw !== null && !(Array.isArray(raw) && raw.length === 0);

// Validates `data` ({choice, note, marks}), appends the answer and its marks in one batch, queues and sends
// the notices. `marks` is a list of {image_id, kind, x, y, w?, h?, note}.
// Checks a choice and a note against the card. Used for answers and for drafts of them.
export function answerFields(card, data) {
  const choice = text(data.choice, 'choice', { max: 200 });
  const note = text(data.note, 'note');
  if (note && encoder.encode(note).length > MAX_NOTE_BYTES) throw new HttpError(400, 'note is longer than 16 KiB');
  const options = JSON.parse(card.options_json);
  if (choice !== null && options.length > 0 && !options.includes(choice)) {
    throw new HttpError(400, 'choice is not one of the card options');
  }
  return { choice, note };
}

// `draftedBy` names the chat app that drafted an answer the person confirmed (see drafts.js).
export async function insertAnswer(card, data, env, ctx, who, deps, { draftedBy = null } = {}) {
  const id = card.id;
  const { choice, note } = answerFields(card, data);
  const marks = validateMarks(data.marks, marksGiven(data.marks) ? await cardImageIds(env.DB, id) : new Set());
  if (choice === null && note === null && marks.length === 0) throw new HttpError(400, 'send a choice, a note or marks');

  const answerId = crypto.randomUUID();
  const notices = noticeTargets(env, card).map((t) => ({ ...t, id: crypto.randomUUID() }));
  const now = deps.now();
  const batch = [
    env.DB.prepare(
      `INSERT INTO answers (id, card_id, choice, note, answered_by, answered_by_role, created_at, drafted_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(answerId, id, choice, note, who.id, who.role, now.toISOString(), draftedBy),
    ...markStatements(env.DB, answerId, marks),
    env.DB.prepare("UPDATE cards SET status = 'answered' WHERE id = ?").bind(id),
  ];
  for (const n of notices) batch.push(enqueueStatement(env.DB, { ...n, answerId, cardId: id, now }));
  await env.DB.batch(batch);

  if (notices.length) {
    const send = Promise.all(notices.map((n) => deliver(n.id, env, deps).catch(() => false)));
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(send);
    else await send;
  }
  return env.DB.prepare('SELECT * FROM answers WHERE id = ?').bind(answerId).first();
}

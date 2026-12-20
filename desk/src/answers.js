// Storing an answer. The JSON route and the page both go through here, so the rules, the
// append-only insert and the notice are written once.

import { HttpError } from './http.js';
import { deliver, enqueueStatement } from './notice.js';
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

export const serializeAnswer = (row) => {
  const { marks_json, ...rest } = row;
  return { ...rest, marks: marks_json === null ? null : JSON.parse(marks_json) };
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

// Validates `data` ({choice, note, marks}), appends the answer, queues and sends the notice.
export async function insertAnswer(card, data, env, ctx, who, deps) {
  const id = card.id;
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
  return env.DB.prepare('SELECT * FROM answers WHERE id = ?').bind(answerId).first();
}

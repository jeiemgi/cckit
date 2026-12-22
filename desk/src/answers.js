// Storing an answer. The JSON route and the page both go through here, so the rules, the
// append-only insert and the notice are written once.

import { answerImageKey } from './answer-images.js';
import { HttpError } from './http.js';
import { bucketOf } from './images.js';
import { cardImageIds, markStatements, validateMarks } from './marks.js';
import { deliver, enqueueStatement, noticeTargets } from './notice.js';
import { canAnswer } from './roles.js';
import { scheduleSync } from './slack.js';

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
export const serializeAnswer = (row, marks = [], images = []) => {
  const { marks_json, choices_json, ...rest } = row;
  return { ...rest, choices: JSON.parse(choices_json), marks: marks.map(({ answer_id, ...m }) => m), images };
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

// The card changed after the person read it, so their answer is not stored.
export class StaleCardError extends HttpError {
  constructor(version) {
    super(409, `the card changed: version ${version} is current`, { version });
  }
}

// The version the person read. A request without one read version 1: the only version there was to read
// before cards could be edited.
function versionRead(raw) {
  if (raw === undefined || raw === null || raw === '') return 1;
  if (!/^\d+$/.test(String(raw))) throw new HttpError(400, 'version must be a whole number');
  return Number(raw);
}

// A card with items_required was answered with rows left empty.
export class MissingItemsError extends HttpError {
  constructor(missing) {
    super(400, `choices: every item needs one (missing: ${missing.join(', ')})`);
  }
}

// {item_id: option} for the rows the person chose, in the card's order.
function itemChoices(card, given) {
  const items = JSON.parse(card.items_json);
  const chosen = given ?? {};
  if (typeof chosen !== 'object' || Array.isArray(chosen)) throw new HttpError(400, 'choices must be an object of item id to option');
  const ids = new Set(items.map((i) => i.id));
  if (Object.keys(chosen).some((id) => !ids.has(id))) throw new HttpError(400, 'choices names an item the card does not have');
  const picked = items.filter((i) => Object.hasOwn(chosen, i.id));
  for (const i of picked) {
    if (!i.options.includes(chosen[i.id])) throw new HttpError(400, `choices.${i.id} is not one of that item's options`);
  }
  if (card.items_required && picked.length < items.length) {
    throw new MissingItemsError(items.filter((i) => !Object.hasOwn(chosen, i.id)).map((i) => i.id));
  }
  return Object.fromEntries(picked.map((i) => [i.id, chosen[i.id]]));
}

// Checks a choice, the item choices and a note against the card. Used for answers and for drafts of them.
export function answerFields(card, data) {
  const choice = text(data.choice, 'choice', { max: 200 });
  const note = text(data.note, 'note');
  if (note && encoder.encode(note).length > MAX_NOTE_BYTES) throw new HttpError(400, 'note is longer than 16 KiB');
  const options = JSON.parse(card.options_json);
  if (choice !== null && options.length > 0 && !options.includes(choice)) {
    throw new HttpError(400, 'choice is not one of the card options');
  }
  return { choice, note, choices: itemChoices(card, data.choices) };
}

// Validates `data` ({choice, choices, note, marks, version}), appends the answer, its marks and its images, queues and sends
// the notices. `marks` is a list of {image_id, kind, x, y, w?, h?, note}. `images` is what readAnswerImages
// returned; it is not part of `data`, so a JSON request cannot set it. Nothing is saved if a part fails.
// `draftedBy` names the chat app that drafted an answer the person confirmed (see drafts.js).
export async function insertAnswer(card, data, env, ctx, who, deps, images = [], { draftedBy = null } = {}) {
  const id = card.id;
  if (versionRead(data.version) !== card.version) throw new StaleCardError(card.version);
  const { choice, note, choices } = answerFields(card, data);
  const marks = validateMarks(data.marks, marksGiven(data.marks) ? await cardImageIds(env.DB, id) : new Set());
  if (choice === null && note === null && Object.keys(choices).length === 0 && marks.length === 0 && images.length === 0) {
    throw new HttpError(400, 'send a choice, item choices, a note, marks or images');
  }

  const answerId = crypto.randomUUID();
  const notices = noticeTargets(env, card).map((t) => ({ ...t, id: crypto.randomUUID() }));
  const now = deps.now();
  const batch = [
    env.DB.prepare(
      `INSERT INTO answers (id, card_id, choice, note, answered_by, answered_by_role, created_at, card_version, answered_via, slack_user_id, drafted_by, choices_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(answerId, id, choice, note, who.id, who.role, now.toISOString(), card.version, who.via === 'slack' ? 'slack' : 'desk', who.via === 'slack' ? who.slackUserId : null, draftedBy, JSON.stringify(choices)),
    ...markStatements(env.DB, answerId, marks),
    env.DB.prepare("UPDATE cards SET status = 'answered' WHERE id = ?").bind(id),
  ];
  for (const n of notices) batch.push(enqueueStatement(env.DB, { ...n, answerId, cardId: id, now }));
  const files = images.map((image, i) => ({ ...image, n: i + 1, key: answerImageKey(answerId, i + 1, image.type) }));
  for (const f of files) {
    batch.push(
      env.DB.prepare('INSERT INTO answer_images (answer_id, n, content_type, bytes, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(answerId, f.n, f.type, f.bytes.length, now.toISOString()),
    );
  }
  // The objects go first, so a saved answer never names an image that is not there.
  const bucket = files.length ? bucketOf(env) : null;
  try {
    for (const f of files) await bucket.put(f.key, f.bytes, { httpMetadata: { contentType: f.type } });
    await env.DB.batch(batch);
  } catch (e) {
    if (bucket) await bucket.delete(files.map((f) => f.key)).catch(() => {});
    // The answers_current_version trigger: an edit landed after the card was loaded.
    const { version } = await loadCard(env.DB, id);
    if (version !== card.version) throw new StaleCardError(version);
    throw e;
  }

  if (notices.length) {
    const send = Promise.all(notices.map((n) => deliver(n.id, env, deps).catch(() => false)));
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(send);
    else await send;
  }
  scheduleSync(env, ctx, deps, id);
  return env.DB.prepare('SELECT * FROM answers WHERE id = ?').bind(answerId).first();
}

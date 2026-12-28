// Storing an answer. The JSON route and the page both go through here, so the rules, the
// append-only insert and the notice are written once.

import { answerImageKey } from './answer-images.js';
import { HttpError } from './http.js';
import { bucketOf } from './images.js';
import { cardImageIds, markStatements, validateMarks } from './marks.js';
import { parseProtoNotes, validateProtoNotes } from './proto-notes.js';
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
  const { marks_json, choices_json, item_notes_json, image_notes_json, proto_notes_json, ...rest } = row;
  return {
    ...rest,
    choices: JSON.parse(choices_json),
    item_notes: JSON.parse(item_notes_json ?? '{}'),
    image_notes: JSON.parse(image_notes_json ?? '{}'),
    proto_notes: parseProtoNotes(proto_notes_json),
    marks: marks.map(({ answer_id, ...m }) => m),
    images,
  };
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
  // A card of another desk is not there for this person (desks.js).
  if (who.desk && card.desk_id !== who.desk) throw new HttpError(404, 'no such card');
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
// A note (on the card or on a row) lets the person send anyway: they say why a row is left open.
export class MissingItemsError extends HttpError {
  constructor(missing, labels = missing) {
    super(400, `choices: every item needs one, or send a note (missing: ${missing.join(', ')})`);
    this.labels = labels;
  }
}

// {item_id: option} for the rows the person chose, in the card's order.
function itemChoices(card, given, required = card.items_required) {
  const items = JSON.parse(card.items_json);
  const chosen = given ?? {};
  if (typeof chosen !== 'object' || Array.isArray(chosen)) throw new HttpError(400, 'choices must be an object of item id to option');
  const ids = new Set(items.map((i) => i.id));
  if (Object.keys(chosen).some((id) => !ids.has(id))) throw new HttpError(400, 'choices names an item the card does not have');
  const picked = items.filter((i) => Object.hasOwn(chosen, i.id));
  for (const i of picked) {
    if (!i.options.includes(chosen[i.id])) throw new HttpError(400, `choices.${i.id} is not one of that item's options`);
  }
  if (required && picked.length < items.length) {
    const missing = items.filter((i) => !Object.hasOwn(chosen, i.id));
    throw new MissingItemsError(missing.map((i) => i.id), missing.map((i) => i.label));
  }
  return Object.fromEntries(picked.map((i) => [i.id, chosen[i.id]]));
}

export const MAX_ITEM_NOTE_BYTES = 4 * 1024;

// {item_id: note} for the rows the person wrote a note on, in the card's order. Blank notes are dropped.
export function itemNotes(card, given) {
  const items = JSON.parse(card.items_json);
  const notes = given ?? {};
  if (typeof notes !== 'object' || Array.isArray(notes)) throw new HttpError(400, 'item_notes must be an object of item id to note');
  const ids = new Set(items.map((i) => i.id));
  if (Object.keys(notes).some((id) => !ids.has(id))) throw new HttpError(400, 'item_notes names an item the card does not have');
  const kept = [];
  for (const i of items) {
    if (!Object.hasOwn(notes, i.id)) continue;
    const value = notes[i.id];
    if (value === null || value === '') continue;
    if (typeof value !== 'string') throw new HttpError(400, `item_notes.${i.id} must be a string`);
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (encoder.encode(trimmed).length > MAX_ITEM_NOTE_BYTES) throw new HttpError(400, `item_notes.${i.id} is longer than 4 KiB`);
    kept.push([i.id, trimmed]);
  }
  return Object.fromEntries(kept);
}

// {image_id: note} for the card's images the person wrote a note beside. `imageIds` are the card's images in
// their order; blank notes are dropped.
export function imageNotes(imageIds, given) {
  const notes = given ?? {};
  if (typeof notes !== 'object' || Array.isArray(notes)) throw new HttpError(400, 'image_notes must be an object of image id to note');
  const ids = new Set(imageIds);
  if (Object.keys(notes).some((id) => !ids.has(id))) throw new HttpError(400, 'image_notes names an image the card does not have');
  const kept = [];
  for (const id of imageIds) {
    if (!Object.hasOwn(notes, id)) continue;
    const value = notes[id];
    if (value === null || value === '') continue;
    if (typeof value !== 'string') throw new HttpError(400, `image_notes.${id} must be a string`);
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (encoder.encode(trimmed).length > MAX_ITEM_NOTE_BYTES) throw new HttpError(400, `image_notes.${id} is longer than 4 KiB`);
    kept.push([id, trimmed]);
  }
  return Object.fromEntries(kept);
}

const imageIdsOf = async (db, cardId) =>
  (await db.prepare('SELECT id FROM images WHERE card_id = ? ORDER BY created_at, rowid').bind(cardId).all()).results.map((r) => r.id);

// Checks a choice, the item choices and a note against the card. Used for answers and for drafts of them.
export function answerFields(card, data, { otherNotes = false, partial = false } = {}) {
  const choice = text(data.choice, 'choice', { max: 200 });
  const note = text(data.note, 'note');
  if (note && encoder.encode(note).length > MAX_NOTE_BYTES) throw new HttpError(400, 'note is longer than 16 KiB');
  const options = JSON.parse(card.options_json);
  if (choice !== null && options.length > 0 && !options.includes(choice)) {
    throw new HttpError(400, 'choice is not one of the card options');
  }
  const notesByItem = itemNotes(card, data.item_notes);
  const explained = note !== null || Object.keys(notesByItem).length > 0 || otherNotes;
  return { choice, note, choices: itemChoices(card, data.choices, card.items_required && !explained && !partial), itemNotes: notesByItem };
}

// Validates `data` ({choice, choices, item_notes, note, marks, proto_notes, version}), appends the answer, its marks and its images, queues and sends
// the notices. `marks` is a list of {image_id, kind, x, y, w?, h?, note}. `images` is what readAnswerImages
// returned; it is not part of `data`, so a JSON request cannot set it. Nothing is saved if a part fails.
// `draftedBy` names the chat app that drafted an answer the person confirmed (see drafts.js).
export async function insertAnswer(card, data, env, ctx, who, deps, images = [], { draftedBy = null, partial = false } = {}) {
  const id = card.id;
  if (versionRead(data.version) !== card.version) throw new StaleCardError(card.version);
  const notesByImage = imageNotes(data.image_notes ? await imageIdsOf(env.DB, id) : [], data.image_notes);
  const { choice, note, choices, itemNotes: notesByItem } = answerFields(card, data, { otherNotes: Object.keys(notesByImage).length > 0, partial });
  const marks = validateMarks(data.marks, marksGiven(data.marks) ? await cardImageIds(env.DB, id) : new Set());
  const protoNotes = validateProtoNotes(data.proto_notes);
  const empty = choice === null && note === null && Object.keys(choices).length === 0 && Object.keys(notesByItem).length === 0
    && Object.keys(notesByImage).length === 0;
  if (empty && marks.length === 0 && images.length === 0 && protoNotes.length === 0) {
    throw new HttpError(400, 'send a choice, item choices, item notes, image notes, a note, marks, prototype notes or images');
  }

  const answerId = crypto.randomUUID();
  const notices = noticeTargets(env, card).map((t) => ({ ...t, id: crypto.randomUUID() }));
  const now = deps.now();
  const batch = [
    env.DB.prepare(
      `INSERT INTO answers (id, card_id, choice, note, answered_by, answered_by_role, created_at, card_version, answered_via, slack_user_id, drafted_by, choices_json, item_notes_json, image_notes_json, proto_notes_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(answerId, id, choice, note, who.id, who.role, now.toISOString(), card.version, who.via === 'slack' ? 'slack' : 'desk', who.via === 'slack' ? who.slackUserId : null, draftedBy, JSON.stringify(choices), JSON.stringify(notesByItem), JSON.stringify(notesByImage), protoNotes.length ? JSON.stringify(protoNotes) : null),
    // The answer replaces what this person had saved section by section.
    env.DB.prepare('DELETE FROM answer_progress WHERE card_id = ? AND person_id = ?').bind(id, who.id),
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

// What a person saved on a card before sending it (see migrations/0014_section_notes.sql). `data` has the
// same fields as an answer; rows may be left empty whatever items_required says. Saving replaces the row.
export async function saveProgress(card, data, env, who, now) {
  if (versionRead(data.version) !== card.version) throw new StaleCardError(card.version);
  const choice = text(data.choice, 'choice', { max: 200 });
  const options = JSON.parse(card.options_json);
  if (choice !== null && options.length > 0 && !options.includes(choice)) throw new HttpError(400, 'choice is not one of the card options');
  const note = text(data.note, 'note');
  if (note && encoder.encode(note).length > MAX_NOTE_BYTES) throw new HttpError(400, 'note is longer than 16 KiB');
  const choices = itemChoices(card, data.choices, false);
  const notes = itemNotes(card, data.item_notes);
  const byImage = imageNotes(data.image_notes ? await imageIdsOf(env.DB, card.id) : [], data.image_notes);
  await env.DB.prepare(
    `INSERT INTO answer_progress (card_id, person_id, choice, choices_json, item_notes_json, image_notes_json, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (card_id, person_id) DO UPDATE SET choice = excluded.choice, choices_json = excluded.choices_json,
       item_notes_json = excluded.item_notes_json, image_notes_json = excluded.image_notes_json, note = excluded.note, updated_at = excluded.updated_at`,
  ).bind(card.id, who.id, choice, JSON.stringify(choices), JSON.stringify(notes), JSON.stringify(byImage), note, now.toISOString()).run();
  return { choice, choices, item_notes: notes, image_notes: byImage, note, updated_at: now.toISOString() };
}

// The person's saved progress on a card, or null. A choice the card no longer offers (it was edited) is dropped.
export async function loadProgress(db, card, personId) {
  const row = await db.prepare('SELECT * FROM answer_progress WHERE card_id = ? AND person_id = ?').bind(card.id, personId).first();
  if (!row) return null;
  const items = new Map(JSON.parse(card.items_json).map((i) => [i.id, i]));
  const choices = Object.fromEntries(Object.entries(JSON.parse(row.choices_json)).filter(([id, o]) => items.get(id)?.options.includes(o)));
  const notes = Object.fromEntries(Object.entries(JSON.parse(row.item_notes_json)).filter(([id]) => items.has(id)));
  const images = new Set(await imageIdsOf(db, card.id));
  const byImage = Object.fromEntries(Object.entries(JSON.parse(row.image_notes_json ?? '{}')).filter(([id]) => images.has(id)));
  const options = JSON.parse(card.options_json);
  return { choice: options.includes(row.choice) ? row.choice : null, choices, item_notes: notes, image_notes: byImage, note: row.note, updated_at: row.updated_at };
}

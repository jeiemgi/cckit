// The fields an agent writes on a card, validated the same way on create and on edit, and the edit itself:
// the replaced version is kept in card_versions and the card keeps its id and link.

import { text } from './answers.js';
import { HttpError } from './http.js';

export const MAX_TITLE = 200;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_OPTIONS = 10;
const MAX_LINKS = 20;
const MAX_EDIT_NOTE = 300;
export const EDITABLE_FIELDS = ['title', 'body_md', 'options', 'links'];
const encoder = new TextEncoder();

export function httpsUrl(value, name) {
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

export const cardTitle = (value) => text(value, 'title', { max: MAX_TITLE, required: true });

export function cardBody(value) {
  const body = text(value ?? '', 'body_md') ?? '';
  if (encoder.encode(body).length > MAX_BODY_BYTES) throw new HttpError(400, 'body_md is longer than 64 KiB');
  return body;
}

export function cardOptions(value) {
  const options = value ?? [];
  if (!Array.isArray(options) || options.length > MAX_OPTIONS) {
    throw new HttpError(400, `options must be a list of at most ${MAX_OPTIONS} strings`);
  }
  for (const o of options) text(o, 'option', { max: 200, required: true });
  return options;
}

export function cardLinks(value) {
  const links = value ?? [];
  if (!Array.isArray(links) || links.length > MAX_LINKS) {
    throw new HttpError(400, `links must be a list of at most ${MAX_LINKS} URLs`);
  }
  return links.map((l) => httpsUrl(l, 'link'));
}

// Replaces the given fields of an open card. `data` is {title?, body_md?, options?, links?, note}. The copy of
// the old version and the update go in one batch, and both only match the version this request read, so an
// answer or another edit that arrived meanwhile wins.
export async function editCard(db, card, data, who, now) {
  if (who.type !== 'agent' || card.created_by_kind !== 'agent' || card.created_by !== who.name) {
    throw new HttpError(403, 'only the agent that created a card may edit it');
  }
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  const answered = () => new HttpError(409, 'answered: post a new card');
  if (card.status !== 'open') throw answered();

  const note = (text(data.note, 'note') ?? '').trim();
  if (!note) throw new HttpError(400, 'note is required');
  if (note.length > MAX_EDIT_NOTE) throw new HttpError(400, `note is longer than ${MAX_EDIT_NOTE} characters`);

  const given = (name) => data[name] !== undefined && data[name] !== null;
  const next = {
    title: given('title') ? cardTitle(data.title) : card.title,
    body_md: given('body_md') ? cardBody(data.body_md) : card.body_md,
    options_json: given('options') ? JSON.stringify(cardOptions(data.options)) : card.options_json,
    links_json: given('links') ? JSON.stringify(cardLinks(data.links)) : card.links_json,
  };
  if (Object.entries(next).every(([k, v]) => v === card[k])) {
    throw new HttpError(400, `change at least one of ${EDITABLE_FIELDS.join(', ')}`);
  }

  const unchanged = "id = ? AND version = ? AND status = 'open'";
  const [, updated] = await db.batch([
    db
      .prepare(
        `INSERT INTO card_versions (card_id, version, title, body_md, options_json, links_json, note, edited_by, edited_at)
         SELECT id, version, title, body_md, options_json, links_json, ?, ?, ? FROM cards WHERE ${unchanged}`,
      )
      .bind(note, who.name, now.toISOString(), card.id, card.version),
    db
      .prepare(`UPDATE cards SET title = ?, body_md = ?, options_json = ?, links_json = ?, version = version + 1 WHERE ${unchanged}`)
      .bind(next.title, next.body_md, next.options_json, next.links_json, card.id, card.version),
  ]);
  if (updated.meta.changes === 0) throw new HttpError(409, 'the card was answered, closed or edited meanwhile: read it again');
}

// The earlier versions of a card, oldest first.
export async function listVersions(db, cardId) {
  const { results } = await db.prepare('SELECT * FROM card_versions WHERE card_id = ? ORDER BY version').bind(cardId).all();
  return results;
}

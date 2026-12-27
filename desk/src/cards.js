// The fields an agent writes on a card, validated the same way on create and on edit, and the edit itself:
// the replaced version is kept in card_versions and the card keeps its id and link.

import { text } from './answers.js';
import { HttpError } from './http.js';

export const MAX_TITLE = 200;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_OPTIONS = 10;
const MAX_LINKS = 20;
const MAX_EDIT_NOTE = 300;
const MAX_ITEMS = 50;
const MAX_ITEM_LABEL = 200;
const MIN_ITEM_OPTIONS = 2;
const MAX_ITEM_OPTIONS = 8;
const MAX_ITEM_OPTION = 60;
const ITEM_ID = /^[a-z0-9_-]{1,64}$/;
const ITEM_KEYS = ['id', 'label', 'options', 'body_md', 'final', 'option_details', 'pros', 'cons', 'suggestion'];
const MAX_DETAIL = 500;
const MAX_POINTS = 5;
const MAX_POINT = 160;
const MAX_ITEM_BODY_BYTES = 8 * 1024;
const MAX_ITEMS_BODY_BYTES = 64 * 1024;
export const EDITABLE_FIELDS = ['title', 'body_md', 'options', 'links', 'items', 'items_required'];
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

// A long card with several rows is answered section by section: each row's text goes in that row's
// body_md, beside its choice. Refused: two or more rows, none with its own text, and a card body longer
// than this, which means the rows' texts sit together above every choice.
export const MAX_SHARED_BODY_CHARS = 1500;

export function cardShape(body, items) {
  if (items.length < 2 || items.some((i) => i.body_md) || body.length <= MAX_SHARED_BODY_CHARS) return;
  throw new HttpError(
    400,
    `this card has ${items.length} items and a body_md of ${body.length} characters, with no item body_md: put each decision's text in its item's body_md (shown right above its options) and keep body_md for the context they share (at most ${MAX_SHARED_BODY_CHARS} characters when no item has a body_md)`,
  );
}

// An option is a string, or {label, detail?, pros?, cons?}: what the option does in a few sentences, and up to
// five short pros and cons. The answer names the option by its label either way.
function pointList(list, name) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > MAX_POINTS) throw new HttpError(400, `${name} must be a list of at most ${MAX_POINTS} strings`);
  return list.map((p, i) => plainLine(p, `${name}[${i}]`, MAX_POINT));
}

function optionEntry(o, name, label) {
  if (typeof o === 'string') return { label: label(o, name), details: null };
  if (o === null || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some((k) => !['label', 'detail', 'pros', 'cons'].includes(k))) {
    throw new HttpError(400, `${name} must be a string or an object with label and optionally detail, pros and cons`);
  }
  const points = (list, what) => pointList(list, `${name}.${what}`);
  const detail = o.detail === undefined || o.detail === null || o.detail === '' ? null : text(o.detail, `${name}.detail`, { max: MAX_DETAIL });
  const details = { detail, pros: points(o.pros, 'pros'), cons: points(o.cons, 'cons') };
  const empty = !details.detail && details.pros.length === 0 && details.cons.length === 0;
  return { label: label(o.label, `${name}.label`), details: empty ? null : details };
}

// [labels, {label: details} or null] from a list of options as the request sent them.
function splitOptions(list, name, label) {
  const entries = list.map((o, i) => optionEntry(o, `${name}[${i}]`, label));
  const details = Object.fromEntries(entries.filter((e) => e.details).map((e) => [e.label, e.details]));
  return [entries.map((e) => e.label), Object.keys(details).length ? details : null];
}

const cardOptionLabel = (v, name) => text(v, name, { max: 200, required: true });

export function cardOptions(value) {
  return cardOptionsWithDetails(value)[0];
}

// The card's options as labels, and what the agent said about each ({label: {detail, pros, cons}} or null).
export function cardOptionsWithDetails(value) {
  const options = value ?? [];
  if (!Array.isArray(options) || options.length > MAX_OPTIONS) {
    throw new HttpError(400, `options must be a list of at most ${MAX_OPTIONS} strings or objects`);
  }
  return splitOptions(options, 'options', cardOptionLabel);
}

export function cardLinks(value) {
  const links = value ?? [];
  if (!Array.isArray(links) || links.length > MAX_LINKS) {
    throw new HttpError(400, `links must be a list of at most ${MAX_LINKS} URLs`);
  }
  return links.map((l) => httpsUrl(l, 'link'));
}

// One line of plain text: an item's label or one of its options.
function plainLine(value, name, max) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${name} must be a non-empty string`);
  if (value.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  if (/\p{Cc}/u.test(value)) throw new HttpError(400, `${name} must be one line of plain text`);
  return value;
}

// The rows of a card that asks one choice per item: [{id, label, options}].
export function cardItems(value) {
  const items = value ?? [];
  if (!Array.isArray(items) || items.length > MAX_ITEMS) {
    throw new HttpError(400, `items must be a list of at most ${MAX_ITEMS} objects`);
  }
  const ids = new Set();
  const rows = items.map((item, i) => {
    const at = `items[${i}]`;
    if (item === null || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some((k) => !ITEM_KEYS.includes(k))) {
      throw new HttpError(400, `${at} must be an object with id, label, options and optionally body_md, final, pros, cons and suggestion`);
    }
    const { id, label, options: given, body_md, final } = item;
    if (typeof id !== 'string' || !ITEM_ID.test(id)) throw new HttpError(400, `${at}.id must be 1 to 64 characters of a-z, 0-9, _ or -`);
    if (ids.has(id)) throw new HttpError(400, `${at}.id "${id}" is used twice`);
    ids.add(id);
    plainLine(label, `${at}.label`, MAX_ITEM_LABEL);
    if (!Array.isArray(given) || given.length < MIN_ITEM_OPTIONS || given.length > MAX_ITEM_OPTIONS) {
      throw new HttpError(400, `${at}.options must be a list of ${MIN_ITEM_OPTIONS} to ${MAX_ITEM_OPTIONS} strings or objects`);
    }
    const [options, inline] = splitOptions(given, `${at}.options`, (v, name) => plainLine(v, name, MAX_ITEM_OPTION));
    if (new Set(options).size !== options.length) throw new HttpError(400, `${at}.options repeats an option`);
    // option_details as GET returned it (an edit that sends the row back unchanged) counts like inline objects.
    let kept = null;
    if (item.option_details !== undefined && item.option_details !== null) {
      if (typeof item.option_details !== 'object' || Array.isArray(item.option_details)) throw new HttpError(400, `${at}.option_details must be an object keyed by option`);
      kept = splitOptions(Object.entries(item.option_details).filter(([o]) => options.includes(o)).map(([o, d]) => ({ label: o, ...d })), `${at}.option_details`, (v) => v)[1];
    }
    const details = inline || kept ? { option_details: { ...kept, ...inline } } : {};
    // A row's own pros, cons and suggestion: drawn under its text with the same green plus and red minus.
    const pros = pointList(item.pros, `${at}.pros`);
    const cons = pointList(item.cons, `${at}.cons`);
    if (pros.length) details.pros = pros;
    if (cons.length) details.cons = cons;
    if (item.suggestion !== undefined && item.suggestion !== null && item.suggestion !== '') details.suggestion = text(item.suggestion, `${at}.suggestion`, { max: MAX_DETAIL });
    // final: true is the decision itself. It is sent with its own button, never by a change elsewhere.
    if (final !== undefined && typeof final !== 'boolean') throw new HttpError(400, `${at}.final must be true or false`);
    const mark = final ? { final: true } : {};
    // A row with body_md is a section: its own text, shown above its choice.
    if (body_md === undefined || body_md === null || body_md === '') return { id, label, options: [...options], ...mark, ...details };
    if (typeof body_md !== 'string') throw new HttpError(400, `${at}.body_md must be a string`);
    if (encoder.encode(body_md).length > MAX_ITEM_BODY_BYTES) throw new HttpError(400, `${at}.body_md is longer than 8 KiB`);
    return { id, label, options: [...options], body_md, ...mark, ...details };
  });
  const total = rows.reduce((n, r) => n + (r.body_md ? encoder.encode(r.body_md).length : 0), 0);
  if (total > MAX_ITEMS_BODY_BYTES) throw new HttpError(400, 'items body_md together is longer than 64 KiB');
  return rows;
}

// items_required for a card with these items; `value` is what the request sent.
export function cardItemsRequired(value, items) {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'boolean') throw new HttpError(400, 'items_required must be true or false');
  if (value && items.length === 0) throw new HttpError(400, 'items_required needs items');
  return value ? 1 : 0;
}

// Replaces the given fields of an open card. `data` is {title?, body_md?, options?, links?, items?, items_required?, note}. The copy of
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
  const [options, optionDetails] = given('options') ? cardOptionsWithDetails(data.options) : [null, null];
  const next = {
    title: given('title') ? cardTitle(data.title) : card.title,
    body_md: given('body_md') ? cardBody(data.body_md) : card.body_md,
    options_json: given('options') ? JSON.stringify(options) : card.options_json,
    option_details_json: given('options') ? (optionDetails ? JSON.stringify(optionDetails) : null) : (card.option_details_json ?? null),
    links_json: given('links') ? JSON.stringify(cardLinks(data.links)) : card.links_json,
    items_json: given('items') ? JSON.stringify(cardItems(data.items)) : card.items_json,
  };
  const items = JSON.parse(next.items_json);
  if (given('body_md') || given('items')) cardShape(next.body_md, items);
  // A card left without items has no rows to require.
  next.items_required = given('items_required') ? cardItemsRequired(data.items_required, items) : items.length ? card.items_required : 0;
  if (Object.entries(next).every(([k, v]) => v === card[k])) {
    throw new HttpError(400, `change at least one of ${EDITABLE_FIELDS.join(', ')}`);
  }

  const unchanged = "id = ? AND version = ? AND status = 'open'";
  const [, updated] = await db.batch([
    db
      .prepare(
        `INSERT INTO card_versions (card_id, version, title, body_md, options_json, option_details_json, links_json, items_json, items_required, note, edited_by, edited_at)
         SELECT id, version, title, body_md, options_json, option_details_json, links_json, items_json, items_required, ?, ?, ? FROM cards WHERE ${unchanged}`,
      )
      .bind(note, who.name, now.toISOString(), card.id, card.version),
    db
      .prepare(`UPDATE cards SET title = ?, body_md = ?, options_json = ?, option_details_json = ?, links_json = ?, items_json = ?, items_required = ?, version = version + 1 WHERE ${unchanged}`)
      .bind(next.title, next.body_md, next.options_json, next.option_details_json, next.links_json, next.items_json, next.items_required, card.id, card.version),
  ]);
  if (updated.meta.changes === 0) throw new HttpError(409, 'the card was answered, closed or edited meanwhile: read it again');
}

// The earlier versions of a card, oldest first.
export async function listVersions(db, cardId) {
  const { results } = await db.prepare('SELECT * FROM card_versions WHERE card_id = ? ORDER BY version').bind(cardId).all();
  return results;
}

// Words a card's reader should not need to know: the names of the tools and steps behind the work.
// Matched as whole words, case ignored.
export const INTERNAL_WORDS = ['PR', 'pull request', 'gate', 'staging', 'Storybook', 'juez', 'judge', 'worktree', 'branch', 'rama', 'merge', 'CI', 'commit', 'lint', 'MCP', 'D1', 'wrangler'];
const internalRe = new RegExp(`(^|[^\\p{L}\\p{N}])(${INTERNAL_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu');

// The card writing rules (README, "Writing a card"): one question per row, in plain words, with a line
// on why it matters. A card that breaks them is still created; each warning names the row to fix.
export function cardWarnings(items) {
  const warnings = [];
  for (const item of items) {
    const where = { item: item.id };
    const found = internalRe.exec(`${item.label}\n${item.body_md ?? ''}`);
    if (found) warnings.push({ ...where, rule: 'plain_words', message: `row ${item.id} uses "${found[2]}": say what it means for the reader instead of its internal name` });
    if ((item.label.match(/\?/g) ?? []).length > 1) warnings.push({ ...where, rule: 'one_question', message: `row ${item.id} asks more than one question in its label: split it into rows` });
    if (!item.body_md?.trim()) warnings.push({ ...where, rule: 'why', message: `row ${item.id} has no body_md: add a line on why this decision matters` });
  }
  return warnings;
}

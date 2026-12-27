// Notes a person pins on a card's prototype. The hosted script on the prototype host draws the pins and
// posts each note to the card page, which keeps the list in the answer form's `proto_notes` field.
// A note is {n, id, page, x, y, target, note}: `page` is the prototype file it sits on, `x` and `y` are
// fractions of that page's full width and height, and `target` is the text of what was clicked.

import { HttpError } from './http.js';

export const MAX_PROTO_NOTES = 50;
export const MAX_PROTO_NOTE = 1000;
export const MAX_TARGET = 120;
const PAGE = /^[a-zA-Z0-9._/-]{1,200}$/;
const ID = /^[a-zA-Z0-9_-]{1,40}$/;

const isFraction = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const round = (v) => Math.round(v * 1e4) / 1e4;

// `raw` is what the caller sent: a list, or null. Returns the list to store, numbered from 1 in the order
// sent. A note with no text is dropped; anything malformed is a 400 that names the note.
export function validateProtoNotes(raw) {
  if (raw === undefined || raw === null || raw === '') return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'proto_notes must be a list');
  if (raw.length > MAX_PROTO_NOTES) throw new HttpError(400, `at most ${MAX_PROTO_NOTES} prototype notes per answer`);
  const kept = [];
  raw.forEach((p, i) => {
    const at = `proto_notes[${i}]`;
    if (p === null || typeof p !== 'object' || Array.isArray(p)) throw new HttpError(400, `${at} must be an object`);
    if (typeof p.page !== 'string' || !PAGE.test(p.page) || p.page.includes('..')) throw new HttpError(400, `${at}.page is not a prototype file`);
    if (!isFraction(p.x) || !isFraction(p.y)) throw new HttpError(400, `${at}.x and y must be numbers from 0 to 1`);
    if (typeof (p.note ?? '') !== 'string' || typeof (p.target ?? '') !== 'string') throw new HttpError(400, `${at}.note and target must be strings`);
    const note = String(p.note ?? '').trim();
    if (note.length > MAX_PROTO_NOTE) throw new HttpError(400, `${at}.note is longer than ${MAX_PROTO_NOTE} characters`);
    if (!note) return;
    const target = String(p.target ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TARGET);
    const id = typeof p.id === 'string' && ID.test(p.id) ? p.id : `n${kept.length + 1}`;
    kept.push({ n: kept.length + 1, id, page: p.page, x: round(p.x), y: round(p.y), target, note });
  });
  return kept;
}

export const parseProtoNotes = (json) => {
  try {
    const list = JSON.parse(json ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

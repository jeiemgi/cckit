// Marks: points and boxes an answer puts on a card's images. Validation, storage and the SVG shapes
// that the card page (faded history) and the builders' SVG route both draw.

import { HttpError } from './http.js';

export const MAX_MARKS = 50;
export const MAX_MARK_NOTE = 1000;
export const KINDS = ['point', 'box'];
// Fractions come from a browser's floating point arithmetic; this much overshoot is rounding, not intent.
const EPSILON = 1e-9;

const isFraction = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const isPositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

// `raw` is what the caller sent, `imageIds` the ids of the card's images. Returns rows ready to store,
// with `n` counted from 1 per image in the order sent. Anything wrong is a 400 that names the mark.
export function validateMarks(raw, imageIds) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'marks must be a list');
  if (raw.length > MAX_MARKS) throw new HttpError(400, `at most ${MAX_MARKS} marks per answer`);
  const counts = new Map();
  return raw.map((m, i) => {
    const at = `marks[${i}]`;
    if (m === null || typeof m !== 'object' || Array.isArray(m)) throw new HttpError(400, `${at} must be an object`);
    if (typeof m.image_id !== 'string' || !imageIds.has(m.image_id)) {
      throw new HttpError(400, `${at}.image_id is not an image of this card`);
    }
    if (!KINDS.includes(m.kind)) throw new HttpError(400, `${at}.kind must be one of ${KINDS.join(', ')}`);
    if (!isFraction(m.x) || !isFraction(m.y)) throw new HttpError(400, `${at}.x and y must be numbers from 0 to 1`);
    let w = null;
    let h = null;
    if (m.kind === 'box') {
      if (!isPositive(m.w) || !isPositive(m.h)) throw new HttpError(400, `${at}.w and h must be numbers above 0`);
      if (m.x + m.w > 1 + EPSILON || m.y + m.h > 1 + EPSILON) throw new HttpError(400, `${at} reaches past the image`);
      w = Math.min(m.w, 1 - m.x);
      h = Math.min(m.h, 1 - m.y);
    }
    let note = m.note ?? '';
    if (typeof note !== 'string') throw new HttpError(400, `${at}.note must be a string`);
    note = note.trim();
    if (note.length > MAX_MARK_NOTE) throw new HttpError(400, `${at}.note is longer than ${MAX_MARK_NOTE} characters`);
    const n = (counts.get(m.image_id) ?? 0) + 1;
    counts.set(m.image_id, n);
    return { image_id: m.image_id, n, kind: m.kind, x: m.x, y: m.y, w, h, note };
  });
}

export async function cardImageIds(db, cardId) {
  const { results } = await db.prepare('SELECT id FROM images WHERE card_id = ?').bind(cardId).all();
  return new Set(results.map((r) => r.id));
}

export const markStatements = (db, answerId, marks) =>
  marks.map((m) =>
    db
      .prepare('INSERT INTO answer_marks (answer_id, image_id, n, kind, x, y, w, h, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(answerId, m.image_id, m.n, m.kind, m.x, m.y, m.w, m.h, m.note),
  );

const publicMark = (r) => ({ image_id: r.image_id, n: r.n, kind: r.kind, x: r.x, y: r.y, w: r.w, h: r.h, note: r.note });

// A Map from answer id to its marks, for every answer of a card.
export async function marksByAnswer(db, cardId) {
  const { results } = await db
    .prepare(
      `SELECT m.* FROM answer_marks m JOIN answers a ON a.id = m.answer_id
        WHERE a.card_id = ? AND NOT EXISTS (SELECT 1 FROM withdrawn_marks w WHERE w.answer_id = m.answer_id AND w.image_id = m.image_id AND w.n = m.n)
        ORDER BY m.answer_id, m.image_id, m.n`,
    )
    .bind(cardId)
    .all();
  const map = new Map();
  for (const r of results) {
    if (!map.has(r.answer_id)) map.set(r.answer_id, []);
    map.get(r.answer_id).push({ ...publicMark(r), answer_id: r.answer_id });
  }
  return map;
}

export async function answerMarks(db, answerId) {
  const { results } = await db
    .prepare(`SELECT m.* FROM answer_marks m WHERE m.answer_id = ? AND NOT EXISTS (SELECT 1 FROM withdrawn_marks w WHERE w.answer_id = m.answer_id AND w.image_id = m.image_id AND w.n = m.n) ORDER BY m.image_id, m.n`)
    .bind(answerId)
    .all();
  return results.map(publicMark);
}

// ---- SVG shapes -------------------------------------------------------------------------------

const num = (v) => String(Math.round(v * 100) / 100);
export const markRadius = (width, height) => Math.max(10, Math.round(Math.min(width, height) * 0.02));

// XML text and attribute escaping. `>` is escaped, so `]]>` can never appear. Characters XML 1.0 forbids
// become spaces.
export function escXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// SVG source for the marks of one image of `width` x `height` pixels. Presentation attributes only,
// so the page's style-src hash never has to know about it.
export function markShapes(marks, width, height, { opacity = 1, color = '#e00000' } = {}) {
  const r = markRadius(width, height);
  const font = Math.round(r * 1.3);
  const label = (n, x, y) =>
    `<text x="${num(x)}" y="${num(y)}" font-family="sans-serif" font-size="${font}" font-weight="700" text-anchor="middle" dominant-baseline="central" fill="${color}" stroke="#ffffff" stroke-width="${num(font / 8)}" paint-order="stroke">${escXml(n)}</text>`;
  const out = [];
  for (const m of marks) {
    if (m.kind === 'point') {
      const cx = m.x * width;
      const cy = m.y * height;
      out.push(
        `<g opacity="${opacity}"><circle cx="${num(cx)}" cy="${num(cy)}" r="${r}" fill="${color}" fill-opacity="0.25" stroke="${color}" stroke-width="${num(r / 5)}"/>${label(m.n, cx, cy)}</g>`,
      );
    } else {
      const bx = m.x * width;
      const by = m.y * height;
      out.push(
        `<g opacity="${opacity}"><rect x="${num(bx)}" y="${num(by)}" width="${num(m.w * width)}" height="${num(m.h * height)}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="${num(r / 5)}"/>${label(m.n, bx + r, by + r)}</g>`,
      );
    }
  }
  return out.join('');
}

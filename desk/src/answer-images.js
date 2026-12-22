// Images a person attaches to an answer: the checks, the R2 keys, the list agents read, and serving.
// The page is the only way in; agents only read.

import { HttpError } from './http.js';
import { MAX_IMAGE_BYTES, bucketOf, detectImage, imageResponse } from './images.js';

export const MAX_ANSWER_IMAGES = 5;
export const ANSWER_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const ascii = (b, i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

// GIF: the signature, then the logical screen's width and height. Answers take it; cards do not.
const isGif = (b) => b.length >= 13 && (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) && (b[6] | b[7]) > 0 && (b[8] | b[9]) > 0;

// The type the bytes are, whatever the browser declared. Null when they are none of the four.
export const answerImageType = (bytes) => detectImage(bytes)?.type ?? (isGif(bytes) ? 'image/gif' : null);

// The form's files as [{bytes, type}]. Every file is checked before anything is stored.
export async function readAnswerImages(files) {
  // A file field nobody used sends one part with no name and no bytes.
  const chosen = files.filter((f) => typeof f !== 'string' && (f.size > 0 || f.name));
  if (chosen.length > MAX_ANSWER_IMAGES) throw new HttpError(400, `an answer takes at most ${MAX_ANSWER_IMAGES} images`);
  if (chosen.some((f) => f.size > MAX_IMAGE_BYTES)) throw new HttpError(413, 'image is larger than 5 MB');
  return Promise.all(
    chosen.map(async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = answerImageType(bytes);
      if (!type) throw new HttpError(415, 'attach only PNG, JPEG, WebP or GIF images');
      return { bytes, type };
    }),
  );
}

export const answerImageKey = (answerId, n, type) => `answers/${answerId}/${n}.${type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length)}`;

// What agents see: the url is a desk API route that takes their bearer token.
export const publicAnswerImage = (cardId, row) => ({
  n: row.n,
  url: `/api/cards/${cardId}/answers/${row.answer_id}/images/${row.n}`,
  content_type: row.content_type,
  bytes: row.bytes,
});

// answer id -> its images, for every answer of a card.
export async function answerImagesByAnswer(db, cardId) {
  const { results } = await db
    .prepare(
      'SELECT i.* FROM answer_images i JOIN answers a ON a.id = i.answer_id WHERE a.card_id = ? ORDER BY i.answer_id, i.n',
    )
    .bind(cardId)
    .all();
  const out = new Map();
  for (const row of results) {
    if (!out.has(row.answer_id)) out.set(row.answer_id, []);
    out.get(row.answer_id).push(publicAnswerImage(cardId, row));
  }
  return out;
}

export async function answerImages(db, cardId, answerId) {
  return (await answerImagesByAnswer(db, cardId)).get(answerId) ?? [];
}

// GET .../answers/:answer_id/images/:n. The caller has already been allowed to read cards.
export async function serveAnswerImage(env, cardId, answerId, n, { download = false } = {}) {
  const row = await env.DB.prepare(
    `SELECT i.*, c.title FROM answer_images i
       JOIN answers a ON a.id = i.answer_id JOIN cards c ON c.id = a.card_id
      WHERE i.answer_id = ? AND i.n = ? AND a.card_id = ?`,
  )
    .bind(answerId, /^[1-9]$/.test(n) ? Number(n) : 0, cardId)
    .first();
  if (!row) throw new HttpError(404, 'no such image');
  const object = await bucketOf(env).get(answerImageKey(row.answer_id, row.n, row.content_type));
  if (!object) throw new HttpError(404, 'no such image');
  return imageResponse(object, row, download ? { title: row.title, n: row.n } : null);
}

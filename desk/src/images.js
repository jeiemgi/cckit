// Images on cards: the type and size check, R2 storage, serving, the builders' SVG, and expiry.

import { HttpError } from './http.js';
import { escXml, markShapes } from './marks.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_CARD = 20;
export const EXPIRY_DAYS = 90;
export const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const EXPIRY_PAGE = 100;

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u32be = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const ascii = (b, i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

// PNG: the 8-byte signature, then the IHDR chunk whose first two fields are width and height.
export function parsePng(b) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || !sig.every((v, i) => b[i] === v) || !ascii(b, 12, 'IHDR')) return null;
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

// JPEG: walk the marker segments to the first start-of-frame (SOF) one, which holds height and width.
export function parseJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i += 1; // fill byte
    } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2; // markers with no length
    } else if (marker === 0xd9 || marker === 0xda) {
      return null; // end of image or start of scan before any frame header
    } else {
      const length = u16be(b, i + 2);
      if (length < 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (length < 8 || i + 9 > b.length) return null;
        return { width: u16be(b, i + 7), height: u16be(b, i + 5) };
      }
      i += 2 + length;
    }
  }
  return null;
}

// WebP: a RIFF container; the first chunk is lossy (VP8 ), lossless (VP8L) or extended (VP8X).
export function parseWebp(b) {
  if (b.length < 30 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP')) return null;
  if (ascii(b, 12, 'VP8 ')) {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, 'VP8X')) return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  return null;
}

// What the bytes are, whatever the header says. Null when they are none of the three types.
export function detectImage(bytes) {
  const found = [
    ['image/png', parsePng(bytes)],
    ['image/jpeg', parseJpeg(bytes)],
    ['image/webp', parseWebp(bytes)],
  ].find(([, dims]) => dims);
  if (!found) return null;
  const [type, { width, height }] = found;
  if (!(width > 0 && height > 0)) return null;
  return { type, width, height };
}

// Reads a request body, refusing it as soon as it passes `max` bytes.
export async function readCapped(request, max, tooLarge = 'image is larger than 5 MB') {
  const declared = Number.parseInt(request.headers.get('content-length') || '', 10);
  if (Number.isFinite(declared) && declared > max) throw new HttpError(413, tooLarge);
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new HttpError(413, tooLarge);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const publicImage = (row) => ({
  id: row.id,
  card_id: row.card_id,
  content_type: row.content_type,
  bytes: row.bytes,
  width: row.width,
  height: row.height,
  created_at: row.created_at,
  created_by: row.created_by,
  item_id: row.item_id ?? null,
  path: `/api/cards/${row.card_id}/images/${row.id}`,
});

export async function listImages(db, cardId) {
  const { results } = await db.prepare('SELECT * FROM images WHERE card_id = ? ORDER BY created_at, rowid').bind(cardId).all();
  return results;
}

export const serializeImages = (rows) => rows.map(publicImage);

export const bucketOf = (env) => {
  if (!env.IMAGES) throw new HttpError(503, 'image storage is not configured');
  return env.IMAGES;
};

// The row (item) an image belongs to: null for the whole card, else the id of one of the card's items.
export function imageItem(card, value) {
  if (value === null || value === undefined || value === '') return null;
  const ids = JSON.parse(card.items_json || '[]').map((i) => i.id);
  if (typeof value !== 'string' || !ids.includes(value)) {
    throw new HttpError(400, `item must be the id of one of this card's items (${ids.join(', ') || 'it has none'}), or empty for the whole card`);
  }
  return value;
}

// The request body as one image: its type header, size, and bytes that match the header.
async function readImageBody(request) {
  const declared = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES.includes(declared)) throw new HttpError(415, 'content-type must be image/png, image/jpeg or image/webp');
  const bytes = await readCapped(request, MAX_IMAGE_BYTES);
  if (bytes.length === 0) throw new HttpError(400, 'empty body');
  const found = detectImage(bytes);
  if (!found || found.type !== declared) throw new HttpError(415, 'the bytes are not the image type the header names');
  return { bytes, found };
}

// POST /api/cards/:id/images[?item=<item id>]. The caller has already been allowed to create on this card.
export async function uploadImage(request, card, env, who, deps, item = null) {
  const itemId = imageItem(card, item);
  const bucket = bucketOf(env);
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  const { bytes, found } = await readImageBody(request);
  const { count } = await env.DB.prepare('SELECT count(*) AS count FROM images WHERE card_id = ?').bind(card.id).first();
  if (count >= MAX_IMAGES_PER_CARD) throw new HttpError(409, `a card holds at most ${MAX_IMAGES_PER_CARD} images`);

  const id = crypto.randomUUID();
  const key = `cards/${card.id}/${id}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: found.type } });
  try {
    await env.DB.prepare(
      `INSERT INTO images (id, card_id, r2_key, content_type, bytes, width, height, created_at, created_by, item_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, card.id, key, found.type, bytes.length, found.width, found.height, deps.now().toISOString(),
        who.type === 'agent' ? who.name : who.id, itemId)
      .run();
  } catch (e) {
    await bucket.delete(key).catch(() => {});
    throw e;
  }
  const row = await env.DB.prepare('SELECT * FROM images WHERE id = ?').bind(id).first();
  return publicImage(row);
}

// PATCH /api/cards/:id/images/:image_id {item_id}: moves an image already on the card into one row's
// section, or back to the whole card with null. The caller has already been allowed to change this card.
export async function setImageItem(card, imageId, data, env) {
  if (card.status === 'closed') throw new HttpError(409, 'card is closed');
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, 'item_id')) throw new HttpError(400, 'send item_id: an item id, or null for the whole card');
  const row = await env.DB.prepare('SELECT * FROM images WHERE id = ? AND card_id = ?').bind(imageId, card.id).first();
  if (!row) throw new HttpError(404, 'no such image');
  const itemId = imageItem(card, data.item_id);
  await env.DB.prepare('UPDATE images SET item_id = ? WHERE id = ?').bind(itemId, imageId).run();
  return publicImage({ ...row, item_id: itemId });
}

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

// The card title as a file name: ASCII letters and digits joined by dashes.
export const titleSlug = (title) =>
  String(title)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join('-')
    .slice(0, 60) || 'card';

// A stored image as a response. `download` is {title, n} to send it as a file, else it shows in the browser.
export function imageResponse(object, row, download = null) {
  return new Response(object.body, {
    headers: {
      'content-type': row.content_type,
      'content-length': String(row.bytes),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': download
        ? `attachment; filename="${titleSlug(download.title)}-${download.n}.${EXTENSIONS[row.content_type]}"`
        : 'inline',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
}

// Deleting and replacing change what the person reads, so both stop once the card has an answer:
// an answer's marks point at the image they were drawn on.
async function openImageRow(card, imageId, env) {
  if (card.status !== 'open') throw new HttpError(409, 'the card has an answer or is closed: post a new card');
  const row = await env.DB.prepare('SELECT * FROM images WHERE id = ? AND card_id = ?').bind(imageId, card.id).first();
  if (!row) throw new HttpError(404, 'no such image');
  return row;
}

// DELETE /api/cards/:id/images/:image_id. The caller has already been allowed to change the card's images.
export async function deleteImage(card, imageId, env) {
  const row = await openImageRow(card, imageId, env);
  await env.DB.prepare('DELETE FROM images WHERE id = ?').bind(row.id).run();
  await bucketOf(env).delete(row.r2_key).catch(() => {});
}

// PUT /api/cards/:id/images/:image_id with new bytes: the new image takes the old one's place (its
// position and its row) under a new id, so no browser shows the old picture from its cache.
export async function replaceImage(request, card, imageId, env, who, deps) {
  const row = await openImageRow(card, imageId, env);
  const bucket = bucketOf(env);
  const { bytes, found } = await readImageBody(request);
  const id = crypto.randomUUID();
  const key = `cards/${card.id}/${id}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: found.type } });
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO images (id, card_id, r2_key, content_type, bytes, width, height, created_at, created_by, item_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, card.id, key, found.type, bytes.length, found.width, found.height, row.created_at,
        who.type === 'agent' ? who.name : who.id, row.item_id ?? null),
      env.DB.prepare('DELETE FROM images WHERE id = ?').bind(row.id),
    ]);
  } catch (e) {
    await bucket.delete(key).catch(() => {});
    throw e;
  }
  await bucket.delete(row.r2_key).catch(() => {});
  return publicImage(await env.DB.prepare('SELECT * FROM images WHERE id = ?').bind(id).first());
}

// GET .../images/:image_id. The caller has already been allowed to read cards.
export async function serveImage(env, cardId, imageId, { download = false } = {}) {
  const row = await env.DB.prepare('SELECT * FROM images WHERE id = ? AND card_id = ?').bind(imageId, cardId).first();
  if (!row) throw new HttpError(404, 'no such image');
  const object = await bucketOf(env).get(row.r2_key);
  if (!object) throw new HttpError(404, 'no such image');
  if (!download) return imageResponse(object, row);
  const { title } = await env.DB.prepare('SELECT title FROM cards WHERE id = ?').bind(cardId).first();
  const n = (await listImages(env.DB, cardId)).findIndex((image) => image.id === imageId) + 1;
  return imageResponse(object, row, { title, n });
}

function base64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// GET /api/answers/:id/marked/:image_id.svg: the image with this answer's marks drawn on top.
export async function markedSvg(env, answerId, imageId) {
  const answer = await env.DB.prepare('SELECT id, card_id FROM answers WHERE id = ?').bind(answerId).first();
  if (!answer) throw new HttpError(404, 'no such answer');
  const { results: marks } = await env.DB.prepare(`SELECT m.* FROM answer_marks m WHERE m.answer_id = ? AND m.image_id = ? AND NOT EXISTS (SELECT 1 FROM withdrawn_marks w WHERE w.answer_id = m.answer_id AND w.image_id = m.image_id AND w.n = m.n) ORDER BY m.n`)
    .bind(answerId, imageId)
    .all();
  const row = await env.DB.prepare('SELECT * FROM images WHERE id = ? AND card_id = ?').bind(imageId, answer.card_id).first();
  if (!row) {
    // Marks that name an image nobody has any more mean it expired; no marks means it never was here.
    throw new HttpError(marks.length > 0 ? 410 : 404, marks.length > 0 ? 'the image has expired' : 'no such image');
  }
  const object = await bucketOf(env).get(row.r2_key);
  if (!object) throw new HttpError(410, 'the image is gone');
  const data = base64(new Uint8Array(await object.arrayBuffer()));
  const { width, height } = row;
  const desc = marks.length
    ? `<desc>${escXml(marks.map((m) => `${m.n} (${m.kind}): ${m.note}`).join('\n'))}</desc>`
    : '';
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${desc}
<image href="data:${row.content_type};base64,${data}" x="0" y="0" width="${width}" height="${height}"/>
${markShapes(marks, width, height)}
</svg>
`;
  return new Response(svg, {
    headers: {
      'content-type': 'image/svg+xml',
      'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
      'content-disposition': 'inline',
    },
  });
}

// The daily cron: delete images older than 90 days whose card is not kept as an example. Marks stay.
export async function expireImages(env, deps) {
  if (!env.IMAGES) {
    console.log('image expiry skipped: no IMAGES R2 binding');
    return 0;
  }
  const cutoff = new Date(deps.now().getTime() - EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  let deleted = 0;
  for (;;) {
    const { results } = await env.DB.prepare(
      `SELECT i.id, i.r2_key FROM images i JOIN cards c ON c.id = i.card_id
        WHERE i.created_at < ? AND c.keep_as_example = 0 ORDER BY i.created_at LIMIT ?`,
    )
      .bind(cutoff, EXPIRY_PAGE)
      .all();
    if (results.length === 0) break;
    await env.IMAGES.delete(results.map((r) => r.r2_key));
    await env.DB.batch(results.map((r) => env.DB.prepare('DELETE FROM images WHERE id = ?').bind(r.id)));
    deleted += results.length;
    if (results.length < EXPIRY_PAGE) break;
  }
  return deleted;
}

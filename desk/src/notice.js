import { answerMarks } from './marks.js';

// Notices: after an answer is stored, tell the asking agent. The answer is already safe when the
// notice goes out; a failed notice is recorded and retried, never rolled back.

const MAX_ATTEMPTS = 10;
const BASE_DELAY_MS = 30 * 1000;
const MAX_DELAY_MS = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;

const encoder = new TextEncoder();
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

const hmacKey = (secret, usage) =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);

// Returns `sha256=<hex>`: HMAC-SHA256 of "<timestamp>.<body>".
export async function sign(secret, timestamp, body) {
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), encoder.encode(`${timestamp}.${body}`));
  return `sha256=${hex(mac)}`;
}

// What a receiver runs. Constant-time compare through WebCrypto.
export async function verifySignature(secret, timestamp, body, header) {
  const match = /^sha256=([0-9a-f]{64})$/.exec(header || '');
  if (!match) return false;
  const expected = Uint8Array.from(match[1].match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), expected, encoder.encode(`${timestamp}.${body}`));
}

export function enqueueStatement(db, { id, answerId, cardId, url, now }) {
  // First attempt is made inline; the schedule picks it up a minute later if that never finished.
  const due = new Date(now.getTime() + 60 * 1000).toISOString();
  return db
    .prepare('INSERT INTO notices (id, answer_id, card_id, url, attempts, next_attempt_at) VALUES (?, ?, ?, ?, 0, ?)')
    .bind(id, answerId, cardId, url, due);
}

const backoff = (attempts) => Math.min(BASE_DELAY_MS * 2 ** (attempts - 1), MAX_DELAY_MS);

export async function deliver(noticeId, env, deps) {
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT n.id, n.url, n.attempts, a.id AS answer_id, a.card_id, a.choice, a.note, a.answered_by,
              a.created_at AS answered_at, c.kind
         FROM notices n
         JOIN answers a ON a.id = n.answer_id
         JOIN cards c ON c.id = n.card_id
        WHERE n.id = ? AND n.delivered_at IS NULL`,
    )
    .bind(noticeId)
    .first();
  if (!row) return false;

  const now = deps.now();
  const attempts = row.attempts + 1;
  let status = null;
  let error = null;
  if (!env.NOTICE_SECRET) {
    error = 'NOTICE_SECRET is not set';
  } else {
    const marks = await answerMarks(db, row.answer_id);
    const imageIds = [...new Set(marks.map((m) => m.image_id))];
    const body = JSON.stringify({
      card_id: row.card_id,
      answer_id: row.answer_id,
      kind: row.kind,
      choice: row.choice,
      note: row.note,
      answered_by: row.answered_by,
      answered_at: row.answered_at,
      marks,
      // For each image with marks: where a builder fetches it with the marks drawn on top (bearer token).
      images: imageIds.map((id) => ({ image_id: id, svg_path: `/api/answers/${row.answer_id}/marked/${id}.svg` })),
    });
    const timestamp = String(Math.floor(now.getTime() / 1000));
    try {
      const res = await deps.fetch(row.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'x-desk-timestamp': timestamp,
          'x-desk-signature': await sign(env.NOTICE_SECRET, timestamp, body),
        },
        body,
      });
      status = res.status;
      if (!res.ok) error = `callback answered ${res.status}`;
    } catch (e) {
      error = String(e && e.message ? e.message : e).slice(0, 300);
    }
  }

  if (!error) {
    await db
      .prepare('UPDATE notices SET attempts = ?, last_status = ?, last_error = NULL, delivered_at = ?, next_attempt_at = NULL WHERE id = ?')
      .bind(attempts, status, now.toISOString(), row.id)
      .run();
    return true;
  }
  const next = attempts >= MAX_ATTEMPTS ? null : new Date(now.getTime() + backoff(attempts)).toISOString();
  await db
    .prepare('UPDATE notices SET attempts = ?, last_status = ?, last_error = ?, next_attempt_at = ? WHERE id = ?')
    .bind(attempts, status, error, next, row.id)
    .run();
  return false;
}

// The cron entry: retry every notice that is due. Rows that gave up keep next_attempt_at NULL.
export async function runDueNotices(env, deps) {
  const { results } = await env.DB.prepare(
    `SELECT id FROM notices
      WHERE delivered_at IS NULL AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?
      ORDER BY next_attempt_at LIMIT 25`,
  )
    .bind(deps.now().toISOString())
    .all();
  let delivered = 0;
  for (const { id } of results) if (await deliver(id, env, deps)) delivered += 1;
  return { due: results.length, delivered };
}

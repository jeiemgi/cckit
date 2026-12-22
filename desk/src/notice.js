import { answerMarks } from './marks.js';

// Notices: after an answer is stored, tell whoever waits for it. The answer is already safe when a notice
// goes out; a failed notice is recorded and retried, never rolled back. Each row of `notices` has one
// target:
//   callback  the card's callback_url, signed with NOTICE_SECRET
//   routine   a routine's fire endpoint, which starts a session that tells the asking agent
//   langfuse  a score on the card's trace
const MAX_ATTEMPTS = 10;
const BASE_DELAY_MS = 30 * 1000;
const MAX_DELAY_MS = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
// How long a routine row stays claimed by the delivery that is sending it.
const CLAIM_MS = 5 * 60 * 1000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
export const MAX_ROUTINE_TEXT = 65536;
const MAX_SCORE_COMMENT = 1000;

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

const fireUrl = (env) =>
  `https://api.anthropic.com/v1/claude_code/routines/${encodeURIComponent(env.NOTICE_ROUTINE_ID)}/fire`;
const scoresUrl = (env) => `${String(env.LANGFUSE_BASE_URL).replace(/\/+$/, '')}/api/public/scores`;
const routineConfigured = (env) => Boolean(env.NOTICE_ROUTINE_ID && env.NOTICE_ROUTINE_TOKEN);
const langfuseConfigured = (env) => Boolean(env.LANGFUSE_BASE_URL && env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY);

// Where an answer on this card goes, as [{target, url}].
export function noticeTargets(env, card) {
  const targets = [];
  if (card.callback_url) targets.push({ target: 'callback', url: card.callback_url });
  if (routineConfigured(env)) targets.push({ target: 'routine', url: fireUrl(env) });
  if (card.trace_id && langfuseConfigured(env)) targets.push({ target: 'langfuse', url: scoresUrl(env) });
  return targets;
}

export function enqueueStatement(db, { id, answerId, cardId, url, target, cardUrl, now }) {
  // First attempt is made inline; the schedule picks it up a minute later if that never finished.
  const due = new Date(now.getTime() + 60 * 1000).toISOString();
  return db
    .prepare(
      'INSERT INTO notices (id, answer_id, card_id, url, target, card_url, attempts, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    )
    .bind(id, answerId, cardId, url, target, cardUrl, due);
}

const backoff = (attempts) => Math.min(BASE_DELAY_MS * 2 ** (attempts - 1), MAX_DELAY_MS);

// Retry-After in milliseconds from now: a number of seconds or an HTTP date. 0 when absent or unreadable.
function retryAfterMs(header, now) {
  if (!header) return 0;
  const ms = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - now.getTime();
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS) : 0;
}

// What a callback receives, and what the routine's text holds.
async function noticePayload(db, row) {
  const marks = await answerMarks(db, row.answer_id);
  const imageIds = [...new Set(marks.map((m) => m.image_id))];
  return {
    card_id: row.card_id,
    answer_id: row.answer_id,
    kind: row.kind,
    title: row.title,
    options: JSON.parse(row.options_json),
    origin: row.origin,
    trace_id: row.trace_id,
    choice: row.choice,
    note: row.note,
    answered_by: row.answered_by,
    answered_at: row.answered_at,
    marks,
    // For each image with marks: where a builder fetches it with the marks drawn on top (bearer token).
    images: imageIds.map((id) => ({ image_id: id, svg_path: `/api/answers/${row.answer_id}/marked/${id}.svg` })),
  };
}

// The routine's `text`: the payload and the card link as JSON, at most MAX_ROUTINE_TEXT characters. When it
// is longer, mark notes are cut, then marks and images are dropped, then the note is halved until it fits.
export function routineText(payload, cardUrl) {
  const data = { ...payload, card_url: cardUrl };
  let out = JSON.stringify(data);
  if (out.length <= MAX_ROUTINE_TEXT) return out;
  data.truncated = true;
  data.marks = data.marks.map((m) => ({ ...m, note: String(m.note ?? '').slice(0, 200) }));
  out = JSON.stringify(data);
  if (out.length <= MAX_ROUTINE_TEXT) return out;
  data.marks = [];
  data.images = [];
  out = JSON.stringify(data);
  while (out.length > MAX_ROUTINE_TEXT && data.note) {
    data.note = data.note.slice(0, Math.floor(data.note.length / 2));
    out = JSON.stringify(data);
  }
  return out;
}

const basicAuth = (user, password) =>
  `Basic ${btoa(String.fromCharCode(...encoder.encode(`${user}:${password}`)))}`;

// The request for a row's target: {url, headers, body}, or {error} when the deploy cannot send it.
const REQUESTS = {
  async callback(row, env, db, now) {
    if (!env.NOTICE_SECRET) return { error: 'NOTICE_SECRET is not set' };
    const body = JSON.stringify(await noticePayload(db, row));
    const timestamp = String(Math.floor(now.getTime() / 1000));
    return {
      url: row.url,
      headers: {
        'content-type': 'application/json',
        'x-desk-timestamp': timestamp,
        'x-desk-signature': await sign(env.NOTICE_SECRET, timestamp, body),
      },
      body,
    };
  },

  async routine(row, env, db) {
    if (!routineConfigured(env)) return { error: 'NOTICE_ROUTINE_ID or NOTICE_ROUTINE_TOKEN is not set' };
    return {
      url: fireUrl(env),
      headers: {
        authorization: `Bearer ${env.NOTICE_ROUTINE_TOKEN}`,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'experimental-cc-routine-2026-04-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text: routineText(await noticePayload(db, row), row.card_url) }),
    };
  },

  // The score id is the answer id, so a retry overwrites the score. No `source` is sent: Langfuse drops an
  // ANNOTATION score that has no score config, after answering 200.
  async langfuse(row, env) {
    if (!langfuseConfigured(env)) return { error: 'LANGFUSE_BASE_URL or a Langfuse key is not set' };
    return {
      url: scoresUrl(env),
      headers: {
        authorization: basicAuth(env.LANGFUSE_PUBLIC_KEY, env.LANGFUSE_SECRET_KEY),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        id: row.answer_id,
        traceId: row.trace_id,
        ...(row.observation_id ? { observationId: row.observation_id } : {}),
        name: 'desk_answer',
        value: row.choice ?? 'note',
        dataType: 'CATEGORICAL',
        ...(row.note ? { comment: row.note.slice(0, MAX_SCORE_COMMENT) } : {}),
        metadata: { card_id: row.card_id, kind: row.kind, title: row.title },
      }),
    };
  },
};

// A fire that got an answer other than 429 or 5xx is final: each accepted fire starts a new session.
const isFinal = (target, status) => target === 'routine' && status !== null && status !== 429 && status < 500;

export async function deliver(noticeId, env, deps) {
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT n.id, n.url, n.target, n.card_url, n.attempts, n.next_attempt_at, a.id AS answer_id, a.card_id,
              a.choice, a.note, a.answered_by, a.created_at AS answered_at, c.kind, c.title, c.options_json,
              c.origin, c.trace_id, c.observation_id
         FROM notices n
         JOIN answers a ON a.id = n.answer_id
         JOIN cards c ON c.id = n.card_id
        WHERE n.id = ? AND n.delivered_at IS NULL`,
    )
    .bind(noticeId)
    .first();
  if (!row) return false;

  const now = deps.now();
  // The fire endpoint is not idempotent, so only one delivery may send a routine row at a time.
  if (row.target === 'routine') {
    const claim = await db
      .prepare('UPDATE notices SET next_attempt_at = ? WHERE id = ? AND delivered_at IS NULL AND next_attempt_at = ?')
      .bind(new Date(now.getTime() + CLAIM_MS).toISOString(), row.id, row.next_attempt_at)
      .run();
    if (!claim.meta.changes) return false;
  }

  const attempts = row.attempts + 1;
  let status = null;
  let error = null;
  let wait = 0;
  const request = await REQUESTS[row.target](row, env, db, now);
  if (request.error) {
    error = request.error;
  } else {
    try {
      const res = await deps.fetch(request.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: request.headers,
        body: request.body,
      });
      status = res.status;
      if (!res.ok) error = `${row.target} answered ${res.status}`;
      if (status === 429 && row.target !== 'callback') wait = retryAfterMs(res.headers.get('retry-after'), now);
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
  const next =
    attempts >= MAX_ATTEMPTS || isFinal(row.target, status)
      ? null
      : new Date(now.getTime() + Math.max(backoff(attempts), wait)).toISOString();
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

import { answerImages } from './answer-images.js';
import { answerMarks } from './marks.js';

// Notices: after an answer is stored, tell whoever waits for it. The answer is already safe when a notice
// goes out; a failed notice is recorded and retried, never rolled back. Each row of `notices` has one
// target:
//   callback  the card's callback_url, signed with NOTICE_SECRET
//   langfuse  a score on the card's trace
export const MAX_ATTEMPTS = 10;
const BASE_DELAY_MS = 30 * 1000;
const MAX_DELAY_MS = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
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

// Trailing slashes are trimmed in a loop: a regex for it backtracks polynomially on a long run of '/'.
const scoresUrl = (env) => {
  let base = String(env.LANGFUSE_BASE_URL);
  while (base.endsWith('/')) base = base.slice(0, -1);
  return `${base}/api/public/scores`;
};
const langfuseConfigured = (env) => Boolean(env.LANGFUSE_BASE_URL && env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY);

// Where an answer on this card goes, as [{target, url}].
export function noticeTargets(env, card) {
  const targets = [];
  if (card.callback_url) targets.push({ target: 'callback', url: card.callback_url });
  if (card.trace_id && langfuseConfigured(env)) targets.push({ target: 'langfuse', url: scoresUrl(env) });
  return targets;
}

export function enqueueStatement(db, { id, answerId, cardId, url, target, now }) {
  // First attempt is made inline; the schedule picks it up a minute later if that never finished.
  const due = new Date(now.getTime() + 60 * 1000).toISOString();
  return db
    .prepare(
      'INSERT INTO notices (id, answer_id, card_id, url, target, attempts, next_attempt_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    )
    .bind(id, answerId, cardId, url, target, due);
}

const backoff = (attempts) => Math.min(BASE_DELAY_MS * 2 ** (attempts - 1), MAX_DELAY_MS);

// What a callback receives.
async function noticePayload(db, row) {
  const marks = await answerMarks(db, row.answer_id);
  const imageIds = [...new Set(marks.map((m) => m.image_id))];
  return {
    card_id: row.card_id,
    answer_id: row.answer_id,
    kind: row.kind,
    title: row.title,
    options: JSON.parse(row.options_json),
    items: JSON.parse(row.items_json),
    origin: row.origin,
    trace_id: row.trace_id,
    model: row.model,
    requested_from: row.requested_from,
    author: row.author,
    conversation_id: row.conversation_id,
    conversation_title: row.conversation_title,
    choice: row.choice,
    choices: JSON.parse(row.choices_json),
    item_notes: JSON.parse(row.item_notes_json ?? '{}'),
    image_notes: JSON.parse(row.image_notes_json ?? '{}'),
    note: row.note,
    answered_by: row.answered_by,
    answered_at: row.answered_at,
    marks,
    // For each image with marks: where a builder fetches it with the marks drawn on top (bearer token).
    images: imageIds.map((id) => ({ image_id: id, svg_path: `/api/answers/${row.answer_id}/marked/${id}.svg` })),
    // The images the person attached to the answer (bearer token).
    answer_images: await answerImages(db, row.card_id, row.answer_id),
  };
}

// Cut to `max` UTF-16 units without leaving half of a surrogate pair.
const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…`);

// `id=choice; …`, whole entries only; what does not fit is counted.
function choiceList(choices, max) {
  const entries = Object.entries(choices).map(([id, choice]) => `${id}=${choice}`);
  let kept = entries.length;
  const list = () => entries.slice(0, kept).join('; ') + (kept < entries.length ? `; +${entries.length - kept} more` : '');
  while (kept > 0 && list().length > max) kept -= 1;
  return list();
}

// The item choices, then the notes per item, per image (by the first 8 characters of its id) and the note.
// A long note keeps at least 300 characters beside a long list.
function scoreComment(choices, itemNotesByItem, rawNote, imageNotesByImage = {}) {
  const perItem = Object.entries(itemNotesByItem).map(([id, text]) => `${id}: ${text}`);
  const perImage = Object.entries(imageNotesByImage).map(([id, text]) => `image ${id.slice(0, 8)}: ${text}`);
  const note = [...perItem, ...perImage, rawNote].filter(Boolean).join('\n') || null;
  if (Object.keys(choices).length === 0) return note ? note.slice(0, MAX_SCORE_COMMENT) : '';
  const list = choiceList(choices, MAX_SCORE_COMMENT - Math.min(note ? note.length + 1 : 0, 300));
  return clip([list, note].filter(Boolean).join('\n'), MAX_SCORE_COMMENT);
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

  // The score id is the answer id, so a retry overwrites the score. No `source` is sent: Langfuse drops an
  // ANNOTATION score that has no score config, after answering 200.
  async langfuse(row, env) {
    if (!langfuseConfigured(env)) return { error: 'LANGFUSE_BASE_URL or a Langfuse key is not set' };
    const choices = JSON.parse(row.choices_json);
    const comment = scoreComment(choices, JSON.parse(row.item_notes_json ?? '{}'), row.note, JSON.parse(row.image_notes_json ?? '{}'));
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
        value: row.choice ?? (Object.keys(choices).length ? 'items' : 'note'),
        dataType: 'CATEGORICAL',
        ...(comment ? { comment } : {}),
        metadata: {
          card_id: row.card_id,
          kind: row.kind,
          title: row.title,
          ...(row.card_version ? { card_version: row.card_version } : {}),
        },
      }),
    };
  },
};

export async function deliver(noticeId, env, deps) {
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT n.id, n.url, n.target, n.attempts, a.id AS answer_id, a.card_id,
              a.choice, a.choices_json, a.item_notes_json, a.image_notes_json, a.note, a.card_version, a.answered_by, a.created_at AS answered_at, c.kind, c.title, c.options_json, c.items_json,
              c.origin, c.trace_id, c.observation_id,
              c.model, c.requested_from, c.author, c.conversation_id, c.conversation_title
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

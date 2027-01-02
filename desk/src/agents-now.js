// Agentes › Ahora, read from the desk itself (GET /app/api/agents/now): the cards waiting on this
// person, the answers no agent has read yet (the same rows as GET /api/answers/unread), and the open
// cards an agent posted without a trace_id or a requested_from, so the person can see which agent
// work is untraceable. Each row carries the card id; the app links it as #/c/<id>. A card with a
// trace_id also carries its Langfuse address when LANGFUSE_BASE_URL is set. Nothing is stored here.
import { KINDS, canAnswer, canRead } from './roles.js';

export const NOW_LIMIT = 50;
// A trace note asks nothing of the person (app.js ASKS_NOTHING): it never waits on them.
const ASKS_NOTHING = ['trace_note'];

// The Langfuse address of a trace: <base>/trace/<id>, which Langfuse opens in the trace's project.
// Only an https base is used; a trace id is 32 hex characters (index.js checks it on create).
function langfuseBase(env) {
  let base = String(env.LANGFUSE_BASE_URL || '');
  if (!base.startsWith('https://')) return '';
  while (base.endsWith('/')) base = base.slice(0, -1);
  return base;
}

export function traceUrl(env, traceId) {
  const base = langfuseBase(env);
  return base && traceId && /^[0-9a-f]{32}$/i.test(traceId) ? `${base}/trace/${traceId}` : null;
}

const row = (env, c) => ({
  card_id: c.card_id,
  title: c.title,
  kind: c.kind,
  agent: c.agent ?? null,
  from: c.requested_from ?? null,
  created_at: c.created_at,
  trace: traceUrl(env, c.trace_id),
});

// A role that may not read the desk (support) gets empty lists, as GET /api/answers/unread refuses it.
export async function agentsNow(env, session) {
  const desk = session.desk;
  if (!canRead(session.role)) return { waiting: [], unread: [], untraced: [], langfuse: Boolean(langfuseBase(env)) };
  const kinds = KINDS.filter((k) => canAnswer(session.role, k) && !ASKS_NOTHING.includes(k));
  const cols = `c.id AS card_id, c.title, c.kind, c.created_by AS agent, c.requested_from, c.trace_id, c.created_at`;
  // Waiting on the person: an open card of a kind they answer with no answer yet, oldest first.
  const waiting = kinds.length
    ? (await env.DB.prepare(
      `SELECT ${cols} FROM cards c
        WHERE c.desk_id = ? AND c.status != 'closed' AND c.kind IN (${kinds.map(() => '?').join(', ')})
          AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.card_id = c.id)
        ORDER BY c.created_at LIMIT ${NOW_LIMIT}`,
    ).bind(desk, ...kinds).all()).results
    : [];
  const { results: unread } = await env.DB.prepare(
    `SELECT a.id AS answer_id, a.created_at AS answered_at, ${cols}
       FROM answers a
       JOIN cards c ON c.id = a.card_id
       LEFT JOIN answer_reads r ON r.answer_id = a.id
      WHERE r.answer_id IS NULL AND c.desk_id = ?
      ORDER BY a.created_at, a.rowid LIMIT ${NOW_LIMIT}`,
  ).bind(desk).all();
  // Untraceable: an open card an agent posted with no trace_id or no requested_from.
  const { results: untraced } = await env.DB.prepare(
    `SELECT ${cols} FROM cards c
      WHERE c.desk_id = ? AND c.status != 'closed' AND c.created_by_kind = 'agent'
        AND (c.trace_id IS NULL OR c.trace_id = '' OR c.requested_from IS NULL OR c.requested_from = '')
      ORDER BY c.created_at DESC LIMIT ${NOW_LIMIT}`,
  ).bind(desk).all();
  return {
    waiting: waiting.map((c) => row(env, c)),
    unread: unread.map((c) => ({ ...row(env, c), answer_id: c.answer_id, answered_at: c.answered_at })),
    untraced: untraced.map((c) => ({ ...row(env, c), missing: [...(c.trace_id ? [] : ['trace_id']), ...(c.requested_from ? [] : ['requested_from'])] })),
    langfuse: Boolean(langfuseBase(env)),
  };
}

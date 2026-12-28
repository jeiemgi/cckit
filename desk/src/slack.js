// Answering cards from Slack. Optional: nothing here runs unless SLACK_BOT_TOKEN, SLACK_SIGNING_SECRET and
// DESK_ORIGIN are set (see README, Slack).
//
// One card is one direct message per linked person who may answer its kind. The message carries the card's
// options as buttons and is updated in place when the card changes. A Slack answer counts only when the request
// carries a valid Slack signature and the Slack user is linked to a desk person; it is then stored through
// insertAnswer, exactly like an answer given on the page. Typed messages are never read.

import { mayUseDesk } from './desks.js';
import { insertAnswer, loadCard } from './answers.js';
import { sha256Hex } from './auth.js';
import { HttpError } from './http.js';
import { copy } from './lang.js';
import { prototypeUrl } from './prototype.js';
import { canAnswer } from './roles.js';
import { randomToken } from './session.js';

const API = 'https://slack.com/api/';
const SIGNATURE_WINDOW_S = 5 * 60;
const MAX_INTERACTION_BYTES = 256 * 1024;
export const LINK_TOKEN_MS = 10 * 60 * 1000;
export const LINK_PAUSE_MS = 30 * 24 * 60 * 60 * 1000;
// Longer bodies are answered on the desk; a Slack section holds at most 3,000 characters.
export const MAX_SLACK_BODY = 2500;
// The cron looks back this far for cards whose message is missing or out of date.
const SYNC_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const SYNC_BATCH = 50;
const BUTTON_TEXT = 75;
const HEADER_TEXT = 150;
const NOTE_MAX = 3000;
const SLACK_USER = /^[UW][A-Z0-9]{2,30}$/;

const encoder = new TextEncoder();

export const slackConfigured = (env) =>
  Boolean(env.SLACK_BOT_TOKEN && env.SLACK_SIGNING_SECRET && deskOrigin(env));

function deskOrigin(env) {
  try {
    const url = new URL(String(env.DESK_ORIGIN || ''));
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

// Slack user ids invited to link, from the comma-separated SLACK_INVITE_USER_IDS.
export const invitedUsers = (env) =>
  String(env.SLACK_INVITE_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => SLACK_USER.test(s));

// 'all' sends every new card; anything else sends only cards that block an agent.
const sendsAll = (env) => String(env.SLACK_SEND || '').toLowerCase() === 'all';

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? '');
const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

// ---------------------------------------------------------------------------------------------------------
// Request signature: v0=HMAC-SHA256(signing secret, "v0:<timestamp>:<raw body>"), timestamp within 5 minutes.

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const slackSignature = async (secret, timestamp, body) => `v0=${await hmacHex(secret, `v0:${timestamp}:${body}`)}`;

export async function verifySlackRequest(secret, timestamp, body, given, nowMs) {
  if (!secret || !/^\d{1,12}$/.test(timestamp || '') || typeof given !== 'string') return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > SIGNATURE_WINDOW_S) return false;
  const expected = await slackSignature(secret, timestamp, body);
  if (expected.length !== given.length) return false;
  // Constant time over equal lengths.
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------------------------------------
// Slack Web API

async function slackApi(env, deps, method, body) {
  const res = await deps.fetch(`${API}${method}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.SLACK_BOT_TOKEN}`, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, error: `http ${res.status}` }));
  if (!data.ok) throw new Error(`slack ${method}: ${data.error || 'failed'}`);
  return data;
}

// A reply only the clicking person sees. response_url is always on hooks.slack.com.
async function ephemeral(deps, responseUrl, text, { replace = false, blocks } = {}) {
  let url;
  try {
    url = new URL(responseUrl);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'hooks.slack.com') return;
  await deps.fetch(url.toString(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ response_type: 'ephemeral', replace_original: replace, text, ...(blocks ? { blocks } : {}) }),
  });
}

// ---------------------------------------------------------------------------------------------------------
// Links between Slack users and desk people

async function activeLink(env, slackUserId, deps) {
  const link = await env.DB.prepare('SELECT * FROM slack_links WHERE slack_user_id = ?').bind(slackUserId).first();
  if (!link) return { link: null, paused: false };
  const paused = deps.now().getTime() - Date.parse(link.refreshed_at) > LINK_PAUSE_MS;
  return { link, paused };
}

// Called on every desk sign-in: the role a link answers with is the role of the person's last sign-in.
export async function refreshSlackLinks(env, personId, role, deps) {
  if (!env.DB) return;
  await env.DB.prepare('UPDATE slack_links SET role = ?, refreshed_at = ? WHERE person_id = ?')
    .bind(role, deps.now().toISOString(), personId)
    .run();
}

async function newLinkToken(env, slackUserId, deps) {
  const token = randomToken();
  const expires = new Date(deps.now().getTime() + LINK_TOKEN_MS).toISOString();
  await env.DB.prepare('INSERT INTO slack_link_tokens (token_sha256, slack_user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256Hex(token), slackUserId, expires)
    .run();
  return `${deskOrigin(env)}/slack/link?t=${encodeURIComponent(token)}`;
}

function inviteBlocks(linkUrl) {
  return [
    { type: 'section', text: { type: 'mrkdwn', text: escapeMrkdwn(copy.slackInvite) } },
    {
      type: 'actions',
      elements: [
        { type: 'button', action_id: 'link', text: { type: 'plain_text', text: copy.slackLinkButton }, url: linkUrl, style: 'primary' },
        { type: 'button', action_id: 'relink', text: { type: 'plain_text', text: copy.slackRelinkButton }, value: 'relink' },
      ],
    },
    { type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(copy.slackInviteExpiry) }] },
  ];
}

// The token behind a link the person opened: its Slack user, or null when it is unknown, used or expired.
export async function linkTokenUser(env, token, deps) {
  if (typeof token !== 'string' || !token) return null;
  const row = await env.DB.prepare('SELECT * FROM slack_link_tokens WHERE token_sha256 = ?').bind(await sha256Hex(token)).first();
  if (!row || row.used_at || Date.parse(row.expires_at) <= deps.now().getTime()) return null;
  return row.slack_user_id;
}

// Uses the token once and links its Slack user to the signed-in person. Returns false when the token no longer works.
export async function completeLink(env, token, session, deps) {
  const slackUserId = await linkTokenUser(env, token, deps);
  if (!slackUserId) return false;
  const now = deps.now().toISOString();
  const used = await env.DB.prepare('UPDATE slack_link_tokens SET used_at = ? WHERE token_sha256 = ? AND used_at IS NULL')
    .bind(now, await sha256Hex(token))
    .run();
  if (!used.meta || used.meta.changes !== 1) return false;
  await env.DB.prepare(
    `INSERT INTO slack_links (slack_user_id, person_id, role, linked_at, refreshed_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (slack_user_id) DO UPDATE SET person_id = excluded.person_id, role = excluded.role,
       linked_at = excluded.linked_at, refreshed_at = excluded.refreshed_at`,
  )
    .bind(slackUserId, session.id, session.role, now, now)
    .run();
  return true;
}

// Sends the link invitation once to each invited Slack user that is not linked yet.
async function sendInvites(env, deps) {
  for (const user of invitedUsers(env)) {
    const known = await env.DB.prepare(
      `SELECT (SELECT 1 FROM slack_links WHERE slack_user_id = ?1) AS linked,
              (SELECT 1 FROM slack_invites WHERE slack_user_id = ?1) AS invited`,
    )
      .bind(user)
      .first();
    if (known.linked || known.invited) continue;
    const url = await newLinkToken(env, user, deps);
    await slackApi(env, deps, 'chat.postMessage', { channel: user, text: copy.slackInvite, blocks: inviteBlocks(url) });
    await env.DB.prepare('INSERT INTO slack_invites (slack_user_id, sent_at) VALUES (?, ?)')
      .bind(user, deps.now().toISOString())
      .run();
  }
}

// ---------------------------------------------------------------------------------------------------------
// Card messages

// Why a card is answered on the desk only, or null when Slack may answer it.
export async function deskOnlyReason(env, card) {
  if (card.irreversible) return copy.slackOnlyIrreversible;
  // Slack's buttons answer the card's options only, never its items.
  if (card.items_json !== '[]') return copy.slackOnlyItems;
  if (card.body_md.length > MAX_SLACK_BODY) return copy.slackOnlyLong;
  const image = await env.DB.prepare('SELECT 1 AS x FROM images WHERE card_id = ? LIMIT 1').bind(card.id).first();
  if (image) return copy.slackOnlyVisual;
  if (await prototypeUrl(env, card.id)) return copy.slackOnlyVisual;
  return null;
}

export function escapeMrkdwn(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Markdown to Slack mrkdwn, for the parts Slack can show: headings and bold as bold, links as Slack links.
export function toMrkdwn(md) {
  return escapeMrkdwn(md)
    .split('\n')
    .map((line) => line.replace(/^#{1,6}\s+(.*)$/, '*$1*'))
    .join('\n')
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/\[([^\]\n]+)\]\((https:\/\/[^)\s]+)\)/g, (_, t, u) => `<${u.replace(/\|/g, '%7C')}|${t.replace(/\|/g, '/')}>`);
}

async function cardState(env, card) {
  const row = await env.DB.prepare('SELECT count(*) AS n FROM answers WHERE card_id = ?').bind(card.id).first();
  const reason = await deskOnlyReason(env, card);
  return { answers: row.n, reason, key: `${card.status}:${row.n}:${reason ? 1 : 0}:v${card.version ?? 0}` };
}

async function cardBlocks(env, card, state) {
  const url = `${deskOrigin(env)}/cards/${encodeURIComponent(card.id)}`;
  const open = { type: 'button', action_id: 'open', text: { type: 'plain_text', text: copy.slackOpenOnDesk }, url };
  const meta = [copy.kinds?.[card.kind] || card.kind, card.author, card.blocking ? copy.slackBlocking : null].filter(Boolean).join(' · ');
  const body = card.body_md.length > MAX_SLACK_BODY ? `${card.body_md.slice(0, MAX_SLACK_BODY)}…` : card.body_md;
  const blocks = [
    { type: 'header', text: { type: 'plain_text', text: clip(card.title, HEADER_TEXT) } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(meta) }] },
  ];
  if (body.trim()) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: clip(toMrkdwn(body), 3000) } });

  if (state.answers > 0) {
    const last = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .bind(card.id)
      .first();
    const via = last.answered_via === 'slack' ? copy.slackViaSlack : copy.slackViaDesk;
    const chosen = Object.keys(JSON.parse(last.choices_json)).length;
    const what = last.choice ?? (chosen ? fill(copy.slackItems, { n: chosen }) : copy.slackNoteOnly);
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(fill(copy.slackAnswered, { who: last.answered_by, via, what })) }] });
  }
  if (card.status === 'closed') {
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(copy.slackClosed) }] });
    blocks.push({ type: 'actions', elements: [open] });
    return blocks;
  }
  if (state.reason) {
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(state.reason) }] });
    blocks.push({ type: 'actions', elements: [open] });
    return blocks;
  }
  if (state.answers > 0) {
    blocks.push({ type: 'actions', elements: [open] });
    return blocks;
  }
  const options = JSON.parse(card.options_json);
  const buttons = options.map((o, i) => ({
    type: 'button',
    action_id: `answer_${i}`,
    text: { type: 'plain_text', text: clip(o, BUTTON_TEXT) },
    value: `${card.id}:${card.version ?? 0}:${i}`,
  }));
  const note = { type: 'button', action_id: 'note', text: { type: 'plain_text', text: copy.slackAddNote }, value: card.id };
  // An actions block holds at most 25 elements; a card has at most 10 options.
  blocks.push({ type: 'actions', block_id: 'answer', elements: [...buttons, note, open] });
  return blocks;
}

// Who gets a card: every linked, not paused person whose role may answer its kind, on the card's desk.
async function recipients(env, card, deps) {
  const { results } = await env.DB.prepare('SELECT * FROM slack_links').all();
  const cutoff = deps.now().getTime() - LINK_PAUSE_MS;
  const out = [];
  for (const l of results) {
    if (Date.parse(l.refreshed_at) < cutoff || !canAnswer(l.role, card.kind)) continue;
    if (await mayUseDesk(env, { id: l.person_id, role: l.role }, card.desk_id ?? 'main')) out.push(l);
  }
  return out;
}

// Posts the card's messages that are due and updates the ones that show an older state. Safe to repeat.
export async function syncCard(env, deps, cardId) {
  if (!slackConfigured(env)) return;
  const card = await loadCard(env.DB, cardId);
  const state = await cardState(env, card);
  const { results: rows } = await env.DB.prepare('SELECT * FROM slack_messages WHERE card_id = ?').bind(card.id).all();
  const posted = new Map(rows.map((r) => [r.slack_user_id, r]));
  const due = card.status === 'open' && (card.blocking || sendsAll(env));
  const now = deps.now().toISOString();
  let blocks;
  const render = async () => (blocks ??= await cardBlocks(env, card, state));

  for (const row of rows) {
    if (row.state === state.key) continue;
    await slackApi(env, deps, 'chat.update', { channel: row.channel, ts: row.ts, text: card.title, blocks: await render() });
    await env.DB.prepare('UPDATE slack_messages SET state = ?, synced_at = ? WHERE card_id = ? AND slack_user_id = ?')
      .bind(state.key, now, card.id, row.slack_user_id)
      .run();
  }
  if (!due) return;
  for (const link of await recipients(env, card, deps)) {
    if (posted.has(link.slack_user_id)) continue;
    const sent = await slackApi(env, deps, 'chat.postMessage', { channel: link.slack_user_id, text: card.title, blocks: await render() });
    await env.DB.prepare(
      `INSERT OR IGNORE INTO slack_messages (card_id, slack_user_id, channel, ts, state, posted_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(card.id, link.slack_user_id, sent.channel, sent.ts, state.key, now, now)
      .run();
  }
}

// Runs syncCard after the response; a failure is left for the cron.
export function scheduleSync(env, ctx, deps, cardId) {
  if (!slackConfigured(env)) return;
  const work = syncCard(env, deps, cardId).catch((e) => console.error('slack sync', cardId, e && e.message));
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
}

// An agent waiting on a card is blocked by it. Marks the card and sends its message.
export async function markBlocking(env, ctx, deps, cardId) {
  const res = await env.DB.prepare("UPDATE cards SET blocking = 1 WHERE id = ? AND blocking = 0 AND status != 'closed'").bind(cardId).run();
  if (res.meta && res.meta.changes === 1) scheduleSync(env, ctx, deps, cardId);
}

// The cron entry: invitations, then the cards of the last 7 days whose messages are missing or stale.
export async function runSlackSync(env, deps) {
  if (!slackConfigured(env)) return { synced: 0 };
  try {
    await sendInvites(env, deps);
  } catch (e) {
    console.error('slack invites', e && e.message);
  }
  const since = new Date(deps.now().getTime() - SYNC_WINDOW_MS).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id FROM cards
      WHERE created_at >= ?1
        AND ((status = 'open' AND (blocking = 1 OR ?2 = 1)) OR id IN (SELECT card_id FROM slack_messages))
      ORDER BY created_at DESC LIMIT ?3`,
  )
    .bind(since, sendsAll(env) ? 1 : 0, SYNC_BATCH)
    .all();
  let synced = 0;
  for (const { id } of results) {
    try {
      await syncCard(env, deps, id);
      synced += 1;
    } catch (e) {
      console.error('slack sync', id, e && e.message);
    }
  }
  return { synced };
}

// ---------------------------------------------------------------------------------------------------------
// Interactions: button clicks and the note form. POST /slack/interactions.

export const isSlackPath = (pathname) => pathname === '/slack/interactions';

// Who answers: the linked person behind a Slack user, or a reason to refuse.
async function answerer(env, payload, deps) {
  const userId = payload.user && payload.user.id;
  const team = (payload.user && payload.user.team_id) || (payload.team && payload.team.id);
  if (env.SLACK_TEAM_ID && team !== env.SLACK_TEAM_ID) return { refuse: copy.slackWrongWorkspace };
  if (!userId) return { refuse: copy.slackNotLinked };
  const { link, paused } = await activeLink(env, userId, deps);
  if (!link) return { refuse: copy.slackNotLinked };
  if (paused) return { refuse: copy.slackPaused };
  return { who: { type: 'person', id: link.person_id, role: link.role, via: 'slack', slackUserId: userId } };
}

// Checks everything a Slack answer needs and stores it. Returns null, or the reason it was refused.
async function answerFromSlack(env, ctx, deps, payload, cardId, data) {
  const { who, refuse } = await answerer(env, payload, deps);
  if (refuse) return refuse;
  let card;
  try {
    card = await loadCard(env.DB, cardId);
  } catch {
    return copy.slackNoCard;
  }
  if (!(await mayUseDesk(env, who, card.desk_id ?? 'main'))) return copy.slackNoCard;
  if (!canAnswer(who.role, card.kind)) return fill(copy.slackNoPermission, { role: who.role });
  if (card.status === 'closed') return copy.slackClosed;
  if (await deskOnlyReason(env, card)) return copy.slackAnswerOnDesk;
  try {
    await insertAnswer(card, data, env, ctx, who, deps);
  } catch (e) {
    if (e instanceof HttpError) return e.message;
    throw e;
  }
  return null;
}

function noteView(card) {
  const options = JSON.parse(card.options_json);
  const blocks = [];
  if (options.length) {
    blocks.push({
      type: 'input',
      block_id: 'choice',
      optional: true,
      label: { type: 'plain_text', text: copy.slackNoteChoice },
      element: {
        type: 'static_select',
        action_id: 'choice',
        options: options.map((o, i) => ({ text: { type: 'plain_text', text: clip(o, BUTTON_TEXT) }, value: String(i) })),
      },
    });
  }
  blocks.push({
    type: 'input',
    block_id: 'note',
    label: { type: 'plain_text', text: copy.slackNoteLabel },
    element: { type: 'plain_text_input', action_id: 'note', multiline: true, max_length: NOTE_MAX },
  });
  return {
    type: 'modal',
    callback_id: 'desk_note',
    private_metadata: `${card.id}:${card.version ?? 0}`,
    title: { type: 'plain_text', text: clip(copy.slackNoteTitle, 24) },
    submit: { type: 'plain_text', text: copy.slackNoteSend },
    close: { type: 'plain_text', text: copy.slackNoteCancel },
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `*${escapeMrkdwn(clip(card.title, 200))}*` } }, ...blocks],
  };
}

async function onBlockAction(env, ctx, deps, payload) {
  const action = payload.actions && payload.actions[0];
  if (!action) return;
  const id = String(action.action_id || '');
  if (id === 'open' || id === 'link') return; // URL buttons: Slack opens the link itself.

  if (id === 'relink') {
    const user = payload.user && payload.user.id;
    if (!invitedUsers(env).includes(user)) return ephemeral(deps, payload.response_url, copy.slackNotInvited);
    const url = await newLinkToken(env, user, deps);
    return ephemeral(deps, payload.response_url, copy.slackInvite, { replace: true, blocks: inviteBlocks(url) });
  }

  if (id === 'note') {
    const { refuse } = await answerer(env, payload, deps);
    if (refuse) return ephemeral(deps, payload.response_url, refuse);
    let card;
    try {
      card = await loadCard(env.DB, String(action.value || ''));
    } catch {
      return ephemeral(deps, payload.response_url, copy.slackNoCard);
    }
    if (await deskOnlyReason(env, card)) return ephemeral(deps, payload.response_url, copy.slackAnswerOnDesk);
    await slackApi(env, deps, 'views.open', { trigger_id: payload.trigger_id, view: noteView(card) });
    return;
  }

  const m = /^answer_(\d+)$/.exec(id);
  const v = /^([^:]+):(\d+):(\d+)$/.exec(String(action.value || ''));
  if (!m || !v || m[1] !== v[3]) return;
  const card = await env.DB.prepare('SELECT options_json, version FROM cards WHERE id = ?').bind(v[1]).first();
  // The button belongs to the version of the card the person read; an edit since then makes it stale.
  if (!card || String(card.version ?? 0) !== v[2]) return ephemeral(deps, payload.response_url, copy.slackNoCard);
  const choice = JSON.parse(card.options_json)[Number(v[3])];
  if (choice === undefined) return ephemeral(deps, payload.response_url, copy.slackNoCard);
  const refused = await answerFromSlack(env, ctx, deps, payload, v[1], { choice });
  if (refused) return ephemeral(deps, payload.response_url, refused);
  // The message itself is updated by the sync insertAnswer scheduled.
}

async function onViewSubmission(env, ctx, deps, payload) {
  const view = payload.view || {};
  if (view.callback_id !== 'desk_note') return null;
  const values = (view.state && view.state.values) || {};
  const picked = values.choice && values.choice.choice && values.choice.choice.selected_option;
  const note = values.note && values.note.note && values.note.note.value;
  const meta = /^([^:]+):(\d+)$/.exec(String(view.private_metadata || ''));
  if (!meta) return { response_action: 'errors', errors: { note: copy.slackNoCard } };
  const card = await env.DB.prepare('SELECT options_json, version FROM cards WHERE id = ?').bind(meta[1]).first();
  if (!card || String(card.version ?? 0) !== meta[2]) return { response_action: 'errors', errors: { note: copy.slackNoCard } };
  const options = JSON.parse(card.options_json);
  const choice = picked ? options[Number(picked.value)] : undefined;
  if (picked && choice === undefined) return { response_action: 'errors', errors: { note: copy.slackNoCard } };
  const refused = await answerFromSlack(env, ctx, deps, payload, meta[1], {
    ...(choice !== undefined ? { choice } : {}),
    note: note || null,
  });
  if (refused) return { response_action: 'errors', errors: { note: refused } };
  return null;
}

export async function handleSlack(request, env, ctx, deps) {
  if (request.method !== 'POST') throw new HttpError(405, 'method not allowed');
  if (!slackConfigured(env)) throw new HttpError(404, 'not found');
  const body = await request.text();
  if (encoder.encode(body).length > MAX_INTERACTION_BYTES) throw new HttpError(413, 'request body too large');
  const ok = await verifySlackRequest(
    env.SLACK_SIGNING_SECRET,
    request.headers.get('x-slack-request-timestamp'),
    body,
    request.headers.get('x-slack-signature'),
    deps.now().getTime(),
  );
  if (!ok) throw new HttpError(401, 'bad slack signature');
  let payload;
  try {
    payload = JSON.parse(new URLSearchParams(body).get('payload') || '');
  } catch {
    throw new HttpError(400, 'payload must be JSON');
  }
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'payload must be JSON');

  if (payload.type === 'block_actions') {
    await onBlockAction(env, ctx, deps, payload);
    return new Response(null, { status: 200 });
  }
  if (payload.type === 'view_submission') {
    const answer = await onViewSubmission(env, ctx, deps, payload);
    return answer
      ? new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } })
      : new Response(null, { status: 200 });
  }
  return new Response(null, { status: 200 });
}

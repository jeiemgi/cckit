// Client state for the desk app. One live card per topic: a card that `replaces` another hides the
// older round, which stays readable inside the live card. Drafts are kept per topic and question in
// localStorage, so they survive moving between questions, reloads and a new round arriving.
import { sampleCards, nextRound } from './sample.js';
import { getItem, setItem } from './storage.js';

const DRAFTS_KEY = 'desk:drafts:v1';
const load = () => { try { return JSON.parse(getItem(DRAFTS_KEY) || '{}'); } catch { return {}; } };

export const desk = $state({
  cards: [],
  drafts: load(), // { `${topic}/${item}`: { choice, note } }
  sending: {}, // { `${cardId}/${item}`: true } while a send is in flight
  arrived: null, // { from, to } when a newer round replaced the card that is open
  route: { view: 'inbox', id: null },
  list: 'inbox', // the list the open card was picked from
  history: { cards: [], next: null, q: '', loading: false, loaded: false },
  loaded: false,
  me: { project: '', role: '', logout_csrf: '', tag_colors: {} },
  error: '',
  proto: import.meta.env.MODE === 'proto',
});

$effect.root(() => {
  $effect(() => { setItem(DRAFTS_KEY, JSON.stringify(desk.drafts)); });
});

const key = (card, item) => `${card.topic}/${item}`;

/** Every choice and note sent on this card, latest send winning, per question. */
export function sentOn(card) {
  const out = {};
  for (const a of card.answers || []) {
    for (const [id, choice] of Object.entries(a.choices || {})) out[id] = { ...(out[id] || {}), choice, at: a.at };
    for (const [id, note] of Object.entries(a.notes || {})) if (note) out[id] = { ...(out[id] || {}), note, at: a.at };
  }
  return out;
}

// A row counts as answered once a choice or a note for it was sent, as on the server.
export const answered = (card, id) => Boolean(sentOn(card)[id]?.choice || sentOn(card)[id]?.note);
export function pendingOf(card) {
  return card.items.filter((it) => !answered(card, it.id));
}

export const liveCards = () => desk.cards.filter((c) => c.status === 'open');
export const inbox = () => liveCards().filter((c) => pendingOf(c).length > 0)
  .sort((a, b) => b.created_at.localeCompare(a.created_at));
// Pendientes is every card waiting for the reader. Borradores holds plans the reader already answered
// that are still open: drafts until the agent files them as tickets or closes them.
export const pending = inbox;
const answeredPlans = () => liveCards().filter((c) => c.kind === 'plan_draft' && pendingOf(c).length === 0)
  .sort((a, b) => b.created_at.localeCompare(a.created_at));
/** A newer plan from the same place (thread) as this one, if any: it probably replaces this draft. */
export const newerPlan = (card) => card.from
  ? liveCards().filter((n) => n.kind === 'plan_draft' && n.id !== card.id && n.from === card.from && n.created_at > card.created_at)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
  : null;
export const drafts = () => answeredPlans().filter((c) => !newerPlan(c));
/** Drafts that a newer plan from the same place probably replaced; the reader confirms, nothing closes by itself. */
export const likelyReplaced = () => answeredPlans().filter((c) => newerPlan(c));

/** A card's tags: what its agent or the reader set, else the agent's name, so older cards still filter. */
export const tagsOf = (card) => (card.tags?.length ? card.tags : [card.author].filter(Boolean));
export const TAG_COLORS = ['gray', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'pink'];
export const colorOf = (tag) => desk.me.tag_colors?.[tag] ?? 'gray';

async function put(path, body) {
  const res = await fetch(path, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401) { location.href = '/login?next=/app'; return null; }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function setTags(card, tags) {
  if (desk.proto) { card.tags = tags; return; }
  const fresh = await put(`/app/api/cards/${encodeURIComponent(card.id)}/tags`, { tags });
  if (fresh) Object.assign(card, fresh);
}

export async function setColor(tag, color) {
  if (desk.proto) { desk.me.tag_colors = { ...desk.me.tag_colors, [tag]: color }; return; }
  const out = await put('/app/api/tag-colors', { tag, color });
  if (out) desk.me.tag_colors = out.tag_colors;
}

/** Every tag on the cards the app knows, most used first. */
export function allTags() {
  const count = new Map();
  for (const c of [...desk.cards, ...desk.history.cards]) for (const t of tagsOf(c)) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

export async function markReplaced(card, newer) {
  if (desk.proto) { card.status = 'replaced'; card.replaced_by = newer.id; return; }
  const res = await fetch(`/app/api/cards/${encodeURIComponent(card.id)}/replaced`, {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ by: newer.id }),
  });
  if (res.status === 401) { location.href = '/login?next=/app'; return; }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  Object.assign(card, await res.json());
}
/** Every card the app holds: the live ones and the History pages loaded so far. */
export const allCards = () => {
  const ids = new Set(desk.cards.map((c) => c.id));
  return [...desk.cards, ...desk.history.cards.filter((c) => !ids.has(c.id))];
};
/** History: cards that wait for nothing, newest first; a replaced round is read inside its successor. */
export const done = () => (desk.proto ? desk.cards.filter((c) => c.status !== 'replaced' && pendingOf(c).length === 0) : desk.history.cards.filter((c) => c.status !== 'replaced'))
  .sort((a, b) => b.created_at.localeCompare(a.created_at));

export async function loadHistory(more = false) {
  if (desk.proto) { desk.history.loaded = true; return; }
  const h = desk.history;
  h.loading = true;
  const params = new URLSearchParams();
  if (h.q) params.set('q', h.q);
  if (more && h.next) params.set('before', h.next);
  try {
    const res = await fetch(`/app/api/history?${params}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = await res.json();
    const have = new Set(more ? h.cards.map((c) => c.id) : []);
    h.cards = [...(more ? h.cards : []), ...page.cards.filter((c) => !have.has(c.id))];
    h.next = page.next;
    h.loaded = true;
  } finally { h.loading = false; }
}

/** Older rounds of the same topic, newest first. */
export const roundsBefore = (card) => allCards()
  .filter((c) => c.topic === card.topic && c.round < card.round)
  .sort((a, b) => b.round - a.round);

export const draftOf = (card, item) => desk.drafts[key(card, item)] || {};
export function setDraft(card, item, patch) {
  const k = key(card, item);
  const next = { ...(desk.drafts[k] || {}), ...patch };
  if (!next.choice && !next.note) delete desk.drafts[k];
  else desk.drafts[k] = next;
}
// The note for the whole card (cards with rows; a one-question card keeps its note on the question).
const CARD_NOTE = '__card';
export const sentNote = (card) => (card.answers || []).at(-1)?.note ?? '';
export const cardNoteOf = (card) => desk.drafts[key(card, CARD_NOTE)]?.note;
export function setCardNote(card, note) {
  const k = key(card, CARD_NOTE);
  if (note === sentNote(card)) delete desk.drafts[k];
  else desk.drafts[k] = { note };
}
export const noteDirty = (card) => cardNoteOf(card) !== undefined && cardNoteOf(card) !== sentNote(card);

export const isDirty = (card, item) => {
  const d = draftOf(card, item);
  const s = sentOn(card)[item] || {};
  return (d.choice && d.choice !== s.choice) || (d.note && d.note !== s.note);
};

async function post(card, items) {
  const choices = {}, notes = {};
  for (const id of items) {
    const d = draftOf(card, id);
    if (d.choice) choices[id] = d.choice;
    if (d.note) notes[id] = d.note;
  }
  if (desk.proto) {
    await new Promise((r) => setTimeout(r, 350));
    card.answers = [...(card.answers || []), { at: new Date().toISOString(), choices, notes }];
  } else {
    const res = await fetch(`/app/api/cards/${encodeURIComponent(card.id)}/answer`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ choices, notes, version: card.version, ...(noteDirty(card) ? { note: cardNoteOf(card) } : {}) }),
    });
    if (res.status === 401) { location.href = '/login?next=/app'; throw new Error('sesión vencida'); }
    if (res.status === 409) {
      // The agent changed the card after it was loaded: show the new version, keep the drafts.
      const body = await res.json().catch(() => ({}));
      if (body.card) Object.assign(card, body.card);
      throw new Error('la tarjeta cambió; revisa y vuelve a enviar');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    Object.assign(card, await res.json());
  }
  for (const id of items) delete desk.drafts[key(card, id)];
  delete desk.drafts[key(card, CARD_NOTE)];
}

async function call(method, url) {
  const res = await fetch(url, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
  if (res.status === 401) { location.href = '/login?next=/app'; throw new Error('sesión vencida'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.json();
}

/** Confirm or discard an answer an agent drafted for the person. */
export async function decideDraft(card, draft, action) {
  if (desk.proto) { card.drafts = card.drafts.filter((d) => d.id !== draft.id); if (action === 'confirm') card.answers = [...(card.answers || []), { at: new Date().toISOString(), choices: { [card.items[0].id]: draft.choice }, notes: draft.note ? { [card.items[0].id]: draft.note } : {} }]; return; }
  Object.assign(card, await call('POST', `/app/api/drafts/${encodeURIComponent(draft.id)}/${action}`));
}

/** An earlier version of the card, as the agent first asked it. */
export const loadVersion = (card, version) => (desk.proto ? Promise.resolve({ version, title: card.title, why_html: '<p>Versión de prueba.</p>', items: card.items, links: [] }) : call('GET', `/app/api/cards/${encodeURIComponent(card.id)}/versions/${version}`));

export async function send(card, items) {
  const ks = items.map((id) => `${card.id}/${id}`);
  ks.forEach((k) => (desk.sending[k] = true));
  try { await post(card, items); } finally { ks.forEach((k) => delete desk.sending[k]); }
}
export const sendAll = (card) => send(card, card.items.filter((it) => isDirty(card, it.id)).map((it) => it.id));
export const toSend = (card) => card.items.filter((it) => isDirty(card, it.id)).length + (noteDirty(card) ? 1 : 0);

export function go(view, id = null) {
  location.hash = view === 'inbox' ? '#/' : `#/${view}${id ? '/' + id : ''}`;
}
function readHash() {
  const [, view = '', id = null] = location.hash.split('/');
  desk.route = { view: view || 'inbox', id };
  if (view && view !== 'c') desk.list = view;
  if (!view) desk.list = 'inbox';
}

/** A newer round of an open card arrived (from the server, or the prototype's test button). */
export function receive(card) {
  const old = desk.cards.find((c) => c.id === card.replaces);
  if (old) old.status = 'replaced';
  desk.cards = [...desk.cards, card];
  if (desk.route.view === 'c' && desk.route.id === old?.id) {
    desk.arrived = { from: old.round, to: card.round };
    go('c', card.id);
  }
}
export const simulateNewRound = (card) => receive(nextRound(card));

// Reads the cards again. A card that is open here and was replaced on the server moves the reader to
// the new round; drafts are kept by topic and question, so they carry over.
export async function refresh() {
  const res = await fetch('/app/api/inbox', { credentials: 'same-origin' });
  if (res.status === 401) { location.href = '/login?next=/app'; return; }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const fresh = (await res.json()).cards;
  const open = desk.route.view === 'c' ? desk.cards.find((c) => c.id === desk.route.id) : null;
  desk.cards = fresh;
  desk.loaded = true;
  if (open) {
    const newer = fresh.find((c) => c.replaces === open.id);
    if (newer) {
      desk.arrived = { from: open.round, to: newer.round };
      go('c', newer.id);
    }
  }
}

export async function start() {
  readHash();
  addEventListener('hashchange', readHash);
  if (desk.proto) { desk.cards = structuredClone(sampleCards); desk.me.project = 'Mi proyecto'; desk.loaded = true; return; }
  fetch('/app/api/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((me) => { if (me) desk.me = me; }).catch(() => {});
  try { await refresh(); } catch (e) { desk.error = e.message; }
  // New cards and new rounds: every 30 seconds while the tab is visible, and when it comes back.
  setInterval(() => { if (document.visibilityState === 'visible') refresh().catch(() => {}); }, 30000);
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh().catch(() => {}); });
}

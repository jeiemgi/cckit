// Client state for the desk app. One live card per topic: a card that `replaces` another hides the
// older round, which stays readable inside the live card. Drafts are kept per topic and question in
// localStorage, so they survive moving between questions, reloads and a new round arriving.
import { sampleCards, nextRound } from './sample.js';
import { getItem, setItem } from './storage.js';
import { flushSync, tick } from 'svelte';
import { groupImages } from './images.js';
import { flatten } from './flatten.js';
import { tagKey, tidyTag } from '../../../src/tag-rules.js';

const DRAFTS_KEY = 'desk:drafts:v1';
const load = () => { try { return JSON.parse(getItem(DRAFTS_KEY) || '{}'); } catch { return {}; } };

export const desk = $state({
  cards: [],
  drafts: load(), // { `${topic}/${item}`: { choice, note } }
  sending: {}, // { `${cardId}/${item}`: true } while a send is in flight
  files: {}, // { cardId: File[] } images attached to the next answer; files cannot live in localStorage
  lightbox: null, // { cardId, imageId } while an image is open, from the address `#/c/<card>/img/<image>`
  morph: [], // ids of the images that grow into the lightbox, or shrink back, during the transition
  arrived: null, // { from, to } when a newer round replaced the card that is open
  route: { view: 'inbox', id: null },
  list: 'inbox', // the list the open card was picked from
  history: { cards: [], next: null, q: '', loading: false, loaded: false },
  loaded: false,
  me: { project: '', role: '', logout_csrf: '', tag_colors: {}, tag_suggestions: [], desk: 'main', desks: [] },
  error: '',
  queued: {}, // { cardId: label } one-press answers waiting out their undo window
  toast: null, // { text, tone: 'ok' | 'error' } a short confirmation, gone by itself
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

// A row marked or noted on its images was answered without an option (the server lists it in
// `annotated`): it stops asking, and the agent reads it as feedback, never as an approval.
export const annotatedSent = (card, id) => (card.answers || []).some((a) => a.annotated?.includes(id));
// A row counts as answered once a choice, a note or a mark on its images was sent, as on the server.
export const answered = (card, id) => Boolean(sentOn(card)[id]?.choice || sentOn(card)[id]?.note || annotatedSent(card, id));
// A last answer with only a note for the whole card counts as sent whole, as on the server and the
// desk: the person answered the card itself, not its rows.
const noteOnly = (card) => {
  const last = card.answers?.at(-1);
  return Boolean(last?.note && !Object.keys(last.choices || {}).length && !Object.keys(last.notes || {}).length);
};
export function pendingOf(card) {
  if (noteOnly(card)) return [];
  return card.items.filter((it) => !answered(card, it.id));
}

export const liveCards = () => desk.cards.filter((c) => c.status === 'open');
// A card with something saved and not sent (a choice, a note, a mark on an image) stays in Pendientes
// even when every row was answered before, so the draft is never out of sight.
// A card the reader put off waits in Pospuestas until its day, out of Pendientes and its count; the
// server drops `postponed` on that day (the desk's time zone), so it comes back by itself.
const waiting = (c) => (pendingOf(c).length > 0 || toSend(c) > 0);
// A notice is a note with one question and nothing to look at: it asks nothing (marked seen with a «Visto»
// note) or takes one press (up to three options). It waits under Avisos, never in Pendientes.
export const isNotice = (c) => NOTE_KINDS.includes(c.kind) && c.items.length === 1 && c.items[0].options.length <= 3 && !c.images?.length && !c.prototype;
export const notices = () => liveCards().filter((c) => isNotice(c) && pendingOf(c).length > 0 && !desk.queued[c.id])
  .sort((a, b) => b.created_at.localeCompare(a.created_at));
export const inbox = () => liveCards().filter((c) => !isNotice(c) && !c.postponed && waiting(c))
  .sort((a, b) => b.created_at.localeCompare(a.created_at));
/** Cards put off, the soonest day first. */
export const postponedCards = () => liveCards().filter((c) => c.postponed && waiting(c))
  .sort((a, b) => a.postponed.until.localeCompare(b.postponed.until) || b.created_at.localeCompare(a.created_at));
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
// A card's tags as agents or the person set them. The author is not a tag: it is shown on the row's
// first line already, and as a filter it gave chips like a script name or a whole thread title.
// Tags compare without regard to case, so "Claude" and "claude" are one filter.
export { tagKey };
// One spelling per tag across the desk: the one most cards use (ties: the first in sort order), so
// "Mesa" and "mesa" show as one tag in filters, on cards and in Settings. Stored tags stay as written.
let spellingCache = { cards: null, history: null, n: -1, map: new Map() };
export function tagLabel(tag) {
  const size = desk.cards.length + desk.history.cards.length;
  if (spellingCache.cards !== desk.cards || spellingCache.history !== desk.history.cards || spellingCache.n !== size) {
    const n = new Map();
    for (const c of [...desk.cards, ...desk.history.cards]) for (const t of c.tags ?? []) {
      const k = tagKey(t); const m = n.get(k) ?? new Map(); m.set(t.trim(), (m.get(t.trim()) ?? 0) + 1); n.set(k, m);
    }
    const map = new Map();
    for (const [k, m] of n) map.set(k, [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]);
    spellingCache = { cards: desk.cards, history: desk.history.cards, n: size, map };
  }
  return spellingCache.map.get(tagKey(tag)) ?? (desk.me.tag_suggestions ?? []).find((s) => tagKey(s) === tagKey(tag)) ?? tidyTag(tag);
}
// A card's tags in the desk's spelling, one per tag even when the card holds "Mesa" and "mesa".
export const tagsOf = (card) => [...new Map((card.tags ?? []).map((t) => [tagKey(t), tagLabel(t)])).values()];
export const TAG_COLORS = ['gray', 'blue', 'green', 'amber', 'purple', 'teal', 'pink'];
export const colorOf = (tag) => {
  const set = desk.me.tag_colors ?? {};
  if (set[tag]) return set[tag];
  const hit = Object.keys(set).find((k) => tagKey(k) === tagKey(tag));
  return hit ? set[hit] : 'gray';
};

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

/** The desk's suggested tags (Ajustes › Etiquetas): a start when tagging a card, not a limit. */
export async function setSuggestions(tags) {
  if (desk.proto) { desk.me.tag_suggestions = tags; return; }
  const out = await put('/app/api/tag-suggestions', { tags });
  if (out) desk.me.tag_suggestions = out.tag_suggestions;
}
/** Tags to offer when tagging: the suggested ones, then the ones in use, one per tag. */
export function offeredTags() {
  const seen = new Set();
  return [...(desk.me.tag_suggestions ?? []), ...allTags()].filter((t) => !seen.has(tagKey(t)) && seen.add(tagKey(t)));
}

/** Every tag on the cards the app knows, most used first. */
export function allTags() {
  const count = new Map();
  for (const c of [...desk.cards, ...desk.history.cards]) for (const t of tagsOf(c)) count.set(t, (count.get(t) ?? 0) + 1);
  // tagsOf gives the desk's one spelling, so "Mesa" and "mesa" count as one tag here.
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
/** Put a card off until a day (YYYY-MM-DD), or bring it back with null. Not an answer. */
export async function postpone(card, until) {
  if (desk.proto) { card.postponed = until ? { until, at: new Date().toISOString() } : null; return; }
  const res = await fetch(`/app/api/cards/${encodeURIComponent(card.id)}/postpone`, {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ until }),
  });
  if (res.status === 401) { location.href = '/login?next=/app'; return; }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const fresh = await res.json();
  card.postponed = fresh.postponed;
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
  const v = visualOf(card);
  const files = filesOf(card);
  const data = {
    choices, notes, version: card.version,
    ...(noteDirty(card) ? { note: cardNoteOf(card) } : {}),
    ...(v.marks.length ? { marks: v.marks } : {}),
    ...(Object.keys(v.image_notes).length ? { image_notes: v.image_notes } : {}),
    ...(v.proto_notes.length ? { proto_notes: v.proto_notes } : {}),
  };
  if (desk.proto) {
    await new Promise((r) => setTimeout(r, 350));
    card.answers = [...(card.answers || []), { id: `a${Date.now()}`, by: desk.me.id, at: new Date().toISOString(), choices, notes, marks: v.marks.map((m, i) => ({ ...m, n: i + 1 })), image_notes: v.image_notes, proto_notes: v.proto_notes, attached: files.map((f, i) => ({ n: i + 1, src: URL.createObjectURL(f) })) }];
  } else {
    let body;
    let headers = { 'content-type': 'application/json' };
    if (files.length) {
      body = new FormData();
      body.set('data', JSON.stringify(data));
      for (const f of files) body.append('images', f);
      headers = {};
    } else body = JSON.stringify(data);
    const res = await fetch(`/app/api/cards/${encodeURIComponent(card.id)}/answer`, { method: 'POST', credentials: 'same-origin', headers, body });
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
  delete desk.drafts[vkey(card)];
  delete desk.files[card.id];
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
export const toSend = (card) => card.items.filter((it) => isDirty(card, it.id)).length + (noteDirty(card) ? 1 : 0) + visualCount(card);

// What the person puts on the card's images and prototype before sending: new marks, image notes and
// pins, kept per card (image ids belong to one card, not to the topic) in localStorage.
const vkey = (card) => `visual:${card.id}`;
const EMPTY_VISUAL = { marks: [], image_notes: {}, proto_notes: [] };
export const visualOf = (card) => desk.drafts[vkey(card)] || EMPTY_VISUAL;
export function setVisual(card, patch) {
  const next = { ...visualOf(card), ...patch };
  if (!next.marks.length && !Object.keys(next.image_notes).length && !next.proto_notes.length) delete desk.drafts[vkey(card)];
  else desk.drafts[vkey(card)] = next;
}
/** The image note the person last sent, or ''. */
export const sentImageNote = (card, imageId) => [...(card.answers || [])].reverse().find((a) => a.by === desk.me.id && a.image_notes?.[imageId] !== undefined)?.image_notes[imageId] ?? '';
export const imageNoteOf = (card, imageId) => visualOf(card).image_notes[imageId] ?? sentImageNote(card, imageId);
export function setImageNote(card, imageId, note) {
  const notes = { ...visualOf(card).image_notes };
  if (note === sentImageNote(card, imageId)) delete notes[imageId];
  else notes[imageId] = note;
  setVisual(card, { image_notes: notes });
}
export const filesOf = (card) => desk.files[card.id] || [];
export function setFiles(card, files) {
  if (files.length) desk.files[card.id] = files;
  else delete desk.files[card.id];
}
export const MAX_FILES = 5;
// What the person drew on an image they attached: the file as picked, its marks and its note. The file
// that is sent is a copy with them drawn in (lib/flatten.js), so the answer agents read keeps its
// format; this keeps the editor able to change the marks until the answer is sent.
const drawn = new WeakMap();
export const drawnOf = (file) => drawn.get(file) ?? { source: file, marks: [], note: '' };
/** Replaces an attached image with a copy that carries these marks and this note. Returns the new file. */
export async function redraw(card, file, marks, note) {
  const { source } = drawnOf(file);
  const kept = marks.map((m) => ({ ...m, note: (m.note ?? '').trim() }));
  const text = (note ?? '').trim();
  const next = kept.length || text ? await flatten(source, kept, text) : source;
  if (next !== source) drawn.set(next, { source, marks: kept, note: text });
  setFiles(card, filesOf(card).map((f) => (f === file ? next : f)));
  return next;
}

let toastTimer;
/** A short confirmation at the bottom of the screen: a send that went through, an image that was refused. */
export function notify(text, tone = 'ok') {
  desk.toast = { text, tone };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (desk.toast = null), tone === 'error' ? 6000 : 4000);
}
/** The row an image of the card sits in: its own, or the only row when it names none. */
const rowOfImage = (card, imageId) => {
  const im = (card.images || []).find((i) => i.id === imageId);
  if (!im) return null;
  return card.items.some((it) => it.id === im.item_id) ? im.item_id : card.items.length === 1 ? card.items[0].id : null;
};
/** Whether the person marked or noted this row's images and has not sent it yet. */
export const annotatedDraft = (card, id) => {
  const v = visualOf(card);
  return v.marks.some((m) => rowOfImage(card, m.image_id) === id)
    || Object.entries(v.image_notes).some(([imageId, note]) => note && rowOfImage(card, imageId) === id);
};
export const visualCount = (card) => {
  const v = visualOf(card);
  return v.marks.length + Object.keys(v.image_notes).length + (v.proto_notes.length ? 1 : 0) + filesOf(card).length;
};
/** Marks the person sent earlier and did not take back, for one image. */
export const sentMarks = (card, imageId) => (card.answers || []).flatMap((a) => (a.marks || []).filter((m) => m.image_id === imageId).map((m) => ({ ...m, answer_id: a.id, mine: a.by === desk.me.id })));

export async function withdrawMark(card, mark) {
  if (desk.proto) {
    for (const a of card.answers) if (a.id === mark.answer_id) a.marks = a.marks.filter((m) => !(m.image_id === mark.image_id && m.n === mark.n));
    return;
  }
  const res = await fetch(`/app/api/cards/${encodeURIComponent(card.id)}/marks/withdraw`, {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answer_id: mark.answer_id, image_id: mark.image_id, n: mark.n }),
  });
  if (res.status === 401) { location.href = '/login?next=/app'; throw new Error('sesión vencida'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  Object.assign(card, await res.json());
}
// An open image is a place of its own: `#/c/<card>/img/<image>`. Opening adds a history entry, so Back
// closes it; moving between images replaces that entry, so one Back is always enough.
const imageHash = (cardId, imageId) => `#/c/${cardId}/img/${encodeURIComponent(imageId)}`;
export function openImage(card, image) {
  history.pushState({ image: true }, '', imageHash(card.id, image.id));
  readHash();
}
export function showImage(card, image) {
  history.replaceState(history.state, '', imageHash(card.id, image.id));
  desk.lightbox = { cardId: card.id, imageId: image.id };
}
export function closeImage() {
  if (history.state?.image) { history.back(); return; }
  history.replaceState(null, '', `#/c/${desk.lightbox.cardId}`); // the address was opened directly
  readHash();
}

/** Opens or closes the lightbox; the image and its pair travel between the card and the lightbox. */
function setLightbox(next, moved = false) {
  const was = desk.lightbox;
  if (was?.cardId === next?.cardId && was?.imageId === next?.imageId) return;
  const { cardId, imageId } = next ?? was;
  const back = () => { if (was && !next) tick().then(() => document.getElementById(`shot-${imageId}`)?.focus({ preventScroll: true })); };
  const images = desk.cards.find((c) => c.id === cardId)?.images ?? [];
  if (Boolean(was) === Boolean(next) || moved || !images.length || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    desk.lightbox = next;
    back();
    return;
  }
  desk.morph = (groupImages(images).find((g) => g.some((im) => im.id === imageId)) ?? []).map((im) => im.id);
  flushSync();
  const run = document.startViewTransition(() => { desk.lightbox = next; flushSync(); back(); });
  run.ready.catch(() => {}); // skipped, as when the tab is hidden: the change itself still happens
  run.finished.finally(() => { desk.morph = []; });
}
export const morphName = (im) => (desk.morph.includes(im.id) ? `shot-${im.id}` : 'none');

export function go(view, id = null) {
  location.hash = view === 'inbox' ? '#/' : `#/${view}${id ? '/' + id : ''}`;
}
// Screen changes cross-fade with a View Transition where the browser has them and motion is not
// reduced; elsewhere the screen swaps at once.
function readHash() {
  const swap = () => applyHash();
  // Same card, only the image changed: the lightbox has its own transition (setLightbox).
  const [, view = '', id = null] = location.hash.split('/');
  if (view === 'c' && desk.route.view === 'c' && desk.route.id === id) return swap();
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || calm || !desk.loaded) return swap();
  document.startViewTransition(() => flushSync(swap));
}
function applyHash() {
  const [, view = '', id = null, sub, image] = location.hash.split('/');
  const moved = desk.route.view !== (view || 'inbox') || desk.route.id !== id;
  desk.route = { view: view || 'inbox', id };
  if (view && view !== 'c') desk.list = view;
  if (!view) desk.list = 'inbox';
  setLightbox(view === 'c' && sub === 'img' && image ? { cardId: id, imageId: decodeURIComponent(image) } : null, moved);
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
  // The inbox sends summaries. A card already read whole stays whole while nothing in it changed.
  const old = new Map(desk.cards.map((c) => [c.id, c]));
  desk.cards = fresh.map((c) => {
    const o = old.get(c.id);
    if (!o || o.full === false || o.version !== c.version || o.state !== c.state || (o.answers?.length ?? 0) !== (c.answers?.length ?? 0)) return c;
    return Object.assign(o, { tags: c.tags, status: c.status, round: c.round, topic: c.topic, agent_read: c.agent_read, drafts: c.drafts, replaced_by: c.replaced_by });
  });
  desk.loaded = true;
  if (open) {
    const newer = fresh.find((c) => c.replaces === open.id);
    if (newer) {
      desk.arrived = { from: open.round, to: newer.round };
      go('c', newer.id);
    }
  }
}

// The whole card (text, images, prototype), read when it is opened: the inbox carries summaries.
const reading = new Set();
export async function ensureFull(card) {
  if (!card || card.full !== false || reading.has(card.id)) return;
  reading.add(card.id);
  try {
    const res = await fetch(`/app/api/cards/${encodeURIComponent(card.id)}`, { credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/login?next=/app'; return; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const whole = await res.json();
    const live = desk.cards.find((c) => c.id === card.id) ?? card;
    Object.assign(live, whole, { round: live.round ?? whole.round, topic: live.topic ?? whole.topic });
  } finally {
    reading.delete(card.id);
  }
}

export async function start() {
  applyHash();
  addEventListener('hashchange', readHash);
  if (desk.proto) { desk.cards = structuredClone(sampleCards); desk.me.project = 'Mi proyecto'; desk.me.agent = true; desk.me.tag_suggestions = ['API', 'Console', 'Operator']; desk.me.desks = [{ id: 'main', name: 'Mi proyecto', color: '#166534', text: '#ffffff', color_dark: '#4ade80', text_dark: '#052e16' }, { id: 'lab', name: 'Otro cliente', color: '#6d28d9', text: '#ffffff', color_dark: '#c4b5fd', text_dark: '#1e1036' }]; desk.loaded = true; return; }
  fetch('/app/api/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((me) => { if (me) desk.me = me; }).catch(() => {});
  try { await refresh(); } catch (e) { desk.error = e.message; }
  // New cards and new rounds: every 30 seconds while the tab is visible, and when it comes back.
  setInterval(() => { if (document.visibilityState === 'visible') refresh().catch(() => {}); }, 30000);
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh().catch(() => {}); });
}

/** Reads the frame again (project name, desks and their colours) after a setting changed. */
export async function refreshMe() {
  if (desk.proto) return;
  const res = await fetch('/app/api/me', { credentials: 'same-origin' });
  if (res.ok) desk.me = await res.json();
}

/** Puts the current desk's colours on the page after Ajustes changed them: a stylesheet loaded after the
 * inline theme wins over it, and CSP allows it ('self'). */
export function reloadTheme() {
  if (desk.proto) return;
  let link = document.getElementById('desk-theme-live');
  if (!link) {
    link = document.createElement('link');
    link.id = 'desk-theme-live';
    link.rel = 'stylesheet';
    document.head.append(link);
  }
  link.href = `/app/api/theme.css?v=${Date.now()}`;
}

/** Switches to another desk (another organization's cards, colours and settings) and opens its inbox.
 * The server checks the person may use it and keeps the choice in a cookie; the page reloads in its colours. */
export async function switchDesk(id) {
  if (id === desk.me.desk) return;
  if (desk.proto) { desk.me.desk = id; return; }
  const res = await fetch('/app/api/desk', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const slug = desk.me.desks?.find((d) => d.id === id)?.slug ?? id;
  location.assign(`/app/${slug}`);
}

const NOTE_KINDS = ['trace_note'];
// One press: a card with one question, at most three options and nothing irreversible is answered
// from its row in the list or the summary. A note that asks nothing (trace_note) takes «Visto», sent as a
// note, so it is never read as an approval. The press waits UNDO_MS with a «Deshacer», then sends.
export const UNDO_MS = 5000;
export const SEEN = 'Visto';
export function quickOptions(card) {
  // Images and a prototype are there to be looked at before answering, so such a card is opened.
  if (card.status !== 'open' || card.irreversible || card.items.length !== 1 || toSend(card) || card.images?.length || card.prototype) return null;
  if (pendingOf(card).length === 0) return null;
  const opts = card.items[0].options.map((o) => o.label);
  if (opts.length >= 1 && opts.length <= 3) return opts;
  if (!opts.length && NOTE_KINDS.includes(card.kind)) return [SEEN];
  return null;
}
/** Cards that look alike: the same kind, title, author and one-press options. */
export const quickGroupKey = (card) => [card.kind, card.title, card.author, (quickOptions(card) || []).join('|')].join('\u0000');
/** Groups of two or more alike one-press cards among `cards`, in list order. */
export function quickGroups(cards) {
  const groups = new Map();
  for (const c of cards) {
    if (!quickOptions(c) || desk.queued[c.id]) continue;
    const k = quickGroupKey(c);
    groups.set(k, [...(groups.get(k) || []), c]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

const timers = {};
async function postQuick(card, label) {
  const id = card.items[0].id;
  const data = label === SEEN && !card.items[0].options.length ? { choices: {}, notes: { [id]: SEEN }, version: card.version } : { choices: { [id]: label }, notes: {}, version: card.version };
  if (desk.proto) {
    await new Promise((r) => setTimeout(r, 200));
    card.answers = [...(card.answers || []), { id: `a${Date.now()}`, by: desk.me.id, at: new Date().toISOString(), choices: data.choices, notes: data.notes }];
    return;
  }
  const res = await fetch(`/app/api/cards/${encodeURIComponent(card.id)}/answer`, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  if (res.status === 401) { location.href = '/login?next=/app'; throw new Error('sesión vencida'); }
  if (res.status === 409) {
    const body = await res.json().catch(() => ({}));
    if (body.card) Object.assign(card, body.card);
    throw new Error('la tarjeta cambió; ábrela y contesta de nuevo');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  Object.assign(card, await res.json());
}
async function flushQuick(card) {
  const label = desk.queued[card.id];
  clearTimeout(timers[card.id]);
  delete timers[card.id];
  if (!label) return;
  try {
    await postQuick(card, label);
  } catch (e) {
    desk.error = `No se envió «${card.title}»: ${e.message}`;
  } finally {
    delete desk.queued[card.id];
  }
}
/** Answer each card with `label` after the undo window. */
export function quickAnswer(cards, label) {
  for (const c of cards) {
    desk.queued[c.id] = label;
    clearTimeout(timers[c.id]);
    timers[c.id] = setTimeout(() => flushQuick(c), UNDO_MS);
  }
}
/** Take back the presses still waiting. */
export function undoQuick() {
  for (const id of Object.keys(desk.queued)) { clearTimeout(timers[id]); delete timers[id]; delete desk.queued[id]; }
}
/** Send what is waiting now: the page is being hidden or closed. */
export function flushAllQuick() {
  for (const id of Object.keys(desk.queued)) { const c = desk.cards.find((x) => x.id === id); if (c) flushQuick(c); }
}

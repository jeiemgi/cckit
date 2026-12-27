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

export function pendingOf(card) {
  const sent = sentOn(card);
  return card.items.filter((it) => !sent[it.id]?.choice);
}

export const liveCards = () => desk.cards.filter((c) => c.status === 'open');
export const inbox = () => liveCards().filter((c) => pendingOf(c).length > 0)
  .sort((a, b) => b.created_at.localeCompare(a.created_at));
export const done = () => desk.cards.filter((c) => c.status === 'open' && pendingOf(c).length === 0);

/** Older rounds of the same topic, newest first. */
export const roundsBefore = (card) => desk.cards
  .filter((c) => c.topic === card.topic && c.round < card.round)
  .sort((a, b) => b.round - a.round);

export const draftOf = (card, item) => desk.drafts[key(card, item)] || {};
export function setDraft(card, item, patch) {
  const k = key(card, item);
  const next = { ...(desk.drafts[k] || {}), ...patch };
  if (!next.choice && !next.note) delete desk.drafts[k];
  else desk.drafts[k] = next;
}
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
    const res = await fetch(`/app/api/cards/${card.id}/answer`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ choices, notes }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    Object.assign(card, await res.json());
  }
  for (const id of items) delete desk.drafts[key(card, id)];
}

export async function send(card, items) {
  const ks = items.map((id) => `${card.id}/${id}`);
  ks.forEach((k) => (desk.sending[k] = true));
  try { await post(card, items); } finally { ks.forEach((k) => delete desk.sending[k]); }
}
export const sendAll = (card) => send(card, card.items.filter((it) => isDirty(card, it.id)).map((it) => it.id));

export function go(view, id = null) {
  location.hash = view === 'inbox' ? '#/' : `#/${view}${id ? '/' + id : ''}`;
}
function readHash() {
  const [, view = '', id = null] = location.hash.split('/');
  desk.route = { view: view || 'inbox', id };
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

export async function start() {
  if (desk.proto) desk.cards = structuredClone(sampleCards);
  else {
    const res = await fetch('/app/api/inbox', { credentials: 'same-origin' });
    desk.cards = (await res.json()).cards;
  }
  readHash();
  addEventListener('hashchange', readHash);
}

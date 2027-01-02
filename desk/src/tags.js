// Tags on the server: each desk's suggested tags, the tags its cards use, and the check a card's tags
// pass when an agent creates it or a person changes them. The rules are in tag-rules.js.

import { HttpError, json } from './http.js';
import { cardTags } from './cards.js';
import { deskKey } from './desks.js';
import { MAX_SUGGESTIONS, TAG_PROBLEMS, TAG_RULES, deskSpelling, tagKey, tagProblem, tidyTag } from './tag-rules.js';

const KEY = 'tag_suggestions';
const SCAN = 2000; // the newest cards read for the tags in use

const list = (value) => String(value || '').split(',').map(tidyTag).filter(Boolean);

// A list of suggested tags: each follows the rules, one per tag whatever its letter case.
export function parseSuggestions(value) {
  if (!Array.isArray(value) || value.length > MAX_SUGGESTIONS) throw new HttpError(400, `tags must be a list of at most ${MAX_SUGGESTIONS} tags`);
  const out = [];
  for (const raw of value) {
    if (typeof raw !== 'string') throw new HttpError(400, 'each suggested tag must be a string');
    const tag = tidyTag(raw);
    const problem = tagProblem(tag);
    if (problem) throw new HttpError(400, `tag "${tag}" ${TAG_PROBLEMS[problem]}`);
    if (!out.some((t) => tagKey(t) === tagKey(tag))) out.push(tag);
  }
  return out;
}

/** The desk's suggested tags: what a person saved in Ajustes, else the deployment's DESK_TAG_SUGGESTIONS. */
export async function readSuggestions(env, desk) {
  const row = await env.DB.prepare('SELECT value_json FROM settings WHERE key = ?').bind(deskKey(KEY, desk)).first();
  if (row) { try { const v = JSON.parse(row.value_json); if (Array.isArray(v)) return v.filter((t) => typeof t === 'string'); } catch { /* unreadable: fall back */ } }
  return list(env.DESK_TAG_SUGGESTIONS).filter((t) => !tagProblem(t));
}

export async function writeSuggestions(env, desk, tags, by, at) {
  const key = deskKey(KEY, desk);
  const value = JSON.stringify(tags);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value_json = ?2, updated_at = ?3, updated_by = ?4`,
    ).bind(key, value, at, by),
    env.DB.prepare('INSERT INTO settings_history (key, value_json, changed_at, changed_by) VALUES (?, ?, ?, ?)').bind(key, value, at, by),
  ]);
  return tags;
}

/** The tags the desk's cards use, most used first: [{tag, cards}] in the spelling most cards have. */
export async function usedTags(db, desk) {
  const { results } = await db.prepare(`SELECT tags_json FROM cards WHERE desk_id = ? AND tags_json IS NOT NULL ORDER BY created_at DESC LIMIT ${SCAN}`).bind(desk).all();
  const byKey = new Map();
  for (const r of results) {
    let tags;
    try { tags = JSON.parse(r.tags_json); } catch { continue; }
    for (const t of Array.isArray(tags) ? tags : []) {
      const e = byKey.get(tagKey(t)) ?? { n: 0, spellings: new Map() };
      e.n += 1;
      e.spellings.set(tidyTag(t), (e.spellings.get(tidyTag(t)) ?? 0) + 1);
      byKey.set(tagKey(t), e);
    }
  }
  return [...byKey.values()]
    .map((e) => ({ tag: [...e.spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0], cards: e.n }))
    .sort((a, b) => b.cards - a.cards || a.tag.localeCompare(b.tag));
}

// The tags the desk knows, suggested first: the spelling a matching tag is stored in.
async function known(env, desk) {
  const [suggested, used] = await Promise.all([readSuggestions(env, desk), usedTags(env.DB, desk)]);
  return { suggested, used, all: [...suggested, ...used.map((u) => u.tag)] };
}

/**
 * The tags of a card being created. The card is never refused over a tag's wording: a tag that breaks
 * a rule, or that is the card's author, agent, model or kind, is left out and named in `warnings`; a tag the
 * desk does not know yet is kept and named too, with the tags it could have reused.
 */
export async function createTags(env, desk, value, { author, agent, model, kind } = {}) {
  const raw = cardTags(value);
  if (!raw.length) return { tags: [], warnings: [] };
  const { all } = await known(env, desk);
  const notTags = new Map([[author, 'the author'], [agent, 'the agent'], [model, 'the model'], [kind, 'the kind of card']].filter(([v]) => v).map(([v, what]) => [tagKey(v), what]));
  const tags = [];
  const warnings = [];
  for (const t of raw) {
    const problem = tagProblem(t);
    if (problem) { warnings.push(`tags: "${t}" was left out: it ${TAG_PROBLEMS[problem]}.`); continue; }
    if (notTags.has(tagKey(t))) { warnings.push(`tags: "${t}" was left out: it is ${notTags.get(tagKey(t))}, which the card shows already. A tag names the part of the product the card is about.`); continue; }
    const spelled = deskSpelling(t, all);
    if (tags.some((x) => tagKey(x) === tagKey(spelled))) continue;
    if (!all.some((x) => tagKey(x) === tagKey(t))) {
      warnings.push(`tags: "${spelled}" is new on this desk.${all.length ? ` Reuse one of these when it fits: ${all.slice(0, 20).join(', ')}.` : ''} See the tags_list function for the rules.`);
    }
    tags.push(spelled);
  }
  return { tags, warnings };
}

/** The tags a person sets on a card: one that breaks a rule is refused, one the desk has takes its spelling. */
export async function personTags(env, desk, value) {
  const raw = cardTags(value);
  if (!raw.length) return [];
  const { all } = await known(env, desk);
  const out = [];
  for (const t of raw) {
    const problem = tagProblem(t);
    if (problem) throw new HttpError(400, `tag "${t}" ${TAG_PROBLEMS[problem]}`);
    const spelled = deskSpelling(t, all);
    if (!out.some((x) => tagKey(x) === tagKey(spelled))) out.push(spelled);
  }
  return out;
}

/** GET /api/tags: the rules, the desk's suggested tags and the tags its cards use. */
export async function tagsGuide(env, desk) {
  const { suggested, used } = await known(env, desk);
  return json({ rules: TAG_RULES, suggested, used });
}

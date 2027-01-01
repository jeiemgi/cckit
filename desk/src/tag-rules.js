// The rules a tag follows, for the server and the app alike (the app imports this file).
// Tags are free: a person or an agent may write a new one. The rules keep them from being random:
//
//   1. A tag names the part of the product or the project the card is about ("API", "Console",
//      "Operator"). It is never the agent, the model, a person, the kind of card, a status, a date,
//      or an issue number: the desk shows those already.
//   2. One to three words, 2 to 24 characters, starting with a letter or a digit. Letters, digits,
//      spaces and . & + / - only.
//   3. A tag the desk already has is reused in the desk's spelling; a new one is written only when
//      none fits. Each desk keeps a list of suggested tags (Ajustes › Etiquetas), which is a start,
//      not a limit.
export const MAX_TAGS = 5;
export const MAX_TAG = 24;
export const MIN_TAG = 2;
export const MAX_TAG_WORDS = 3;
export const MAX_SUGGESTIONS = 30;

export const TAG_RULES = [
  'A tag names the part of the product or the project the card is about (API, Console, Operator): never the agent, the model, a person, the kind of card, a status, a date or an issue number.',
  `One to ${MAX_TAG_WORDS} words, ${MIN_TAG} to ${MAX_TAG} characters, starting with a letter or a digit; letters, digits, spaces and . & + / - only.`,
  'Reuse a tag the desk already has (suggested or used) before writing a new one; a tag that differs only in letter case is stored in the desk\'s spelling.',
  `At most ${MAX_TAGS} tags on a card.`,
];

/** One spelling of a tag as typed: trimmed, runs of spaces as one. */
export const tidyTag = (tag) => String(tag ?? '').trim().replace(/\s+/g, ' ');
export const tagKey = (tag) => tidyTag(tag).toLowerCase();

/** Why a tag breaks the rules, as a short code, or null when it follows them. */
export function tagProblem(tag) {
  const t = tidyTag(tag);
  if (t.length < MIN_TAG) return 'short';
  if (t.length > MAX_TAG) return 'long';
  if (!/^[\p{L}\p{N}]/u.test(t)) return 'start';
  if (/[^\p{L}\p{N} .&+/-]/u.test(t)) return 'chars';
  if (t.split(' ').length > MAX_TAG_WORDS) return 'words';
  if (!/\p{L}/u.test(t)) return 'number';
  if (/\d{2,4}[-/.]\d{1,2}/.test(t)) return 'date';
  if (/(?<![\p{L}\p{N}])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}(?![\p{L}\p{N}])/iu.test(t)) return 'id';
  return null;
}

/** What each code means, for the agent that sent the tag. */
export const TAG_PROBLEMS = {
  short: `shorter than ${MIN_TAG} characters`,
  long: `longer than ${MAX_TAG} characters`,
  start: 'does not start with a letter or a digit',
  chars: 'has a character other than letters, digits, spaces and . & + / -',
  words: `has more than ${MAX_TAG_WORDS} words`,
  number: 'has no letters (an issue number, a version or a date is not a tag)',
  date: 'holds a date',
  id: 'holds an id or a hash',
};

/** The desk's spelling of a tag: the first of `known` that matches whatever the letter case, else the tag as typed. */
export function deskSpelling(tag, known) {
  const k = tagKey(tag);
  return known.find((x) => tagKey(x) === k) ?? tidyTag(tag);
}

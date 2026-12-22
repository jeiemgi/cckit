// What the header of a card says: who asks and from where, with nothing said twice, and when in the
// desk's time zone. Plain data only; src/pages.js turns it into HTML.

const SEPARATOR = ' · ';
const EDGES = /^[\s:;,.·|/—–-]+|[\s:;,.·|/—–-]+$/g;

const wordsOf = (phrase) => new RegExp(`(?<![\\p{L}\\p{N}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu');
const tidy = (value) => value.replace(/\s+/g, ' ').trim();
const contains = (whole, part) => Boolean(whole) && wordsOf(part).test(whole);

// `place` is `requested_from` when it is plain text; an https one is the link instead, so pass ''.
// The first part of the author always stays. A later " · " part that the conversation title or the place
// already says is dropped; then the title and the author are cut out of the place.
export function originOf({ author, token, title, place }) {
  const subject = tidy(title ?? '');
  const from = tidy(place ?? '');
  const [first = token, ...rest] = tidy(author ?? '').split(SEPARATOR).map((p) => p.trim()).filter(Boolean);
  const who = [first, ...rest.filter((p) => !contains(subject, p) && !contains(from, p))];
  let left = from;
  for (const said of [subject, ...who]) if (said) left = left.replace(wordsOf(said), '');
  if (left !== from) left = tidy(left.replace(/\(\s*\)/g, '')).replace(EDGES, '');
  if (contains(subject, left)) left = '';
  return { who: who.join(SEPARATOR), title: subject, place: left };
}

// "just now", "5 min ago", "3 h ago", "2 days ago", with the words of `copy`.
export function ago(iso, now, copy) {
  const minutes = Math.floor((now.getTime() - Date.parse(iso)) / 60000);
  if (!(minutes >= 1)) return copy.justNow;
  if (minutes < 60) return copy.minutesAgo.replace('{n}', minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return copy.hoursAgo.replace('{n}', hours);
  const days = Math.floor(hours / 24);
  return (days === 1 ? copy.dayAgo : copy.daysAgo).replace('{n}', days);
}

// The exact time in `zone` (an IANA name). A name Intl does not know reads as UTC.
export function exactTime(iso, zone, lang) {
  const options = { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' };
  let format;
  try {
    format = new Intl.DateTimeFormat(lang, { ...options, timeZone: zone || 'UTC' });
  } catch {
    format = new Intl.DateTimeFormat(lang, { ...options, timeZone: 'UTC' });
  }
  return format.format(new Date(iso));
}

// Putting a card off until a day (migration 0023). A postponement belongs to one person: it takes the
// card out of their Pendientes until that day in the desk's time zone, and it is never an answer.
import { HttpError } from './http.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The furthest a card can be put off.
const MAX_DAYS = 366;

/** Today in the desk's time zone (DESK_TIMEZONE, UTC by default), as YYYY-MM-DD. */
export function today(env, now = new Date()) {
  let zone = env?.DESK_TIMEZONE || 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zone });
  } catch {
    zone = 'UTC';
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** The day a person asked for, checked: a later day than today, at most a year away; null brings the card back. */
export function parseUntil(value, env, now) {
  if (value === null) return null;
  if (typeof value !== 'string' || !DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new HttpError(400, 'until must be a date (YYYY-MM-DD) or null');
  const t = today(env, now);
  if (value <= t) throw new HttpError(400, 'until must be a day after today');
  if (value > addDays(t, MAX_DAYS)) throw new HttpError(400, `until must be within ${MAX_DAYS} days`);
  return value;
}

/** The postponement still in force from the newest row of each list, or null once its day has come. */
export function inForce(rows, day) {
  const last = rows?.at(-1);
  return last?.until && last.until > day ? { until: last.until, at: last.created_at, by: last.person_id } : null;
}

export async function postpone(db, cardId, personId, until, at) {
  await db.prepare('INSERT INTO card_postponements (card_id, person_id, until, created_at) VALUES (?, ?, ?, ?)').bind(cardId, personId, until, at).run();
}

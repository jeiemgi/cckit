// The language of the desk: the DESK_LANG var picks a copy module ("en" by default, "es"). A deploy has one
// language, so the pick is one module-wide binding, set on every request and cron run before anything reads it.
// Read `copy` when rendering: a string taken from it at module top level stays English.

import en from './copy.js';
import es from './copy.es.js';

const LANGUAGES = { en, es };

export let copy = en;

// The IANA time zone lists show their times in (DESK_TIMEZONE, UTC by default), set with the language.
export let zone = 'UTC';

export function useLanguage(env) {
  copy = Object.hasOwn(LANGUAGES, env?.DESK_LANG) ? LANGUAGES[env.DESK_LANG] : en;
  zone = env?.DESK_TIMEZONE || 'UTC';
}

// The project the desk belongs to: its name (shown where the menu names the desk), a logo (an https image
// shown instead of the name, which stays its alt text) and a favicon (an https icon for the browser tab).
// A person who may set the models edits them in Settings (settings key `project`); a field never set
// there falls back to the deployment's vars DESK_PROJECT_NAME, DESK_PROJECT_LOGO and DESK_FAVICON.
import { HttpError } from './http.js';
import { MAIN, deskKey, deskList } from './desks.js';

const KEY = 'project';
const MAX_NAME = 60;
const httpsOrNull = (v) => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v) && v.length <= 500 ? v : null);
const nameOrNull = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, MAX_NAME) : null);

export const projectFromEnv = (env = {}) => ({
  name: nameOrNull(env.DESK_PROJECT_NAME),
  logo: httpsOrNull(env.DESK_PROJECT_LOGO),
  favicon: httpsOrNull(env.DESK_FAVICON),
});

// Per desk (desks.js): another desk's name falls back to its name in DESKS, and it has no logo or icon
// until one is set for it.
export async function readProject(env, desk = MAIN) {
  const base = desk === MAIN ? projectFromEnv(env) : { name: deskList(env).find((d) => d.id === desk)?.name ?? desk, logo: null, favicon: null };
  let stored = {};
  try {
    const row = await env.DB.prepare('SELECT value_json FROM settings WHERE key = ?').bind(deskKey(KEY, desk)).first();
    stored = row ? JSON.parse(row.value_json) : {};
  } catch {
    stored = {};
  }
  const pick = (k) => (Object.hasOwn(stored, k) ? stored[k] : base[k]);
  return { name: pick('name'), logo: pick('logo'), favicon: pick('favicon') };
}

// `{name, logo, favicon}`: each one given replaces the stored value; null or "" clears it (the desk then
// shows its own name, or no logo or icon).
export function parseProject(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'the body must be an object');
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (!['name', 'logo', 'favicon'].includes(k)) throw new HttpError(400, `unknown field ${k}: use name, logo, favicon`);
    if (v === null || v === '') { out[k] = null; continue; }
    if (typeof v !== 'string') throw new HttpError(400, `${k} must be a string or null`);
    if (k === 'name') {
      if (v.trim().length > MAX_NAME || /\p{Cc}/u.test(v)) throw new HttpError(400, `name is one line of at most ${MAX_NAME} characters`);
      out.name = nameOrNull(v);
    } else {
      out[k] = httpsOrNull(v.trim());
      if (!out[k]) throw new HttpError(400, `${k} must be an https address`);
    }
  }
  return out;
}

export async function writeProject(env, changes, by, at, desk = MAIN) {
  const key = deskKey(KEY, desk);
  const row = await env.DB.prepare('SELECT value_json FROM settings WHERE key = ?').bind(key).first();
  const value = JSON.stringify({ ...(row ? JSON.parse(row.value_json) : {}), ...changes });
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value_json = ?2, updated_at = ?3, updated_by = ?4`,
    ).bind(key, value, at, by),
    env.DB.prepare('INSERT INTO settings_history (key, value_json, changed_at, changed_by) VALUES (?, ?, ?, ?)').bind(key, value, at, by),
  ]);
  return readProject(env, desk);
}

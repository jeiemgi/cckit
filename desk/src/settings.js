// The models scale: which model each role of the engineering loop runs on, set by a person, read by
// agents. Two sections, by how a run is billed: `plan` (a Claude plan's usage) and `api` (an API key).
// A role left null means "not set here": the caller keeps its own default. Agents only read.
//
//   GET /api/settings/models   any agent token, or a person who may read the desk
//   PUT /api/settings/models   a person whose role may set models (roles.js); body = the whole scale

import { HttpError, json } from './http.js';
import { canSetModels } from './roles.js';

export const MODEL_ROLES = ['judge', 'build', 'mechanical'];
export const BILLINGS = ['plan', 'api'];
// The model ids a person may pick. MODEL_IDS (comma-separated, a Worker var) replaces this list.
export const DEFAULT_MODEL_IDS = [
  'claude-fable-5-2',
  'claude-opus-5-6',
  'claude-opus-5-5',
  'claude-sonnet-5-6',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
];
const KEY = 'models';

export const modelIds = (env) => {
  const own = String(env.MODEL_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return own.length ? own : DEFAULT_MODEL_IDS;
};

const emptyScale = () => Object.fromEntries(BILLINGS.map((b) => [b, Object.fromEntries(MODEL_ROLES.map((r) => [r, null]))]));

// A scale from a request body: both sections, every role, each null or an id from the list.
export function parseScale(data, env) {
  const ids = modelIds(env);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'the scale must be an object');
  const out = emptyScale();
  for (const b of Object.keys(data)) if (!BILLINGS.includes(b)) throw new HttpError(400, `unknown section ${b}: use ${BILLINGS.join(', ')}`);
  for (const b of BILLINGS) {
    const section = data[b] ?? {};
    if (typeof section !== 'object' || Array.isArray(section)) throw new HttpError(400, `${b} must be an object`);
    for (const r of Object.keys(section)) if (!MODEL_ROLES.includes(r)) throw new HttpError(400, `unknown role ${b}.${r}: use ${MODEL_ROLES.join(', ')}`);
    for (const r of MODEL_ROLES) {
      const v = section[r] ?? null;
      if (v !== null && !ids.includes(v)) throw new HttpError(400, `${b}.${r} must be one of ${ids.join(', ')}, or null`);
      out[b][r] = v;
    }
  }
  return out;
}

export async function readScale(db) {
  const row = await db.prepare('SELECT value_json, updated_at, updated_by FROM settings WHERE key = ?').bind(KEY).first();
  if (!row) return { ...emptyScale(), updated_at: null, updated_by: null };
  return { ...emptyScale(), ...JSON.parse(row.value_json), updated_at: row.updated_at, updated_by: row.updated_by };
}

export async function writeScale(db, scale, by, at) {
  const value = JSON.stringify(scale);
  await db.batch([
    db.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value_json = ?2, updated_at = ?3, updated_by = ?4`,
    ).bind(KEY, value, at, by),
    db.prepare('INSERT INTO settings_history (key, value_json, changed_at, changed_by) VALUES (?, ?, ?, ?)').bind(KEY, value, at, by),
  ]);
  return readScale(db);
}

export async function handleModels(method, request, env, who, deps, readJson) {
  if (method === 'GET') return json({ ...(await readScale(env.DB)), model_ids: modelIds(env) });
  if (method === 'PUT') {
    if (who.type !== 'person' || !canSetModels(who.role)) throw new HttpError(403, 'only an admin may set the models');
    const scale = parseScale(await readJson(request), env);
    return json(await writeScale(env.DB, scale, who.id, deps.now().toISOString()));
  }
  throw new HttpError(405, 'method not allowed');
}

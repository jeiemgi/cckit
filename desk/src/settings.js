// The model scales: which model each role of the engineering loop runs on, set by a person, read by
// agents. A scale has a name and a table: rows are roles, columns are how a run is billed.
//
//   usage  a client's own plan (Claude Code, Codex, Grok Build, ...): one column per client, and a
//          cell offers only that client's provider's models
//   api    any call billed by an API key: one column, any provider's model
//
// One scale is active. A cell left null means "not set here": the run keeps its own default.
// Agents only read.
//
//   GET /api/settings/models                         the whole document: {active, scales, clients, model_ids, ...}
//   GET /api/settings/models?client=&billing=[&scale=] one column of one scale: {scale, label, judge, build, mechanical}
//   PUT /api/settings/models                         a person whose role may set models (roles.js); body = {active, scales}

import { HttpError, json } from './http.js';
import { canSetModels } from './roles.js';

export const MODEL_ROLES = ['judge', 'build', 'mechanical'];
export const BILLINGS = ['usage', 'api'];
// The clients a usage column exists for, and the provider each one runs. MODEL_CLIENTS
// (comma-separated `client:provider`, a Worker var) replaces this list.
export const DEFAULT_CLIENTS = [
  { id: 'claude-code', provider: 'anthropic' },
  { id: 'codex', provider: 'openai' },
  { id: 'grok-build', provider: 'xai' },
];
// The model ids a person may pick. MODEL_IDS (comma-separated, a Worker var) replaces this list.
export const DEFAULT_MODEL_IDS = [
  'claude-fable-5-2',
  'claude-opus-5-6',
  'claude-opus-5-5',
  'claude-sonnet-5-6',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
];
// A model id's provider, read from its prefix. An id that matches none is offered in the api column only.
const PROVIDER_PREFIXES = [
  ['anthropic', /^claude-/],
  ['openai', /^(gpt-|o\d|codex-)/],
  ['xai', /^grok-/],
];
export const providerOf = (id) => PROVIDER_PREFIXES.find(([, re]) => re.test(id))?.[0] ?? 'other';

const KEY = 'models';
const SCALE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_LABEL = 40;
const MAX_SCALES = 12;

const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

export const modelIds = (env) => {
  const own = list(env.MODEL_IDS);
  return own.length ? own : DEFAULT_MODEL_IDS;
};

export const clients = (env) => {
  const own = list(env.MODEL_CLIENTS).map((pair) => {
    const [id, provider] = pair.split(':').map((s) => s.trim());
    return { id, provider: provider || 'other' };
  });
  return own.length ? own : DEFAULT_CLIENTS;
};

// The ids a cell may hold: a usage cell only its client's provider's models, the api cell any.
export const idsFor = (env, billing, client) => {
  const ids = modelIds(env);
  if (billing === 'api') return ids;
  const provider = clients(env).find((c) => c.id === client)?.provider;
  return ids.filter((id) => providerOf(id) === provider);
};

const roles = (fill = null) => Object.fromEntries(MODEL_ROLES.map((r) => [r, fill]));

export const emptyScale = (env, label) => ({
  label,
  usage: Object.fromEntries(clients(env).map((c) => [c.id, roles()])),
  api: roles(),
});

export const emptyDocument = (env) => ({ active: 'standard', scales: { standard: emptyScale(env, 'Standard') } });

function parseRoles(data, where, allowed) {
  const out = roles();
  if (data === undefined || data === null) return out;
  if (typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, `${where} must be an object`);
  for (const r of Object.keys(data)) if (!MODEL_ROLES.includes(r)) throw new HttpError(400, `unknown role ${where}.${r}: use ${MODEL_ROLES.join(', ')}`);
  for (const r of MODEL_ROLES) {
    const v = data[r] ?? null;
    if (v !== null && !allowed.includes(v)) {
      throw new HttpError(400, `${where}.${r} must be one of ${allowed.join(', ') || '(no model for this client)'}, or null`);
    }
    out[r] = v;
  }
  return out;
}

function parseOne(name, data, env) {
  if (!SCALE_NAME.test(name)) throw new HttpError(400, `scale name ${name} must be 1 to 32 lowercase letters, digits or dashes`);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, `scale ${name} must be an object`);
  for (const k of Object.keys(data)) if (!['label', ...BILLINGS].includes(k)) throw new HttpError(400, `unknown field ${name}.${k}`);
  const label = String(data.label ?? name).trim().slice(0, MAX_LABEL) || name;
  const usage = data.usage ?? {};
  if (typeof usage !== 'object' || Array.isArray(usage)) throw new HttpError(400, `${name}.usage must be an object`);
  const known = clients(env).map((c) => c.id);
  for (const c of Object.keys(usage)) if (!known.includes(c)) throw new HttpError(400, `unknown client ${name}.usage.${c}: use ${known.join(', ')}`);
  return {
    label,
    usage: Object.fromEntries(known.map((c) => [c, parseRoles(usage[c], `${name}.usage.${c}`, idsFor(env, 'usage', c))])),
    api: parseRoles(data.api, `${name}.api`, idsFor(env, 'api')),
  };
}

// The whole document from a request body: every scale complete, each cell null or an allowed id,
// and the active scale one of them.
export function parseDocument(data, env) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'the body must be an object');
  for (const k of Object.keys(data)) if (!['active', 'scales'].includes(k)) throw new HttpError(400, `unknown field ${k}: use active, scales`);
  const scales = data.scales;
  if (scales === null || typeof scales !== 'object' || Array.isArray(scales)) throw new HttpError(400, 'scales must be an object');
  const names = Object.keys(scales);
  if (!names.length) throw new HttpError(400, 'at least one scale is needed');
  if (names.length > MAX_SCALES) throw new HttpError(400, `at most ${MAX_SCALES} scales`);
  const out = { active: data.active, scales: Object.fromEntries(names.map((n) => [n, parseOne(n, scales[n], env)])) };
  if (!names.includes(out.active)) throw new HttpError(400, `active must name a scale: ${names.join(', ')}`);
  return out;
}

// A stored document read against today's clients: a client added since gets an empty column, one
// removed is dropped.
function normalise(doc, env) {
  const known = clients(env).map((c) => c.id);
  const scales = Object.fromEntries(
    Object.entries(doc.scales ?? {}).map(([n, s]) => [
      n,
      { label: s.label ?? n, usage: Object.fromEntries(known.map((c) => [c, { ...roles(), ...(s.usage?.[c] ?? {}) }])), api: { ...roles(), ...(s.api ?? {}) } },
    ]),
  );
  if (!Object.keys(scales).length) return emptyDocument(env);
  return { active: scales[doc.active] ? doc.active : Object.keys(scales)[0], scales };
}

export async function readDocument(db, env) {
  const row = await db.prepare('SELECT value_json, updated_at, updated_by FROM settings WHERE key = ?').bind(KEY).first();
  if (!row) return { ...emptyDocument(env), updated_at: null, updated_by: null };
  return { ...normalise(JSON.parse(row.value_json), env), updated_at: row.updated_at, updated_by: row.updated_by };
}

export async function writeDocument(db, env, doc, by, at) {
  const value = JSON.stringify({ active: doc.active, scales: doc.scales });
  await db.batch([
    db.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value_json = ?2, updated_at = ?3, updated_by = ?4`,
    ).bind(KEY, value, at, by),
    db.prepare('INSERT INTO settings_history (key, value_json, changed_at, changed_by) VALUES (?, ?, ?, ?)').bind(KEY, value, at, by),
  ]);
  return readDocument(db, env);
}

// One column of one scale, the active one unless `scale` names another.
export function column(doc, env, { client, billing, scale }) {
  if (!BILLINGS.includes(billing)) throw new HttpError(400, `billing must be one of ${BILLINGS.join(', ')}`);
  const name = scale || doc.active;
  const s = doc.scales[name];
  if (!s) throw new HttpError(404, `no scale named ${name}`);
  let cells;
  if (billing === 'api') cells = s.api;
  else {
    if (!client) throw new HttpError(400, 'client is needed for usage');
    if (!s.usage[client]) throw new HttpError(404, `no client ${client}: use ${clients(env).map((c) => c.id).join(', ')}`);
    cells = s.usage[client];
  }
  return { scale: name, label: s.label, active: name === doc.active, billing, client: billing === 'api' ? null : client, ...cells, updated_at: doc.updated_at };
}

export async function handleModels(method, request, env, who, deps, readJson) {
  if (method === 'GET') {
    const doc = await readDocument(env.DB, env);
    const q = new URL(request.url).searchParams;
    if (q.has('billing') || q.has('client')) {
      return json(column(doc, env, { client: q.get('client'), billing: q.get('billing') ?? 'usage', scale: q.get('scale') }));
    }
    return json({ ...doc, clients: clients(env), model_ids: modelIds(env) });
  }
  if (method === 'PUT') {
    if (who.type !== 'person' || !canSetModels(who.role)) throw new HttpError(403, 'only an admin may set the models');
    const doc = parseDocument(await readJson(request), env);
    return json(await writeDocument(env.DB, env, doc, who.id, deps.now().toISOString()));
  }
  throw new HttpError(405, 'method not allowed');
}

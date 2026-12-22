import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ROLES } from '../src/roles.js';
import { providerOf } from '../src/settings.js';

const NONE = { judge: null, build: null, mechanical: null };
const DOC = {
  active: 'standard',
  scales: {
    standard: { label: 'Standard', usage: { 'claude-code': { judge: 'claude-fable-5-2', build: 'claude-opus-5-6', mechanical: 'claude-haiku-5-5' } } },
    saver: { label: 'Saver', usage: { 'claude-code': { build: 'claude-sonnet-5-6' } }, api: { judge: 'claude-opus-5-6' } },
  },
};
const get = (d, token, qs = '') => d.call('GET', `/api/settings/models${qs}`, { token });

test('the document starts with one empty active scale, a column per client and the api column', async () => {
  const d = await makeDesk();
  const r = await get(d, await d.agentToken());
  assert.equal(r.status, 200);
  assert.equal(r.body.active, 'standard');
  assert.deepEqual(Object.keys(r.body.scales.standard.usage), ['claude-code', 'codex', 'grok-build']);
  assert.deepEqual(r.body.scales.standard.usage.codex, NONE);
  assert.deepEqual(r.body.scales.standard.api, NONE);
  assert.equal(r.body.updated_by, null);
  assert.ok(r.body.model_ids.includes('claude-fable-5-2'));
  assert.deepEqual(r.body.clients.map((c) => c.id), ['claude-code', 'codex', 'grok-build']);
});

test('only admin and superadmin set the scales; an agent token never does', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  assert.equal((await d.call('PUT', '/api/settings/models', { token: agent, body: DOC })).status, 403);
  for (const role of ROLES) {
    const r = await d.call('PUT', '/api/settings/models', { token: await d.personToken(role), body: DOC });
    const may = role === 'admin' || role === 'superadmin';
    assert.equal(r.status, may ? 200 : 403, role);
  }
  const read = await get(d, agent);
  assert.equal(read.body.scales.standard.usage['claude-code'].judge, 'claude-fable-5-2');
  assert.deepEqual(read.body.scales.saver.usage.codex, NONE);
  assert.ok(read.body.updated_by);
});

test('one column of a scale: the active one by default, another by name', async () => {
  const d = await makeDesk();
  await d.call('PUT', '/api/settings/models', { token: await d.personToken('admin'), body: DOC });
  const agent = await d.agentToken();
  const usage = await get(d, agent, '?billing=usage&client=claude-code');
  assert.deepEqual(
    { scale: usage.body.scale, active: usage.body.active, judge: usage.body.judge, build: usage.body.build },
    { scale: 'standard', active: true, judge: 'claude-fable-5-2', build: 'claude-opus-5-6' },
  );
  assert.equal((await get(d, agent, '?billing=api')).body.judge, null);
  const saver = await get(d, agent, '?billing=api&scale=saver');
  assert.equal(saver.body.judge, 'claude-opus-5-6');
  assert.equal(saver.body.active, false);
  assert.equal((await get(d, agent, '?billing=usage')).status, 400);
  assert.equal((await get(d, agent, '?billing=usage&client=nope')).status, 404);
  assert.equal((await get(d, agent, '?billing=api&scale=nope')).status, 404);
  assert.equal((await get(d, agent, '?billing=plan')).status, 400);
});

test('a usage cell takes only its client\'s provider; a bad name, role, client or active is refused', async () => {
  const d = await makeDesk();
  const admin = await d.personToken('admin');
  const put = (body) => d.call('PUT', '/api/settings/models', { token: admin, body });
  const one = (scale) => ({ active: 's', scales: { s: scale } });
  assert.equal((await put(one({ usage: { codex: { build: 'claude-opus-5-6' } } }))).status, 400);
  assert.equal((await put(one({ usage: { 'claude-code': { judger: 'claude-fable-5-2' } } }))).status, 400);
  assert.equal((await put(one({ usage: { cursor: {} } }))).status, 400);
  assert.equal((await put(one({ api: { judge: 'not-a-model' } }))).status, 400);
  assert.equal((await put({ active: 'Bad Name', scales: { 'Bad Name': {} } })).status, 400);
  assert.equal((await put({ active: 'other', scales: { s: {} } })).status, 400);
  assert.equal((await put({ active: 's', scales: {} })).status, 400);
  assert.equal((await put(one({ api: { judge: 'claude-fable-5-2' } }))).status, 200);
});

test('MODEL_IDS and MODEL_CLIENTS replace the lists; a provider is read from the id', async () => {
  assert.equal(providerOf('claude-opus-5-6'), 'anthropic');
  assert.equal(providerOf('gpt-6'), 'openai');
  assert.equal(providerOf('grok-5'), 'xai');
  assert.equal(providerOf('llama-9'), 'other');
  const d = await makeDesk();
  Object.assign(d.env, { MODEL_IDS: 'gpt-6, grok-5, llama-9', MODEL_CLIENTS: 'codex:openai' });
  const admin = await d.personToken('admin');
  const put = (scale) => d.call('PUT', '/api/settings/models', { token: admin, body: { active: 's', scales: { s: scale } } });
  assert.equal((await put({ usage: { codex: { build: 'gpt-6' } }, api: { judge: 'llama-9' } })).status, 200);
  assert.equal((await put({ usage: { codex: { build: 'grok-5' } } })).status, 400);
  assert.equal((await put({ usage: { 'claude-code': {} } })).status, 400);
});

test('every change is kept in the history, which refuses edits', async () => {
  const d = await makeDesk();
  const admin = await d.personToken('admin');
  await d.call('PUT', '/api/settings/models', { token: admin, body: DOC });
  await d.call('PUT', '/api/settings/models', { token: admin, body: { ...DOC, active: 'saver' } });
  const { results } = await d.env.DB.prepare('SELECT value_json FROM settings_history ORDER BY rowid').all();
  assert.equal(results.length, 2);
  assert.equal(JSON.parse(results[1].value_json).active, 'saver');
  await assert.rejects(d.env.DB.prepare('DELETE FROM settings_history').run(), /append-only/);
});

test('the settings page: an admin saves, adds, activates and removes scales; a trainer only reads', async () => {
  const { send, signIn, csrfIn } = await import('./session-helpers.mjs');
  const d = await makeDesk();
  const jar = await signIn(d, 'admin');
  const agent = await d.agentToken();
  const page = await send(d, 'GET', '/settings', { jar });
  assert.equal(page.status, 200);
  assert.match(page.text, /<select name="usage.claude-code.judge"/);
  assert.match(page.text, /<select name="api.build"/);
  const csrf = csrfIn(page.text);
  const post = (form) => send(d, 'POST', '/settings', { jar, form: { csrf, ...form } });

  const saved = await post({ op: 'save', scale: 'standard', label: 'Standard', 'usage.claude-code.judge': 'claude-fable-5-2', 'usage.claude-code.build': 'claude-opus-5-6', 'api.build': '' });
  assert.equal(saved.status, 303);
  assert.equal((await get(d, agent, '?billing=usage&client=claude-code')).body.build, 'claude-opus-5-6');

  assert.equal((await post({ op: 'create', scale: 'standard', name: 'saver', label: 'Saver' })).status, 303);
  const copied = await get(d, agent, '?billing=usage&client=claude-code&scale=saver');
  assert.equal(copied.body.judge, 'claude-fable-5-2');
  assert.equal(copied.body.label, 'Saver');
  assert.equal((await post({ op: 'create', scale: 'standard', name: 'saver' })).status, 409);
  assert.equal((await post({ op: 'create', scale: 'standard', name: 'Not Valid' })).status, 400);

  assert.equal((await post({ op: 'activate', scale: 'saver', active: 'saver' })).status, 303);
  assert.equal((await get(d, agent, '?billing=api')).body.scale, 'saver');
  assert.equal((await post({ op: 'remove', scale: 'saver' })).status, 409);
  assert.equal((await post({ op: 'remove', scale: 'standard' })).status, 303);
  assert.deepEqual(Object.keys((await get(d, agent)).body.scales), ['saver']);

  const forged = await send(d, 'POST', '/settings', { jar, form: { csrf: 'nope', op: 'activate', active: 'saver' } });
  assert.equal(forged.status, 403);

  const trainer = await signIn(d, 'trainer');
  const view = await send(d, 'GET', '/settings', { jar: trainer });
  assert.equal(view.status, 200);
  assert.doesNotMatch(view.text, /<select/);
  assert.match(view.text, /claude-opus-5-6/);
  assert.equal((await send(d, 'POST', '/settings', { jar: trainer, form: { csrf: 'x' } })).status, 403);
});

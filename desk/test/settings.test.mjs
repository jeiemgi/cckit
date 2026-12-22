import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ROLES } from '../src/roles.js';

const SCALE = { plan: { judge: 'claude-fable-5-2', build: 'claude-opus-5-6', mechanical: 'claude-haiku-5-5' } };

test('the scale starts unset: every role null in both sections', async () => {
  const d = await makeDesk();
  const r = await d.call('GET', '/api/settings/models', { token: await d.agentToken() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.plan, { judge: null, build: null, mechanical: null });
  assert.deepEqual(r.body.api, { judge: null, build: null, mechanical: null });
  assert.equal(r.body.updated_by, null);
  assert.ok(r.body.model_ids.includes('claude-fable-5-2'));
});

test('only admin and superadmin set the scale; an agent token never does', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  assert.equal((await d.call('PUT', '/api/settings/models', { token: agent, body: SCALE })).status, 403);
  for (const role of ROLES) {
    const r = await d.call('PUT', '/api/settings/models', { token: await d.personToken(role), body: SCALE });
    const may = role === 'admin' || role === 'superadmin';
    assert.equal(r.status, may ? 200 : 403, role);
  }
  const read = await d.call('GET', '/api/settings/models', { token: agent });
  assert.deepEqual(read.body.plan, SCALE.plan);
  assert.deepEqual(read.body.api, { judge: null, build: null, mechanical: null });
  assert.ok(read.body.updated_by);
});

test('a model outside the list, an unknown role or section is refused', async () => {
  const d = await makeDesk();
  const admin = await d.personToken('admin');
  const put = (body) => d.call('PUT', '/api/settings/models', { token: admin, body });
  assert.equal((await put({ plan: { judge: 'gpt-x' } })).status, 400);
  assert.equal((await put({ plan: { judger: 'claude-fable-5-2' } })).status, 400);
  assert.equal((await put({ cloud: {} })).status, 400);
  assert.equal((await put({ plan: { judge: 'claude-fable-5-2' }, api: { build: null } })).status, 200);
});

test('MODEL_IDS replaces the list of models a person may pick', async () => {
  const d = await makeDesk();
  d.env.MODEL_IDS = 'model-a, model-b';
  const admin = await d.personToken('admin');
  assert.equal((await d.call('PUT', '/api/settings/models', { token: admin, body: { plan: { build: 'model-a' } } })).status, 200);
  assert.equal((await d.call('PUT', '/api/settings/models', { token: admin, body: { plan: { build: 'claude-opus-5-6' } } })).status, 400);
});

test('every change is kept in the history, which refuses edits', async () => {
  const d = await makeDesk();
  const admin = await d.personToken('admin');
  await d.call('PUT', '/api/settings/models', { token: admin, body: SCALE });
  await d.call('PUT', '/api/settings/models', { token: admin, body: { plan: { build: 'claude-sonnet-5-6' } } });
  const { results } = await d.env.DB.prepare('SELECT value_json FROM settings_history ORDER BY rowid').all();
  assert.equal(results.length, 2);
  await assert.rejects(d.env.DB.prepare('DELETE FROM settings_history').run(), /append-only/);
});

test('the settings page: an admin saves the scale; a trainer only reads it', async () => {
  const { send, signIn, csrfIn } = await import('./session-helpers.mjs');
  const d = await makeDesk();
  const jar = await signIn(d, 'admin');
  const page = await send(d, 'GET', '/settings', { jar });
  assert.equal(page.status, 200);
  assert.match(page.text, /<select name="plan.judge"/);
  const saved = await send(d, 'POST', '/settings', {
    jar,
    form: { csrf: csrfIn(page.text), 'plan.judge': 'claude-fable-5-2', 'plan.build': 'claude-opus-5-6', 'plan.mechanical': '', 'api.judge': '', 'api.build': '', 'api.mechanical': '' },
  });
  assert.equal(saved.status, 303);
  const read = await d.call('GET', '/api/settings/models', { token: await d.agentToken() });
  assert.equal(read.body.plan.build, 'claude-opus-5-6');
  assert.equal(read.body.plan.mechanical, null);

  const forged = await send(d, 'POST', '/settings', { jar, form: { csrf: 'nope', 'plan.judge': 'claude-haiku-5-5' } });
  assert.equal(forged.status, 403);

  const trainer = await signIn(d, 'trainer');
  const view = await send(d, 'GET', '/settings', { jar: trainer });
  assert.equal(view.status, 200);
  assert.doesNotMatch(view.text, /<select/);
  assert.match(view.text, /claude-opus-5-6/);
  assert.equal((await send(d, 'POST', '/settings', { jar: trainer, form: { csrf: 'x' } })).status, 403);
});

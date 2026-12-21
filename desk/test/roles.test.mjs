import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { KINDS, ROLES } from '../src/roles.js';

const CREATE = {
  superadmin: KINDS,
  admin: KINDS,
  trainer: [],
  builder: ['plan_draft'],
  support: [],
};
const ANSWER = {
  superadmin: KINDS,
  admin: ['plan_draft', 'judge_label', 'trace_note'],
  trainer: ['judge_label', 'trace_note'],
  builder: [],
  support: [],
};

test('role table: each role x each kind, create and answer', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  for (const role of ROLES) {
    const token = await d.personToken(role);
    for (const kind of KINDS) {
      const made = await d.call('POST', '/api/cards', { token, body: { kind, title: `${role} ${kind}` } });
      assert.equal(made.status, CREATE[role].includes(kind) ? 201 : 403, `${role} creates ${kind}`);

      const card = await d.call('POST', '/api/cards', { token: agent, body: { kind, title: `for ${role}` } });
      const answered = await d.call('POST', `/api/cards/${card.body.id}/answers`, { token, body: { note: 'n' } });
      assert.equal(answered.status, ANSWER[role].includes(kind) ? 201 : 403, `${role} answers ${kind}`);
    }
  }
});

test('support gets 403 on every /api route except health', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  const card = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'trace_note', title: 'T' } });
  const token = await d.personToken('support');
  assert.equal((await d.call('GET', '/api/health', { token })).status, 200);
  for (const [method, path] of [
    ['GET', '/api/cards'],
    ['GET', `/api/cards/${card.body.id}`],
    ['POST', '/api/cards'],
    ['POST', `/api/cards/${card.body.id}/answers`],
    ['POST', `/api/cards/${card.body.id}/close`],
    ['POST', '/api/laps'],
  ]) {
    assert.equal((await d.call(method, path, { token, body: method === 'GET' ? undefined : {} })).status, 403, `${method} ${path}`);
  }
});

test('builder and trainer read all cards', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken();
  await d.call('POST', '/api/cards', { token: agent, body: { kind: 'kit_change', title: 'T' } });
  for (const role of ['builder', 'trainer', 'admin', 'superadmin']) {
    const list = await d.call('GET', '/api/cards', { token: await d.personToken(role) });
    assert.equal(list.body.cards.length, 1, role);
  }
});

test('a token with an unknown role claim gets 403', async () => {
  const d = await makeDesk();
  const token = await d.personToken('wizard');
  assert.equal((await d.call('GET', '/api/cards', { token })).status, 403);
});

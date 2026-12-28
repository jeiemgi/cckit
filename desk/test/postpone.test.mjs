// Putting a card off until a day (the maintainer, 2026-12-28): it leaves Pendientes, comes back by
// itself that day in the desk's time zone, and is never an answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, signIn } from './session-helpers.mjs';
import { parseUntil, today } from '../src/postpone.js';

const cookie = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

async function desk(timezone) {
  const d = await makeDesk();
  if (timezone) d.env.DESK_TIMEZONE = timezone;
  const token = await d.agentToken();
  const create = async (kind = 'plan_draft') => (await d.call('POST', '/api/cards', { token, body: { kind, title: 'A plan', options: ['yes', 'no'] } })).body;
  const as = async (role) => {
    const jar = await signIn(d, role);
    const call = async (method, path, body) => {
      const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, {
        method,
        headers: { cookie: cookie(jar), ...(body ? { 'content-type': 'application/json', origin: ORIGIN } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }), d.env, d.ctx);
      return { status: res.status, body: await res.json() };
    };
    return { call, later: (id, until) => call('POST', `/app/api/cards/${id}/postpone`, { until }), inbox: async () => (await call('GET', '/app/api/inbox')).body.cards };
  };
  return { d, token, create, as };
}

const at = (iso) => Date.parse(iso);

test('a postponed card carries its day in the inbox, and comes back by itself on that day', async () => {
  const { d, create, as } = await desk('America/Mexico_City');
  d.clock.t = at('2026-12-28T10:00:00Z'); // 04:00 on the 28th in Mexico City
  const card = await create();
  const me = await as('superadmin');
  const put = await me.later(card.id, '2026-12-29');
  assert.equal(put.status, 200);
  assert.deepEqual({ until: put.body.postponed.until }, { until: '2026-12-29' });
  assert.equal((await me.inbox()).find((c) => c.id === card.id).postponed.until, '2026-12-29');
  // 05:59 UTC on the 29th is still the 28th in Mexico City.
  // (Signed in again each time: a session does not last a day.)
  d.clock.t = at('2026-12-29T05:59:00Z');
  assert.ok((await (await as('superadmin')).inbox()).find((c) => c.id === card.id).postponed);
  d.clock.t = at('2026-12-29T06:00:00Z');
  assert.equal((await (await as('superadmin')).inbox()).find((c) => c.id === card.id).postponed, null);
});

test('bringing a card back early clears it; a past or far day is refused', async () => {
  const { d, create, as } = await desk();
  d.clock.t = at('2026-12-28T10:00:00Z');
  const card = await create();
  const me = await as('superadmin');
  await me.later(card.id, '2027-01-04');
  const back = await me.later(card.id, null);
  assert.equal(back.status, 200);
  assert.equal(back.body.postponed, null);
  assert.equal((await me.later(card.id, '2026-12-28')).status, 400);
  assert.equal((await me.later(card.id, '2028-06-01')).status, 400);
  assert.equal((await me.later(card.id, 'tomorrow')).status, 400);
});

test("one person's postponement does not hide the card from another", async () => {
  const { d, create, as } = await desk();
  d.clock.t = at('2026-12-28T10:00:00Z');
  const card = await create('judge_label');
  const one = await as('superadmin');
  const two = await as('trainer');
  await one.later(card.id, '2027-01-04');
  assert.equal((await two.inbox()).find((c) => c.id === card.id).postponed, null);
});

test('the agent sees who put the card off and no answer; it cannot put it off', async () => {
  const { d, token, create, as } = await desk();
  d.clock.t = at('2026-12-28T10:00:00Z');
  const card = await create();
  const me = await as('superadmin');
  await me.later(card.id, '2027-01-04');
  const read = await d.call('GET', `/api/cards/${card.id}`, { token });
  assert.equal(read.body.status, 'open');
  assert.deepEqual(read.body.answers, []);
  assert.equal(read.body.postponed.length, 1);
  assert.equal(read.body.postponed[0].until, '2027-01-04');
  const agent = await d.call('POST', `/app/api/cards/${card.id}/postpone`, { token, body: { until: '2027-01-04' } });
  assert.notEqual(agent.status, 200);
});

test('rows are append-only', async () => {
  const { d } = await desk();
  await d.env.DB.prepare("INSERT INTO card_postponements (card_id, person_id, until, created_at) VALUES ('c', 'p', '2027-01-01', 'x')").run();
  await assert.rejects(d.env.DB.prepare("UPDATE card_postponements SET until = NULL").run(), /append-only/);
  await assert.rejects(d.env.DB.prepare('DELETE FROM card_postponements').run(), /append-only/);
});

test('today follows the desk time zone, and an unknown zone falls back to UTC', () => {
  const now = new Date('2026-12-29T03:00:00Z');
  assert.equal(today({ DESK_TIMEZONE: 'America/Mexico_City' }, now), '2026-12-28');
  assert.equal(today({ DESK_TIMEZONE: 'Nowhere/Else' }, now), '2026-12-29');
  assert.equal(parseUntil(null, {}, now), null);
});

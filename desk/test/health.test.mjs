// GET /api/health and the script's use of it: what an agent asks before it spends calls on the desk.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { COMPATIBILITY_DATE } from '../src/health.js';
import { makeDesk } from './helpers.mjs';

async function health(d) {
  const { res, status, bytes } = await d.get('/api/health');
  return { status, res, body: JSON.parse(Buffer.from(bytes).toString()) };
}

test('a healthy desk answers 200 without a token, cacheable for 15 s', async () => {
  const d = await makeDesk();
  const { status, res, body } = await health(d);
  assert.equal(status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=15');
  assert.deepEqual(body, {
    ok: true, db: 'ok', images: 'ok', notices: { failed: 0, stuck: 0 },
    version: COMPATIBILITY_DATE, checked_at: new Date(d.clock.t).toISOString(),
  });
  d.env.DESK_VERSION = 'abc1234';
  assert.equal((await health(d)).body.version, 'abc1234');
});

test('the fallback version is the compatibility date of wrangler.jsonc', () => {
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.ok(config.includes(`"compatibility_date": "${COMPATIBILITY_DATE}"`));
});

test('notices that gave up or are overdue are counted, and nothing about the card is shown', async () => {
  const d = await makeDesk({ callbackFetch: async () => new Response('no', { status: 500 }) });
  const agent = await d.agentToken();
  const { body: card } = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'judge_label', title: 'Private title', callback_url: 'https://agent.example.com/hook' },
  });
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('trainer'), body: { note: 'private note' } });
  await d.settle();
  assert.deepEqual((await health(d)).body.notices, { failed: 0, stuck: 0 });
  d.clock.t += 20 * 60 * 1000;
  const stuck = await health(d);
  assert.deepEqual(stuck.body.notices, { failed: 0, stuck: 1 });
  assert.equal(stuck.status, 200, 'undelivered notices do not make the desk unhealthy');
  await d.db.prepare('UPDATE notices SET attempts = 10, next_attempt_at = NULL').run();
  const failed = await health(d);
  assert.deepEqual(failed.body.notices, { failed: 1, stuck: 0 });
  const text = JSON.stringify(failed.body);
  for (const secret of ['Private title', 'private note', card.id, 'example.com']) assert.equal(text.indexOf(secret), -1, secret);
});

test('no bucket is reported and leaves the desk healthy; a failing bucket too', async () => {
  const d = await makeDesk();
  d.env.IMAGES = undefined;
  assert.equal((await health(d)).body.images, 'missing');
  d.env.IMAGES = {
    head: async () => {
      throw new Error('r2 down');
    },
  };
  const res = await health(d);
  assert.equal(res.body.images, 'error');
  assert.equal(res.status, 200);
});

test('a database that fails or hangs answers 503 within a second', async () => {
  for (const first of [
    async () => {
      throw new Error('d1 down');
    },
    () => new Promise(() => {}),
  ]) {
    const d = await makeDesk();
    d.env.DB = { prepare: () => ({ first, bind: () => ({ first }) }) };
    const started = Date.now();
    const { status, body } = await health(d);
    assert.ok(Date.now() - started < 1000);
    assert.equal(status, 503);
    assert.equal(body.ok, false);
    assert.equal(body.db, 'error');
    assert.equal(body.notices, null);
  }
});

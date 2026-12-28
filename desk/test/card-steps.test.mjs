// What a card must bring so each step of the app shows its own part: a short summary, and the prototype
// inside one question.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardItems, cardShape } from '../src/cards.js';
import { makeDesk } from './helpers.mjs';
import { signIn } from './session-helpers.mjs';

const row = (id, extra = {}) => ({ id, label: `Question ${id}`, options: ['Yes', 'No'], body_md: 'Its text.', ...extra });

async function desk() {
  const d = await makeDesk();
  Object.assign(d.env, { PROTO_HOST: 'proto.example.com', DESK_ORIGIN: 'https://desk.example.com' });
  const token = await d.agentToken('bot');
  const create = (items) => d.call('POST', '/api/cards', { token, body: { kind: 'plan_draft', title: 'T', items } });
  const upload = async (id) => {
    const res = await d.handler.fetch(
      new Request(`https://desk.example.com/api/cards/${id}/prototype/index.html`, { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body: '<h1>x</h1>' }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  return { d, token, create, upload };
}

test('the summary of a card with several questions is at most 1,500 characters, with or without item texts', () => {
  const long = 'x'.repeat(1501);
  assert.throws(() => cardShape(long, [row('a'), row('b')]), /summary/);
  assert.throws(() => cardShape(long, [row('a', { body_md: '' }), row('b', { body_md: '' })]), /summary/);
  cardShape('x'.repeat(1500), [row('a'), row('b')]);
  cardShape(long, [row('a')]);
  cardShape(long, []);
});

test('one item at most holds the prototype', () => {
  assert.equal(cardItems([row('a'), row('b', { prototype: true })])[1].prototype, true);
  assert.equal(cardItems([row('a', { prototype: false })])[0].prototype, undefined);
  assert.throws(() => cardItems([row('a', { prototype: true }), row('b', { prototype: true })]), /one item only/);
  assert.throws(() => cardItems([row('a', { prototype: 'yes' })]), /true or false/);
});

test('a prototype on a card with several questions needs its question, and the app is told which', async () => {
  const { d, token, create, upload } = await desk();
  const card = (await create([row('a'), row('b')])).body;
  const refused = await upload(card.id);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /prototype: true.*a, b/);
  const edited = await d.call('PATCH', `/api/cards/${card.id}`, { token, body: { items: [row('a'), row('b', { prototype: true })], note: 'Names the question' } });
  assert.equal(edited.status, 200);
  assert.equal((await upload(card.id)).status, 201);
  const jar = await signIn(d, 'superadmin');
  const res = await d.handler.fetch(new Request(`https://desk.example.com/app/api/cards/${card.id}`, { headers: { cookie: `desk_session=${jar.desk_session}` } }), d.env, d.ctx);
  const shown = await res.json();
  assert.equal(shown.prototype_item, 'b');
});

test('a card with one question takes a prototype with no mark', async () => {
  const { create, upload } = await desk();
  assert.equal((await upload((await create([row('a')])).body.id)).status, 201);
});

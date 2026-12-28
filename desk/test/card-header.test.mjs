// The header of a card: one sentence of who asks and from where, facts, details, time zone and language.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exactTime, originOf } from '../src/card-header.js';
import es from '../src/copy.es.js';
import en from '../src/copy.js';
import { makeDesk } from './helpers.mjs';
import { csrfIn, send, signIn } from './session-helpers.mjs';

const TITLE = 'Finish the design system migration';
const PLACE = 'T3 Code, thread in app (develop): finish the design system migration';

async function desk(vars = {}) {
  const d = await makeDesk();
  Object.assign(d.env, vars);
  const token = await d.agentToken('t3');
  const jar = await signIn(d, 'admin');
  const create = async (extra = {}) =>
    (await d.call('POST', '/api/cards', { token, body: { kind: 'plan_draft', title: 'A plan', ...extra } })).body;
  const page = async (card) => (await send(d, 'GET', `/cards/${card.id}`, { jar })).text;
  return { d, jar, create, page };
}

const headerOf = (html) => /<div id="card-meta"[\s\S]*?<\/details><\/div>/.exec(html)[0];
// The words of the sentence: the pieces outside its tags (values are escaped, so every "<" opens a tag).
const sentence = (html) => /<p class="asked">(.*?)<\/p>/.exec(html)[1].split(/[<>]/).filter((_, i) => i % 2 === 0).join('');
const visible = (html) => headerOf(html).split('<details>')[0];
const count = (text, part) => text.split(part).length - 1;

test('de-dup cuts whole words only and never drops the first part of the author', () => {
  assert.deepEqual(originOf({ author: 'a', token: 't', place: 'a chat at alpha' }), { who: 'a', title: '', place: 'chat at alpha' });
  assert.deepEqual(originOf({ author: 'Fix login', token: 't', title: 'Fix login' }), { who: 'Fix login', title: 'Fix login', place: '' });
  assert.equal(originOf({ author: 'Bot (v2)+', token: 't', place: 'Bot (v2)+ thread' }).place, 'thread');
});

test('an unknown or unset time zone reads as UTC', () => {
  for (const zone of [undefined, '', 'Mars/Olympus']) assert.match(exactTime('2026-12-01T12:00:00.000Z', zone, 'en'), /12:00 UTC$/);
});

const keys = (value, at = '') =>
  Object.entries(value).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${at}${k}.`) : [`${at}${k}`]));
const slots = (value) => (value.match(/\{\w+\}/g) ?? []).sort().join();

test('es and en have the same keys and the same placeholders', () => {
  assert.deepEqual(keys(es).sort(), keys(en).sort());
  for (const key of keys(en)) {
    const at = (copy) => key.split('.').reduce((o, k) => o[k], copy);
    assert.equal(slots(at(es)), slots(at(en)), key);
  }
});

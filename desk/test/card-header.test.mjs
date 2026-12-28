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

test('a title said by the author and the place is shown once, in one sentence', async () => {
  const { create, page } = await desk();
  const card = await create({
    author: 'Claude Code · Design system migration', model: 'claude-opus-5-5', requested_from: PLACE,
    conversation_id: 'c1', conversation_title: TITLE,
  });
  const html = await page(card);
  assert.equal(sentence(html), `Claude Code asks from T3 Code, thread in app (develop): ${TITLE}`);
  assert.equal(count(visible(html).toLowerCase(), 'design system migration'), 1);
  assert.ok(visible(html).includes(`<a href="/?conversation=c1">${TITLE}</a>`));
  assert.equal(visible(html).includes('claude-opus'), false);
  assert.equal(visible(html).includes('>open<'), false);
  assert.ok(visible(html).includes('Approve or change a plan'));
  // Nothing is lost: the raw values are under Details.
  for (const raw of ['claude-opus-5-5', 'Claude Code · Design system migration', PLACE, '<dd>t3</dd>']) {
    assert.ok(headerOf(html).includes(raw), raw);
  }
});

test('missing fields still read as a sentence', async () => {
  const { create, page } = await desk();
  const cases = [
    [{}, 't3 asks'],
    [{ author: 'Claude Code' }, 'Claude Code asks'],
    [{ requested_from: 'team chat' }, 't3 asks, from team chat'],
    [{ requested_from: 'https://chat.example.com/t/1' }, 't3 asks, from chat.example.com'],
    [{ conversation_id: 'c1' }, 't3 asks, from this conversation'],
    [{ conversation_id: 'c1', conversation_title: 'Fix login' }, 't3 asks, from Fix login'],
    [{ author: 'Agent A', requested_from: 'Agent A' }, 'Agent A asks'],
    [{ author: 'Agent A', requested_from: 'fix login', conversation_title: 'Fix login' }, 'Agent A asks, from Fix login'],
  ];
  for (const [fields, expected] of cases) assert.equal(sentence(await page(await create(fields))), expected, JSON.stringify(fields));
});

test('an https requested_from is the link, and the conversation page stays under Details', async () => {
  const { create, page } = await desk();
  const card = await create({ requested_from: 'https://chat.example.com/t/1', conversation_id: 'c1', conversation_title: 'Fix login' });
  const html = await page(card);
  assert.ok(visible(html).includes('<a href="https://chat.example.com/t/1" rel="noopener noreferrer">Fix login</a>'));
  assert.ok(headerOf(html).includes('<a href="/?conversation=c1">all its cards</a>'));
});

test('de-dup cuts whole words only and never drops the first part of the author', () => {
  assert.deepEqual(originOf({ author: 'a', token: 't', place: 'a chat at alpha' }), { who: 'a', title: '', place: 'chat at alpha' });
  assert.deepEqual(originOf({ author: 'Fix login', token: 't', title: 'Fix login' }), { who: 'Fix login', title: 'Fix login', place: '' });
  assert.equal(originOf({ author: 'Bot (v2)+', token: 't', place: 'Bot (v2)+ thread' }).place, 'thread');
});

test('flags become chips, and a status shows only once the card is not open', async () => {
  const { d, jar, create, page } = await desk();
  // Outside the inbox, so the answer swaps in place instead of moving on to the next card.
  const card = await create({ title: 'Try it (ignore)', blocking: true, irreversible: true, options: ['yes'] });
  const open = await page(card);
  assert.ok(visible(open).includes('>Can&#39;t be undone<') && visible(open).includes('>An agent is waiting<'));
  assert.equal(visible(open).includes('s-open'), false);
  const answered = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf: csrfIn(open), version: '1', choice: 'yes' } });
  assert.ok(answered.text.includes('id="card-meta" hx-swap-oob="true"'));
  // The state line under the header says it was sent; an answered card carries no status chip.
  assert.ok(answered.text.includes('<div id="state" hx-swap-oob="true">') && answered.text.includes('Sent. Nothing to do.'));
  assert.equal(answered.text.includes('An agent is waiting'), false);
});

test('the time is relative, with the exact local time of DESK_TIMEZONE', async () => {
  const { d, create, page } = await desk({ DESK_TIMEZONE: 'America/Mexico_City' });
  const card = await create();
  d.clock.t += 5 * 60000;
  const html = visible(await page(card));
  assert.match(html, /<time datetime="2026-12-01T12:00:00\.000Z" title="Dec 1, 2026, 06:00 (CST|GMT-6)">5 min ago<\/time>/);
});

test('an unknown or unset time zone reads as UTC', () => {
  for (const zone of [undefined, '', 'Mars/Olympus']) assert.match(exactTime('2026-12-01T12:00:00.000Z', zone, 'en'), /12:00 UTC$/);
});

test('DESK_LANG=es renders Spanish and sets <html lang>', async () => {
  const { d, create, page } = await desk({ DESK_LANG: 'es' });
  const card = await create({ author: 'Claude Code', requested_from: 'T3 Code' });
  d.clock.t += 5 * 60000;
  const html = await page(card);
  assert.ok(html.includes('<html lang="es-MX">'));
  assert.equal(sentence(html), 'Claude Code pregunta desde T3 Code');
  for (const text of ['Aprobar o cambiar un plan', 'hace 5 min', '<summary>Detalles</summary>']) assert.ok(html.includes(text), text);
  const other = await desk({ DESK_LANG: 'fr' });
  assert.ok((await other.page(await other.create())).includes('<html lang="en">'));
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

test('author, title, requested_from and origin cannot inject HTML', async () => {
  for (const DESK_LANG of ['en', 'es']) {
    const { create, page } = await desk({ DESK_LANG });
    const evil = '"><script>alert(1)</script>{who}';
    for (const extra of [{ requested_from: `${evil} there` }, { requested_from: 'https://chat.example.com/"><img src=x>' }]) {
      const html = headerOf(await page(await create({ author: evil, conversation_id: evil, conversation_title: `${evil} title`, origin: evil, model: evil, ...extra })));
      assert.equal(html.includes('<script'), false);
      assert.equal(html.includes('<img'), false);
      assert.ok(html.includes('&lt;script&gt;'));
    }
  }
});

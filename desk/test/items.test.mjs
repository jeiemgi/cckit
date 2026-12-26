// A card that asks one choice per item: what an agent may send, the answer, everywhere the choices go, and
// the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import es from '../src/copy.es.js';
import { makeDesk } from './helpers.mjs';
import { csrfIn, send, signIn } from './session-helpers.mjs';

const ITEMS = [
  { id: 'issue-101', label: '#101 Fix the login redirect', options: ['claude', 'codex', 'grok'] },
  { id: 'issue-102', label: '#102 Add the export button', options: ['claude', 'codex', 'grok'] },
];
const TRACE = '0af7651916cd43dd8448eb211c80319c';
const LANGFUSE = { LANGFUSE_BASE_URL: 'https://langfuse.example.com', LANGFUSE_PUBLIC_KEY: 'pk-example', LANGFUSE_SECRET_KEY: 'sk-example' };

async function desk(card = {}, env = {}) {
  const d = await makeDesk();
  Object.assign(d.env, env);
  const agent = await d.agentToken('planner');
  const create = (extra = {}) =>
    d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'Who takes each issue?', items: ITEMS, ...extra } });
  const made = await create(card);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id;
  const patch = (body) => d.call('PATCH', `/api/cards/${id}`, { token: agent, body });
  const read = async () => (await d.call('GET', `/api/cards/${id}`, { token: agent })).body;
  const answer = async (body) => d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('admin'), body });
  return { d, agent, id, card: made.body, create, patch, read, answer };
}

const item = (over) => ({ id: 'a', label: 'A', options: ['x', 'y'], ...over });

test('a card is created with items, with or without card options', async () => {
  const { card, create, read } = await desk();
  assert.deepEqual([card.items, card.items_required, card.options], [ITEMS, false, []]);
  assert.deepEqual((await read()).items, ITEMS);
  const both = await create({ options: ['ship', 'wait'], items_required: true });
  assert.deepEqual([both.body.options, both.body.items_required], [['ship', 'wait'], true]);
  const most = Array.from({ length: 50 }, (_, i) => item({ id: `i${i}`, label: 'l'.repeat(200), options: Array.from({ length: 8 }, (_, n) => `${n}`.padEnd(60, 'o')) }));
  assert.equal((await create({ items: most })).status, 201);
  assert.equal((await create({ items: [item({ id: 'a'.repeat(64) })] })).status, 201);
});

test('invalid items are 400 with a message that names them', async () => {
  const { create } = await desk();
  const bad = [
    'nope',
    {},
    Array.from({ length: 51 }, (_, i) => item({ id: `i${i}` })),
    [null],
    ['a'],
    [item({ extra: 1 })],
    [item({ id: 'A' })],
    [item({ id: 'a b' })],
    [item({ id: 'a'.repeat(65) })],
    [item({ id: undefined })],
    [item(), item()],
    [item({ label: '' })],
    [item({ label: '  ' })],
    [item({ label: 'l'.repeat(201) })],
    [item({ label: 'two\nlines' })],
    [item({ label: 5 })],
    [item({ options: ['x'] })],
    [item({ options: Array.from({ length: 9 }, (_, n) => `${n}`) })],
    [item({ options: 'xy' })],
    [item({ options: ['x', ''] })],
    [item({ options: ['x', 'o'.repeat(61)] })],
    [item({ options: ['x', 'x'] })],
    [item({ options: ['x', 2] })],
  ];
  for (const items of bad) {
    const res = await create({ items });
    assert.equal(res.status, 400, JSON.stringify(items).slice(0, 80));
    assert.match(res.body.error, /items/);
  }
  assert.equal((await create({ items_required: 'yes' })).status, 400);
  assert.equal((await create({ items: [], items_required: true })).status, 400);
});

test('an edit replaces the items, keeps the old version and follows the edit rules', async () => {
  const { d, id, patch, read, answer } = await desk({ items_required: true });
  assert.equal((await patch({ items: [item({ id: 'A' })], note: 'x' })).status, 400);
  assert.equal((await patch({ items: ITEMS, note: 'same' })).status, 400);
  assert.equal((await d.call('PATCH', `/api/cards/${id}`, { token: await d.agentToken('other'), body: { items: [item()], note: 'x' } })).status, 403);

  const edited = await patch({ items: [item()], note: 'one row' });
  assert.deepEqual([edited.body.version, edited.body.items, edited.body.items_required], [2, [item()], true]);
  const old = await d.db.prepare('SELECT items_json, items_required FROM card_versions').first();
  assert.deepEqual([JSON.parse(old.items_json), old.items_required], [ITEMS, 1]);
  const jar = await signIn(d, 'admin');
  assert.match((await send(d, 'GET', `/cards/${id}?v=1`, { jar })).text, /#101 Fix the login redirect: claude · codex · grok/);

  // Dropping every item drops the requirement with them.
  assert.equal((await patch({ items: [], note: 'no rows' })).body.items_required, false);
  assert.equal((await patch({ items_required: true, note: 'x' })).status, 400);
  await patch({ items: [item()], items_required: true, note: 'back' });
  assert.equal((await answer({ choices: { a: 'x' }, version: 4 })).status, 201);
  const late = await patch({ items: ITEMS, note: 'late' });
  assert.deepEqual([late.status, late.body.error], [409, 'answered: post a new card']);
  assert.equal((await read()).version, 4);
});

test('rows may be left empty; unknown ids and options are refused', async () => {
  const { answer, read } = await desk();
  for (const choices of [{ nope: 'claude' }, { 'issue-101': 't9' }, { 'issue-101': '' }, ['claude'], 'claude', { constructor: 'x' }]) {
    assert.equal((await answer({ choices })).status, 400, JSON.stringify(choices));
  }
  assert.equal((await answer({ choices: {} })).status, 400);
  const res = await answer({ choices: { 'issue-102': 'codex' } });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.answer.choices, { 'issue-102': 'codex' });
  assert.equal(res.body.answer.choice, null);
  assert.equal('choices_json' in res.body.answer, false);
  assert.deepEqual((await read()).answers[0].choices, { 'issue-102': 'codex' });
});

test('items_required refuses an empty row without a note, and takes it with one', async () => {
  const { d, answer } = await desk({ items_required: true });
  const res = await answer({ choices: { 'issue-101': 'claude' } });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /issue-102/);
  assert.equal((await d.db.prepare('SELECT COUNT(*) AS n FROM answers').first()).n, 0);
  assert.equal((await answer({ choices: { 'issue-101': 'claude' }, note: 'later' })).status, 201);
  assert.equal((await answer({ choices: { 'issue-101': 'claude' }, item_notes: { 'issue-102': 'ask me tomorrow' } })).status, 201);
  assert.equal((await answer({ choices: { 'issue-101': 'claude', 'issue-102': 'grok' } })).status, 201);
});

test('a card without items has empty choices and refuses any', async () => {
  const { answer, read, card } = await desk({ items: undefined, options: ['yes'] });
  assert.deepEqual([card.items, card.items_required], [[], false]);
  assert.equal((await answer({ choices: { a: 'x' } })).status, 400);
  assert.equal((await answer({ choice: 'yes' })).status, 201);
  assert.deepEqual((await read()).answers[0].choices, {});
});

test('the choices reach the wait route, the webhook and the Langfuse score', async () => {
  const { d, agent, id, answer } = await desk({ callback_url: 'https://agent.example.com/hook', trace_id: TRACE }, LANGFUSE);
  await answer({ choices: { 'issue-102': 'codex', 'issue-101': 'claude' }, note: 'start today' });
  await d.settle();
  const waited = await d.call('GET', `/api/cards/${id}/wait`, { token: agent });
  assert.deepEqual(waited.body.answers[0].choices, { 'issue-101': 'claude', 'issue-102': 'codex' });
  const sent = (part) => JSON.parse(d.calls.find((c) => c.url.includes(part)).init.body);
  const hook = sent('agent.example.com');
  assert.deepEqual([hook.choices, hook.items], [{ 'issue-101': 'claude', 'issue-102': 'codex' }, ITEMS]);
  const score = sent('/api/public/scores');
  assert.deepEqual([score.value, score.comment], ['items', 'issue-101=claude; issue-102=codex\nstart today']);
});

test('the Langfuse comment keeps the card choice as the value and cuts a long list between entries', async () => {
  const items = Array.from({ length: 50 }, (_, i) => item({ id: `item-${i}`.padEnd(64, '-') }));
  const { d, answer } = await desk({ items, options: ['ship'], trace_id: TRACE }, LANGFUSE);
  await answer({ choice: 'ship', choices: Object.fromEntries(items.map((i) => [i.id, 'x'])), note: `${'n'.repeat(298)}😀${'n'.repeat(500)}` });
  await d.settle();
  const score = JSON.parse(d.calls.find((c) => c.url.includes('/scores')).init.body);
  assert.equal(score.value, 'ship');
  assert.ok(score.comment.length <= 1000);
  const [list, note] = score.comment.split('\n');
  const entries = list.split('; ');
  const more = /^\+(\d+) more$/.exec(entries.pop());
  assert.equal(entries.length + Number(more[1]), 50);
  assert.ok(entries.every((e) => /^item-\d+-*=x$/.test(e)));
  assert.ok(note.startsWith('nnn'));
  assert.equal(score.comment.isWellFormed(), true);
});

test('the page renders a radio group per row and stores what the form sends', async () => {
  const { d, id, read } = await desk({ title: 'Assign (ignore)' });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.equal(page.match(/role="radiogroup"/g).length, 2);
  assert.ok(page.includes('<input type="radio" name="item.issue-101" value="claude"><span>claude</span>'));
  const res = await send(d, 'POST', `/cards/${id}/answer`, { jar, hx: true, form: { csrf: csrfIn(page), version: '1', 'item.issue-102': 'grok' } });
  assert.equal(res.status, 200);
  assert.deepEqual((await read()).answers[0].choices, { 'issue-102': 'grok' });
  // The row that was sent says so; the status line names the row still open.
  assert.match(res.text, /hx-swap-oob="true" id="status-issue-102"><span class="badge badge-success badge-soft badge-sm">Sent<\/span>/);
  assert.match(res.text, /hx-swap-oob="true" id="status-issue-101"><\/span>/);
  assert.match(res.text, /Still open: #101 Fix the login redirect/);
  // The answered card shows every row, the one left empty too, and no "no option" chip.
  const answered = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.match(answered, /#101 Fix the login redirect<\/span><span class="meta">not chosen<\/span>/);
  assert.match(answered, /#102 Add the export button<\/span><span class="choice">grok<\/span>/);
  assert.equal(answered.includes('No option chosen'), false);
  const history = (await send(d, 'GET', '/?view=history', { jar })).text;
  assert.match(history, /#102 Add the export button<\/span><b>grok<\/b>/);
  assert.equal(history.includes('No answers yet'), false);
});

test('required rows never block the page: it sends what is chosen and names what is open; the API still refuses a gap', async () => {
  const { d, id } = await desk({ items_required: true }, { DESK_LANG: 'es' });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(page.includes('name="item.issue-101" value="claude">'));
  assert.equal(page.includes(' required>'), false);
  assert.ok(page.includes(es.itemsRequired));
  const res = await send(d, 'POST', `/cards/${id}/answer`, { jar, hx: true, form: { csrf: csrfIn(page), version: '1', 'item.issue-101': 'claude' } });
  assert.equal(res.status, 200);
  assert.ok(res.text.includes('Faltan: #102 Add the export button'));
  // Without the script the form is one send, so a gap is still named and nothing is saved.
  const plain = await send(d, 'POST', `/cards/${id}/answer`, { jar, form: { csrf: csrfIn(page), version: '1', 'item.issue-101': 'claude' } });
  assert.equal(plain.status, 400);
  assert.ok(plain.text.includes('Falta elegir en: #102 Add the export button.'));
  const noted = await send(d, 'POST', `/cards/${id}/answer`, { jar, hx: true, form: { csrf: csrfIn(page), version: '1', 'item.issue-101': 'claude', 'item_note.issue-102': 'después' } });
  assert.ok([200, 204].includes(noted.status), noted.text);
});

test('a label or an option holding HTML or markdown is shown as text', async () => {
  const label = '<img src=x onerror=alert(1)> **bold**';
  const { d, id, answer } = await desk({ items: [item({ label, options: ['"><script>', 'y'] })] });
  const jar = await signIn(d, 'admin');
  const check = async (path) => {
    const html = (await send(d, 'GET', path, { jar })).text;
    assert.equal(html.includes('<img src=x'), false, path);
    assert.equal(html.includes('"><script>'), false, path);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; **bold**'), path);
  };
  await check(`/cards/${id}`);
  await answer({ choices: { a: '"><script>' } });
  await check(`/cards/${id}`);
  await check('/?view=history');
});

test('a reader who cannot answer still sees the rows', async () => {
  const { d, id, agent } = await desk();
  await d.call('POST', `/api/cards/${id}/close`, { token: agent });
  const jar = await signIn(d, 'admin');
  assert.match((await send(d, 'GET', `/cards/${id}`, { jar })).text, /#101 Fix the login redirect: claude · codex · grok/);
});

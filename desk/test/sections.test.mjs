// A long card answered section by section: a row with its own text (body_md), a note per row, and what the
// person saves before sending, kept on the desk and never sent to the agent.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import es from '../src/copy.es.js';
import { makeDesk } from './helpers.mjs';
import { csrfIn, send, signIn } from './session-helpers.mjs';

const SECTIONS = [
  { id: 'prep', label: '1. Preparation marks itself', options: ['Build it', 'Later', 'No'], body_md: 'Today a started course says **0 of 20 done**.' },
  { id: 'store', label: '2. The store says it started', options: ['Build it', 'Later', 'No'], body_md: 'Show "Started on the 15th".' },
];
const TRACE = '0af7651916cd43dd8448eb211c80319c';
const LANGFUSE = { LANGFUSE_BASE_URL: 'https://langfuse.example.com', LANGFUSE_PUBLIC_KEY: 'pk-example', LANGFUSE_SECRET_KEY: 'sk-example' };

async function desk(card = {}, env = {}) {
  const d = await makeDesk();
  Object.assign(d.env, env);
  const agent = await d.agentToken('planner');
  const create = (extra = {}) =>
    d.call('POST', '/api/cards', { token: agent, body: { kind: 'plan_draft', title: 'Six fixes (ignore)', body_md: 'Intro', items: SECTIONS, ...extra } });
  const made = await create(card);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id;
  const read = async () => (await d.call('GET', `/api/cards/${id}`, { token: agent })).body;
  const answer = async (body) => d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('admin'), body });
  return { d, agent, id, card: made.body, create, read, answer };
}

test('a row may carry its own text; the API returns it and checks its size', async () => {
  const { card, create } = await desk();
  assert.deepEqual(card.items, SECTIONS);
  const plain = await create({ items: [{ id: 'a', label: 'A', options: ['x', 'y'], body_md: '' }] });
  assert.deepEqual(plain.body.items, [{ id: 'a', label: 'A', options: ['x', 'y'] }]);
  const row = (body_md, id = 'a') => ({ id, label: 'A', options: ['x', 'y'], body_md });
  for (const items of [[row(5)], [row('b'.repeat(8 * 1024 + 1))], Array.from({ length: 9 }, (_, i) => row('b'.repeat(8 * 1024), `r${i}`))]) {
    const res = await create({ items });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /body_md/);
  }
  assert.match((await create({ items: [{ ...row('x'), extra: 1 }] })).body.error, /optionally body_md/);
});

test('item notes are stored with the answer and reach the wait route, the webhook and Langfuse', async () => {
  const { d, agent, id, answer } = await desk({ callback_url: 'https://agent.example.com/hook', trace_id: TRACE }, LANGFUSE);
  const res = await answer({ choices: { prep: 'Build it' }, item_notes: { store: '  only after the release  ', prep: '   ' }, note: 'go' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await d.settle();
  const waited = await d.call('GET', `/api/cards/${id}/wait`, { token: agent });
  assert.deepEqual(waited.body.answers[0].item_notes, { store: 'only after the release' });
  const sent = (part) => JSON.parse(d.calls.find((c) => c.url.includes(part)).init.body);
  assert.deepEqual(sent('agent.example.com').item_notes, { store: 'only after the release' });
  assert.equal(sent('/api/public/scores').comment, 'prep=Build it\nstore: only after the release\ngo');
});

test('a note alone on a row is an answer; bad item notes are refused', async () => {
  const { answer, read } = await desk();
  for (const item_notes of ['x', { nope: 'x' }, { prep: 5 }, { prep: 'n'.repeat(4 * 1024 + 1) }]) {
    assert.equal((await answer({ item_notes })).status, 400, JSON.stringify(item_notes).slice(0, 40));
  }
  assert.equal((await read()).answers.length, 0);
  assert.equal((await answer({ item_notes: { prep: 'why not both?' } })).status, 201);
  const [only] = (await read()).answers;
  assert.deepEqual([only.choices, only.item_notes], [{}, { prep: 'why not both?' }]);
});

test('the page shows each row as a section with its text, a note and a save button', async () => {
  const { d, id } = await desk({}, { DESK_LANG: 'es' });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(page.includes('<ul class="items sections">'));
  assert.ok(page.includes('<h3 class="item-label" id="item-prep">1. Preparation marks itself</h3>'));
  assert.ok(page.includes('<strong>0 of 20 done</strong>'));
  assert.ok(page.includes('name="item_note.prep"'));
  assert.equal(page.match(/name="section" value="/g).length, 2);
  assert.ok(page.includes(`formaction="/cards/${id}/progress" formnovalidate name="section" value="store"`));
});

test('saving a section keeps choices and notes for this person only, and the answer clears them', async () => {
  const { d, id, read } = await desk({ items_required: true }, { DESK_LANG: 'es' });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  const csrf = csrfIn(page);
  // A required card still saves with rows left empty.
  const kept = await send(d, 'POST', `/cards/${id}/progress`, { jar, hx: true, form: { csrf, version: '1', section: 'prep', 'item.prep': 'Later', 'item_note.prep': 'after january', note: 'overall' } });
  assert.equal(kept.status, 200, kept.text);
  assert.ok(kept.text.startsWith(es.kept));
  assert.ok(kept.text.includes('1 de 2 decididas'));
  // Nothing reached the agent.
  assert.equal((await read()).answers.length, 0);
  assert.equal(d.calls.length, 0);

  const again = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(again.includes('name="item.prep" value="Later" checked required>'));
  assert.ok(again.includes('<details class="item-note-field" open><summary>Nota</summary><textarea class="textarea" name="item_note.prep"'));
  assert.ok(again.includes('>after january</textarea>'));
  assert.ok(again.includes('>overall</textarea>'));

  // Another person sees none of it.
  const other = await signIn(d, 'superadmin');
  assert.equal((await send(d, 'GET', `/cards/${id}`, { jar: other })).text.includes('after january'), false);

  // Without htmx the save goes back to the section.
  const plain = await send(d, 'POST', `/cards/${id}/progress`, { jar, form: { csrf, version: '1', section: 'store', 'item.prep': 'Later', 'item.store': 'No' } });
  assert.equal(plain.status, 303);
  assert.equal(plain.res.headers.get('location'), `/cards/${id}?kept=1#section-store`);

  const sent = await send(d, 'POST', `/cards/${id}/answer`, { jar, hx: true, form: { csrf, version: '1', 'item.prep': 'Later', 'item.store': 'No', 'item_note.store': 'not now' } });
  assert.ok([200, 204].includes(sent.status), sent.text);
  const [answer] = (await read()).answers;
  assert.deepEqual([answer.choices, answer.item_notes], [{ prep: 'Later', store: 'No' }, { store: 'not now' }]);
  const row = await d.env.DB.prepare('SELECT COUNT(*) AS n FROM answer_progress WHERE card_id = ?').bind(id).first();
  assert.equal(row.n, 0);
});

test('a save is checked like an answer: token, option, version', async () => {
  const { d, id } = await desk();
  const jar = await signIn(d, 'admin');
  const csrf = csrfIn((await send(d, 'GET', `/cards/${id}`, { jar })).text);
  assert.equal((await send(d, 'POST', `/cards/${id}/progress`, { jar, form: { csrf: 'nope', version: '1' } })).status, 403);
  assert.equal((await send(d, 'POST', `/cards/${id}/progress`, { jar, form: { csrf, version: '1', 'item.prep': 'Maybe' } })).status, 400);
  assert.equal((await send(d, 'POST', `/cards/${id}/progress`, { jar, form: { csrf, version: '7' } })).status, 409);
});

test('the answered card shows each row with its note', async () => {
  const { d, id, answer } = await desk();
  await answer({ choices: { prep: 'No' }, item_notes: { prep: 'too much **work**' } });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.match(page, /<span class="choice">No<\/span><div class="md item-note"><p>too much <strong>work<\/strong><\/p><\/div>/);
});

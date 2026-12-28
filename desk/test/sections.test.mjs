// A long card answered section by section: a row with its own text (body_md), a note per row, and what the
// person saves before sending, kept on the desk and never sent to the agent.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import es from '../src/copy.es.js';
import { makeDesk, png } from './helpers.mjs';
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

test('the page shows each row as a section with its text and a note, and nothing to press', async () => {
  const { d, id } = await desk({}, { DESK_LANG: 'es' });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(page.includes('<ul class="items sections">'));
  assert.ok(page.includes('<h3 class="item-label" id="item-prep"><span class="step" aria-hidden="true"><b>1</b>'));
  assert.ok(page.includes('</span><span>Preparation marks itself</span></h3>'), 'the step circle carries the number the label had');
  assert.ok(page.includes('<strong>0 of 20 done</strong>'));
  assert.ok(page.includes('name="item_note.prep"'));
  assert.ok(page.includes('<span class="section-status" id="status-prep"></span>'));
  assert.ok(page.includes(es.autoSendHint));
  assert.equal(page.includes('name="section" value="'), false);
  assert.equal(page.includes(`/cards/${id}/progress`), false);
});

test('a section sent alone shows it was sent and is corrected by sending it again', async () => {
  const { d, id, read } = await desk({ items_required: true }, { DESK_LANG: 'es' });
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  const csrf = csrfIn(page);
  // Progress saved before sections sent themselves still fills the form.
  const kept = await send(d, 'POST', `/cards/${id}/progress`, { jar, form: { csrf, version: '1', 'item.prep': 'Later', 'item_note.prep': 'after january', note: 'overall' } });
  assert.equal(kept.status, 303);
  const resumed = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(resumed.includes('name="item.prep" value="Later" checked>'));
  assert.ok(resumed.includes('>after january</textarea>') && resumed.includes('>overall</textarea>'));
  assert.equal((await read()).answers.length, 0);

  // One row chosen on a required card: it goes to the agent at once, and the other row is named as open.
  const first = await send(d, 'POST', `/cards/${id}/answer`, { jar, hx: true, form: { csrf, version: '1', 'item.prep': 'Later', 'item_note.prep': 'after january' } });
  assert.equal(first.status, 200, first.text);
  assert.match(first.text, new RegExp(`id="status-prep"><span class="tag s-answered">${es.sectionSent}</span>`));
  assert.match(first.text, /id="status-store"><\/span>/);
  assert.ok(first.text.includes('Faltan: 2. The store says it started'));
  assert.equal((await read()).answers.length, 1);

  // Correcting the row is another send; the agent reads the last answer.
  d.clock.t += 1000;
  const second = await send(d, 'POST', `/cards/${id}/answer`, { jar, hx: true, form: { csrf, version: '1', 'item.prep': 'Build it', 'item.store': 'No', 'item_note.store': 'not now' } });
  assert.equal(second.status, 200, second.text);
  assert.equal(second.text.includes('Faltan:'), false);
  const answers = (await read()).answers;
  assert.equal(answers.length, 2);
  assert.deepEqual([answers[1].choices, answers[1].item_notes], [{ prep: 'Build it', store: 'No' }, { store: 'not now' }]);
  const row = await d.env.DB.prepare('SELECT COUNT(*) AS n FROM answer_progress WHERE card_id = ?').bind(id).first();
  assert.equal(row.n, 0);

  // The form comes back filled from the last answer, every row marked sent.
  const again = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(again.includes('name="item.prep" value="Build it" checked>'));
  assert.ok(again.includes('>not now</textarea>'));
  assert.equal((again.match(new RegExp(`s-answered">${es.sectionSent}<`, 'g')) ?? []).length, 2);
  assert.ok(again.includes(es.correctedTimes.replace('{n}', '1')));

  // Another person starts from an empty form.
  const other = await signIn(d, 'superadmin');
  const theirs = (await send(d, 'GET', `/cards/${id}`, { jar: other })).text;
  assert.equal(theirs.includes('value="Build it" checked'), false);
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

test('a long card body with several rows is refused, on create and on edit', async () => {
  const { d, agent, id, create } = await desk();
  const rows = SECTIONS.map(({ body_md, ...row }) => row);
  const long = 'Context. '.repeat(200);
  const refused = await create({ body_md: long, items: rows });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /put each decision's text in its item's body_md/i);
  assert.equal((await create({ body_md: long, items: SECTIONS })).status, 400, 'the body is the summary, also when the rows have their own text');
  // Short context or one row passes.
  for (const extra of [{ body_md: 'Short context', items: rows }, { body_md: long, items: rows.slice(0, 1) }]) {
    assert.equal((await create(extra)).status, 201);
  }
  const edit = (body) => d.call('PATCH', `/api/cards/${id}`, { token: agent, body: { note: 'move texts', ...body } });
  assert.equal((await edit({ body_md: long, items: rows })).status, 400);
  assert.equal((await edit({ title: 'Renamed' })).status, 200, 'an edit that leaves body and rows alone is not checked');
});

test('an image may belong to one row: it shows in that section, and the agent can move it', async () => {
  const { d, agent, id } = await desk({}, { DESK_LANG: 'es' });
  const whole = await d.upload(id, png(4, 4), { token: agent });
  const inRow = await d.upload(id, png(5, 5), { token: agent, item: 'store' });
  assert.equal(inRow.status, 201, JSON.stringify(inRow.body));
  assert.deepEqual([whole.body.item_id, inRow.body.item_id], [null, 'store']);
  assert.equal((await d.upload(id, png(5, 5), { token: agent, item: 'nope' })).status, 400);

  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  const section = (rowId) => page.slice(page.indexOf(`<li id="section-${rowId}" data-section>`), page.indexOf('</li>', page.indexOf(`<li id="section-${rowId}" data-section>`)));
  assert.ok(section('store').includes(inRow.body.id), 'the row image sits in its section');
  assert.equal(section('prep').includes(inRow.body.id), false);
  assert.ok(section('store').indexOf(inRow.body.id) < section('store').indexOf('class="section-controls'), 'between the text and the options');
  assert.equal(page.slice(0, page.indexOf('<ul class="items sections">')).includes(inRow.body.id), false);
  assert.ok(page.slice(0, page.indexOf('<ul class="items sections">')).includes(whole.body.id), 'a card image stays above the rows');

  const move = (image, body, token = agent) => d.call('PATCH', `/api/cards/${id}/images/${image}`, { token, body });
  const moved = await move(whole.body.id, { item_id: 'prep' });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.item_id, 'prep');
  assert.equal((await d.call('GET', `/api/cards/${id}`, { token: agent })).body.images.find((i) => i.id === whole.body.id).item_id, 'prep');
  assert.equal((await move(whole.body.id, { item_id: null })).body.item_id, null);
  assert.equal((await move(whole.body.id, { item_id: 'nope' })).status, 400);
  assert.equal((await move(whole.body.id, {})).status, 400);
  assert.equal((await move('missing', { item_id: 'prep' })).status, 404);
  assert.equal((await move(whole.body.id, { item_id: 'prep' }, await d.agentToken('someone-else'))).status, 403);
});

test('a note beside each image: on the page, kept with a section, sent with the answer, read by the agent', async () => {
  const { d, agent, id, read, answer } = await desk({ items_required: true, callback_url: 'https://agent.example.com/hook', trace_id: TRACE }, { DESK_LANG: 'es', ...LANGFUSE });
  const whole = (await d.upload(id, png(4, 4), { token: agent })).body;
  const inRow = (await d.upload(id, png(5, 5), { token: agent, item: 'store' })).body;
  const jar = await signIn(d, 'admin');
  const page = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  // Every image has its own note field right under it, tied to the answer form even above it.
  for (const img of [whole, inRow]) {
    const at = page.indexOf(`data-image-id="${img.id}"`);
    const figure = page.slice(at, page.indexOf('</figure>', at));
    assert.ok(figure.includes(`<details class="image-note-field"><summary>${es.addImageNote}</summary><textarea class="textarea" form="answer-form" name="image_note.${img.id}"`), figure);
  }
  assert.ok(page.includes('<form class="answer-form" id="answer-form"'));
  const csrf = csrfIn(page);

  // Saved with a section, back on the page open and filled.
  const kept = await send(d, 'POST', `/cards/${id}/progress`, { jar, hx: true, form: { csrf, version: '1', section: 'store', [`image_note.${inRow.id}`]: 'the date is wrong' } });
  assert.equal(kept.status, 200, kept.text);
  const again = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(again.includes(`<details class="image-note-field" open><summary>${es.imageNote}</summary>`));
  assert.ok(again.includes('>the date is wrong</textarea>'));
  assert.equal((await read()).answers.length, 0);

  // A note on an image explains a row left empty, like any note.
  const sent = await send(d, 'POST', `/cards/${id}/answer`, { jar, hx: true, form: { csrf, version: '1', 'item.prep': 'Later', [`image_note.${inRow.id}`]: 'the date is wrong', [`image_note.${whole.id}`]: '  ' } });
  assert.ok([200, 204].includes(sent.status), sent.text);
  await d.settle();
  const [stored] = (await read()).answers;
  assert.deepEqual(stored.image_notes, { [inRow.id]: 'the date is wrong' });
  assert.deepEqual((await d.call('GET', `/api/cards/${id}/wait`, { token: agent })).body.answers[0].image_notes, { [inRow.id]: 'the date is wrong' });
  const hook = (part) => JSON.parse(d.calls.find((c) => c.url.includes(part)).init.body);
  assert.deepEqual(hook('agent.example.com').image_notes, { [inRow.id]: 'the date is wrong' });
  assert.ok(hook('/api/public/scores').comment.includes(`image ${inRow.id.slice(0, 8)}: the date is wrong`));
  // The answered card shows the note by the image's number.
  const answered = (await send(d, 'GET', `/cards/${id}`, { jar })).text;
  assert.ok(answered.includes(`${es.imageNoteFor.replace('{n}', '2')}</span><div class="md item-note"><p>the date is wrong</p>`), answered.slice(answered.indexOf('class="answer"'), answered.indexOf('class="answer"') + 800));

  // The JSON route checks image notes like item notes.
  for (const image_notes of ['x', { nope: 'x' }, { [whole.id]: 5 }, { [whole.id]: 'n'.repeat(4 * 1024 + 1) }]) {
    assert.equal((await answer({ image_notes, item_notes: { prep: 'x' } })).status, 400, JSON.stringify(image_notes).slice(0, 40));
  }
  assert.equal((await answer({ image_notes: { [whole.id]: 'blurry' } })).status, 201);
});

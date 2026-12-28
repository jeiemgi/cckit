// Editing a card: who may, what is kept, and that an answer is tied to the version its author read.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk, png } from './helpers.mjs';
import { csrfIn, seedCard, send, signIn } from './session-helpers.mjs';

async function editable(over = {}) {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d, over);
  const patch = (body, token = agent) => d.call('PATCH', `/api/cards/${card.id}`, { token, body });
  const read = async () => (await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body;
  const answer = async (body) => d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('trainer'), body });
  return { d, card, agent, patch, read, answer };
}

const answerCount = async (d) => (await d.db.prepare('SELECT COUNT(*) AS n FROM answers').first()).n;

test('the creating agent edits: version 2, the old version is kept, the card keeps its id', async () => {
  const { d, card, patch, read } = await editable();
  assert.equal(card.version, 1);
  const res = await patch({ title: 'Label that', options: ['yes', 'no'], links: ['https://example.com/x'], note: 'clearer options' });
  assert.equal(res.status, 200);
  assert.deepEqual(
    [res.body.id, res.body.version, res.body.title, res.body.body_md, res.body.options, res.body.links],
    [card.id, 2, 'Label that', 'Body', ['yes', 'no'], ['https://example.com/x']],
  );
  const after = await read();
  assert.deepEqual(after.versions, [{ version: 1, note: 'clearer options', edited_at: '2026-12-01T12:00:00.000Z' }]);
  const old = await d.db.prepare('SELECT * FROM card_versions').first();
  assert.deepEqual([old.title, old.options_json, old.links_json, old.edited_by], ['Label this', '["pass","fail"]', '[]', 'planner']);

  assert.equal((await patch({ body_md: '', note: 'no body' })).body.version, 3);
  assert.deepEqual((await read()).versions.map((v) => v.version), [1, 2]);
});

test('another agent and a person cannot edit, keep_as_example stays an admin change', async () => {
  const { d, patch, read } = await editable();
  const change = { title: 'Mine now', note: 'x' };
  assert.equal((await patch(change, await d.agentToken('other'))).status, 403);
  assert.equal((await patch(change, await d.personToken('superadmin'))).status, 403);
  assert.equal((await patch({ keep_as_example: true })).status, 403);
  assert.equal((await patch({ ...change, keep_as_example: true }, await d.personToken('admin'))).status, 400);
  assert.equal((await read()).version, 1);
});

test('an empty change, a missing or long note and a bad field are 400', async () => {
  const { patch, read } = await editable();
  for (const body of [
    {},
    { note: 'nothing' },
    { title: 'Label this', options: ['pass', 'fail'], note: 'same as before' },
    { title: 'New' },
    { title: 'New', note: '  ' },
    { title: 'New', note: 'n'.repeat(301) },
    { title: '', note: 'x' },
    { title: 't'.repeat(201), note: 'x' },
    { body_md: 'b'.repeat(64 * 1024 + 1), note: 'x' },
    { options: Array(11).fill('o'), note: 'x' },
    { links: ['http://example.com'], note: 'x' },
  ]) {
    assert.equal((await patch(body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await read()).version, 1);
});

test('a closed card and an answered card refuse edits', async () => {
  const closed = await editable();
  await closed.d.call('POST', `/api/cards/${closed.card.id}/close`, { token: closed.agent });
  assert.equal((await closed.patch({ title: 'New', note: 'x' })).status, 409);

  const done = await editable();
  assert.equal((await done.answer({ choice: 'pass' })).status, 201);
  const res = await done.patch({ title: 'New', note: 'x' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'answered: post a new card');
  assert.equal((await done.read()).title, 'Label this');
});

test('an answer records the version it read; a stale one is 409 and saves nothing', async () => {
  const { d, patch, answer } = await editable();
  await patch({ title: 'Label that', note: 'x' });
  for (const version of [1, undefined]) {
    const stale = await answer({ choice: 'pass', version });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.version, 2);
  }
  assert.equal((await answer({ choice: 'pass', version: 'two' })).status, 400);
  assert.equal(await answerCount(d), 0);
  const fresh = await answer({ choice: 'pass', version: 2 });
  assert.equal(fresh.status, 201);
  assert.equal(fresh.body.answer.card_version, 2);
});

test('an edit that lands between loading the card and storing the answer aborts the answer', async () => {
  const { d, patch, answer } = await editable();
  const batch = d.db.batch;
  d.db.batch = async (statements) => {
    d.db.batch = batch;
    assert.equal((await patch({ title: 'Changed underneath', note: 'x' })).status, 200);
    return batch(statements);
  };
  const res = await answer({ choice: 'pass', version: 1 });
  assert.equal(res.status, 409);
  assert.equal(res.body.version, 2);
  assert.equal(await answerCount(d), 0);
  assert.equal((await d.db.prepare('SELECT status FROM cards').first()).status, 'open');
});

for (const hx of [false, true]) {
  test(`a stale form (${hx ? 'htmx' : 'plain'}) saves nothing and shows the new card with the note kept`, async () => {
    const { d, card, patch } = await editable();
    const jar = await signIn(d, 'trainer');
    const before = await send(d, 'GET', `/cards/${card.id}`, { jar });
    assert.match(before.text, /name="version" value="1"/);
    assert.ok(!before.text.includes('Earlier versions'));
    await patch({ title: 'Label <that>', body_md: 'New body', note: 'new <body>' });

    const form = { csrf: csrfIn(before.text), version: '1', choice: 'pass', note: 'typed </textarea> note' };
    const res = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, form, hx });
    assert.equal(res.status, 409);
    assert.equal(res.res.headers.get('hx-retarget'), hx ? '.detail' : null);
    assert.equal(res.text.includes('<!doctype html>'), !hx);
    assert.match(res.text, /This card changed while you were reading it/);
    assert.match(res.text, /Label &lt;that&gt;/);
    assert.match(res.text, /New body/);
    assert.match(res.text, />typed &lt;\/textarea&gt; note<\/textarea>/);
    assert.match(res.text, /name="version" value="2"/);
    assert.equal(await answerCount(d), 0);

    const sent = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, form: { ...form, version: '2' }, hx });
    // Without htmx an inbox answer moves on (here none is left); with htmx the page stays on the card.
    assert.equal(sent.status, hx ? 200 : 303);
    assert.equal(sent.res.headers.get('location'), hx ? null : '/?done=1');
    assert.equal(await answerCount(d), 1);
  });
}

test('the card page shows the edit, and an earlier version is read-only', async () => {
  const { d, card, patch } = await editable();
  await patch({ title: 'Second title', options: ['yes', 'no'], note: 'new <options>' });
  const jar = await signIn(d, 'trainer');

  const now = await send(d, 'GET', `/cards/${card.id}`, { jar });
  assert.match(now.text, /Edited · v2 · new &lt;options&gt;/);
  // Both versions are lines of the timeline: the first links to its read-only page, the second is on screen.
  assert.match(now.text, /<summary>History: 0 answers · version 2<\/summary>/);
  assert.match(now.text, new RegExp(`href="/cards/${card.id}\\?v=1">v1 · Card created</a>`));
  assert.match(now.text, /v2 · new &lt;options&gt;<\/div>/);

  const old = await send(d, 'GET', `/cards/${card.id}?v=1`, { jar });
  assert.equal(old.status, 200);
  assert.match(old.text, /<h1>Label this<\/h1>/);
  assert.match(old.text, /<li>pass<\/li>/);
  assert.ok(!old.text.includes('class="answer-form"'));

  assert.match((await send(d, 'GET', `/cards/${card.id}?v=2`, { jar })).text, /class="answer-form"/);
  for (const v of ['3', '0', 'x']) assert.equal((await send(d, 'GET', `/cards/${card.id}?v=${v}`, { jar })).status, 404);
});

test('a stale answer with an attached image stores neither the answer nor the file', async () => {
  const { d, card, patch } = await editable();
  const jar = await signIn(d, 'trainer');
  const before = await send(d, 'GET', `/cards/${card.id}`, { jar });
  await patch({ title: 'Label that', note: 'x' });

  const form = new FormData();
  form.set('csrf', csrfIn(before.text));
  form.set('version', '1');
  form.set('note', 'with a picture');
  form.set('images', new Blob([png(2, 2)], { type: 'image/png' }), 'a.png');
  const res = await d.handler.fetch(
    new Request(`https://desk.example.com/cards/${card.id}/answer`, {
      method: 'POST',
      headers: { cookie: `desk_session=${jar.desk_session}`, origin: 'https://desk.example.com' },
      body: form,
    }),
    d.env,
    d.ctx,
  );
  assert.equal(res.status, 409);
  assert.match(await res.text(), /The images you attached were not kept/);
  assert.equal(await answerCount(d), 0);
  assert.equal(d.env.IMAGES.objects.size, 0);
});

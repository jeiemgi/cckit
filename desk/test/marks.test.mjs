import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_MARKS, MAX_MARK_NOTE, escXml, validateMarks } from '../src/marks.js';
import { jpeg, makeDesk, png } from './helpers.mjs';
import { csrfIn, seedCard, send, sendRaw, signIn } from './session-helpers.mjs';

const ids = new Set(['img-a', 'img-b']);
const point = (over = {}) => ({ image_id: 'img-a', kind: 'point', x: 0.5, y: 0.25, note: 'here', ...over });
const box = (over = {}) => ({ image_id: 'img-a', kind: 'box', x: 0.1, y: 0.2, w: 0.3, h: 0.4, note: 'this', ...over });
const refused = (raw) => assert.throws(() => validateMarks(raw, ids), (e) => e.status === 400);

test('validateMarks: no marks is an empty list; a list is checked mark by mark', () => {
  assert.deepEqual(validateMarks(undefined, ids), []);
  assert.deepEqual(validateMarks(null, ids), []);
  assert.deepEqual(validateMarks([], ids), []);
  refused({});
  refused('marks');
  refused([null]);
  refused([[]]);
  refused([point({ image_id: 'img-z' })]);
  refused([point({ image_id: undefined })]);
  refused([point({ kind: 'circle' })]);
  refused([point({ kind: undefined })]);
});

test('validateMarks: x and y are numbers from 0 to 1, both ends allowed', () => {
  assert.equal(validateMarks([point({ x: 0, y: 1 })], ids).length, 1);
  assert.equal(validateMarks([point({ x: 1, y: 0 })], ids).length, 1);
  for (const bad of [-0.001, 1.001, NaN, Infinity, '0.5', null, undefined]) {
    refused([point({ x: bad })]);
    refused([point({ y: bad })]);
  }
});

test('validateMarks: a box needs w and h above 0 and stays inside the image', () => {
  assert.deepEqual(validateMarks([box({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 })], ids)[0].w, 0.5, 'touching the edge is allowed');
  assert.equal(validateMarks([box({ x: 0, y: 0, w: 1, h: 1 })], ids).length, 1);
  refused([box({ w: 0 })]);
  refused([box({ h: 0 })]);
  refused([box({ w: -0.1 })]);
  refused([box({ w: undefined })]);
  refused([box({ h: '0.2' })]);
  refused([box({ x: 0.5, w: 0.5001 })]);
  refused([box({ y: 0.9, h: 0.2 })]);
  // Rounding of the browser's arithmetic is not an error, and the stored box never passes the edge.
  const edge = validateMarks([box({ x: 0.7, w: 0.30000000000000004 })], ids)[0];
  assert.ok(edge.x + edge.w <= 1);
});

test('validateMarks: a point stores no size; a note is text of at most 1000 characters', () => {
  assert.deepEqual(validateMarks([point({ w: 0.5, h: 0.5 })], ids)[0], {
    image_id: 'img-a', n: 1, kind: 'point', x: 0.5, y: 0.25, w: null, h: null, note: 'here',
  });
  assert.equal(validateMarks([point({ note: undefined })], ids)[0].note, '');
  assert.equal(validateMarks([point({ note: '  padded  ' })], ids)[0].note, 'padded');
  assert.equal(validateMarks([point({ note: 'x'.repeat(MAX_MARK_NOTE) })], ids).length, 1);
  refused([point({ note: 'x'.repeat(MAX_MARK_NOTE + 1) })]);
  refused([point({ note: 5 })]);
});

test('validateMarks: at most 50 marks, and n counts from 1 per image in the order sent', () => {
  assert.equal(validateMarks(Array.from({ length: MAX_MARKS }, () => point()), ids).length, MAX_MARKS);
  refused(Array.from({ length: MAX_MARKS + 1 }, () => point()));
  const out = validateMarks(
    [point(), box(), point({ image_id: 'img-b' }), point(), box({ image_id: 'img-b' })],
    ids,
  );
  assert.deepEqual(out.map((m) => `${m.image_id}:${m.n}`), ['img-a:1', 'img-a:2', 'img-b:1', 'img-a:3', 'img-b:2']);
});

test('escXml escapes markup, quotes, ]]> and characters XML forbids', () => {
  assert.equal(escXml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escXml(']]>'), ']]&gt;');
  assert.equal(escXml(`a&b "c" 'd'`), 'a&amp;b &quot;c&quot; &apos;d&apos;');
  assert.equal(escXml('a\u0000b\u0008c\u000bd'), 'a b c d');
  assert.equal(escXml('tab\tnewline\n'), 'tab\tnewline\n');
});

// A card with an image, ready to be answered.
async function cardWithImage(d, over = {}, kind = 'judge_label') {
  const { card, agent } = await seedCard(d, { kind, callback_url: 'https://agent.example.com/hook', ...over });
  const up = await d.upload(card.id, png(200, 100), { token: agent });
  return { card, agent, image: up.body };
}

test('an answer with marks over the API stores them with n per image and returns them', async () => {
  const d = await makeDesk();
  const { card, agent, image } = await cardWithImage(d);
  const second = (await d.upload(card.id, jpeg(50, 50), { token: agent, type: 'image/jpeg' })).body;
  const trainer = await d.personToken('trainer');
  const res = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: trainer,
    body: {
      choice: 'fail',
      marks: [
        { image_id: image.id, kind: 'point', x: 0.5, y: 0.5, note: 'wrong colour' },
        { image_id: second.id, kind: 'box', x: 0.1, y: 0.1, w: 0.2, h: 0.3, note: '' },
        { image_id: image.id, kind: 'box', x: 0.6, y: 0.2, w: 0.3, h: 0.5, note: 'misaligned' },
      ],
    },
  });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.answer.marks, [
    { image_id: image.id, n: 1, kind: 'point', x: 0.5, y: 0.5, w: null, h: null, note: 'wrong colour' },
    { image_id: image.id, n: 2, kind: 'box', x: 0.6, y: 0.2, w: 0.3, h: 0.5, note: 'misaligned' },
    { image_id: second.id, n: 1, kind: 'box', x: 0.1, y: 0.1, w: 0.2, h: 0.3, note: '' },
  ].sort((a, b) => (a.image_id === b.image_id ? a.n - b.n : a.image_id < b.image_id ? -1 : 1)));

  const read = await d.call('GET', `/api/cards/${card.id}`, { token: agent });
  assert.equal(read.body.answers[0].marks.length, 3);
  assert.equal('marks_json' in read.body.answers[0], false);
});

test('marks alone are an answer; a mark on another card image is refused and nothing is stored', async () => {
  const d = await makeDesk();
  const { card, image } = await cardWithImage(d);
  const other = await cardWithImage(d, { title: 'Other' });
  const trainer = await d.personToken('trainer');
  const mark = (imageId) => ({ image_id: imageId, kind: 'point', x: 0.1, y: 0.1, note: '' });
  const bad = await d.call('POST', `/api/cards/${card.id}/answers`, { token: trainer, body: { marks: [mark(other.image.id)] } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /image of this card/);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answer_marks').first()).n, 0);
  assert.equal((await d.call('POST', `/api/cards/${card.id}/answers`, { token: trainer, body: { marks: [mark(image.id)] } })).status, 201);
  assert.equal((await d.call('POST', `/api/cards/${card.id}/answers`, { token: trainer, body: { marks: [] } })).status, 400, 'empty answer');
});

test('one bad mark rejects the whole answer, and the answer is not half stored', async () => {
  const d = await makeDesk();
  const { card, image } = await cardWithImage(d);
  const trainer = await d.personToken('trainer');
  const res = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: trainer,
    body: { note: 'x', marks: [{ image_id: image.id, kind: 'point', x: 0.1, y: 0.1 }, { image_id: image.id, kind: 'box', x: 0.9, y: 0.9, w: 0.5, h: 0.5 }] },
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /marks\[1\]/);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
});

test('stored marks are append-only: update and delete are refused by the database', async () => {
  const d = await makeDesk();
  const { card, image } = await cardWithImage(d);
  await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('trainer'), body: { marks: [{ image_id: image.id, kind: 'point', x: 0.1, y: 0.1, note: 'a' }] },
  });
  assert.throws(() => d.db.sqlite.exec("UPDATE answer_marks SET note = 'changed'"), /append-only/);
  assert.throws(() => d.db.sqlite.exec('DELETE FROM answer_marks'), /append-only/);
  assert.equal((await d.db.prepare('SELECT note FROM answer_marks').first()).note, 'a');
});

test('the notice carries the marks and, per image, the path of the builders SVG', async () => {
  const d = await makeDesk();
  const { card, image } = await cardWithImage(d);
  const res = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('trainer'),
    body: { choice: 'fail', marks: [
      { image_id: image.id, kind: 'point', x: 0.2, y: 0.3, note: 'dent' },
      { image_id: image.id, kind: 'box', x: 0.5, y: 0.5, w: 0.25, h: 0.25, note: 'scratch' },
    ] },
  });
  await d.settle();
  const payload = JSON.parse(d.calls[0].init.body);
  assert.deepEqual(payload.marks, [
    { image_id: image.id, n: 1, kind: 'point', x: 0.2, y: 0.3, w: null, h: null, note: 'dent' },
    { image_id: image.id, n: 2, kind: 'box', x: 0.5, y: 0.5, w: 0.25, h: 0.25, note: 'scratch' },
  ]);
  assert.deepEqual(payload.images, [{ image_id: image.id, svg_path: `/api/answers/${res.body.answer.id}/marked/${image.id}.svg` }]);
});

test('a notice for an answer without marks carries empty lists', async () => {
  const d = await makeDesk();
  const { card } = await cardWithImage(d);
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('trainer'), body: { choice: 'pass' } });
  await d.settle();
  const payload = JSON.parse(d.calls[0].init.body);
  assert.deepEqual(payload.marks, []);
  assert.deepEqual(payload.images, []);
});

test('the SVG route draws the marks and escapes every note', async () => {
  const d = await makeDesk();
  const { card, agent, image } = await cardWithImage(d);
  const nasty = '<script>alert(1)</script> ]]> & "q"';
  const res = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('trainer'),
    body: { marks: [
      { image_id: image.id, kind: 'point', x: 0.25, y: 0.5, note: nasty },
      { image_id: image.id, kind: 'box', x: 0.5, y: 0.25, w: 0.25, h: 0.5, note: 'plain' },
    ] },
  });
  const svgPath = `/api/answers/${res.body.answer.id}/marked/${image.id}.svg`;
  const got = await d.get(svgPath, { token: agent });
  assert.equal(got.status, 200);
  const svg = new TextDecoder().decode(got.bytes);
  assert.equal(got.res.headers.get('content-type'), 'image/svg+xml');
  assert.equal(got.res.headers.get('content-security-policy'), "default-src 'none'; img-src data:; style-src 'unsafe-inline'");
  assert.equal(got.res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">'));
  assert.equal(svg.includes('<script'), false);
  assert.equal(svg.includes(']]>'), false);
  assert.ok(svg.includes('<desc>1 (point): &lt;script&gt;alert(1)&lt;/script&gt; ]]&gt; &amp; &quot;q&quot;\n2 (box): plain</desc>'));
  assert.ok(svg.includes('<circle cx="50" cy="50" r="10"'));
  assert.ok(svg.includes('<rect x="100" y="25" width="50" height="50"'));
  const href = /<image href="data:image\/png;base64,([A-Za-z0-9+/=]+)"/.exec(svg);
  assert.ok(href, 'the image is embedded');
  assert.deepEqual(new Uint8Array(Buffer.from(href[1], 'base64')), png(200, 100));
  assert.equal((await d.get(svgPath, { token: await d.personToken('builder') })).status, 200);
  assert.equal((await d.get(svgPath, { token: await d.personToken('support') })).status, 403);
  assert.equal((await d.get(svgPath)).status, 401);
  assert.equal((await d.get(`/api/answers/${res.body.answer.id}/marked/no-such.svg`, { token: agent })).status, 404);
  assert.equal((await d.get(`/api/answers/no-such/marked/${image.id}.svg`, { token: agent })).status, 404);
});

test('the SVG route answers 410 for an expired image whose marks remain', async () => {
  const d = await makeDesk();
  const { card, agent, image } = await cardWithImage(d);
  const res = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('trainer'), body: { marks: [{ image_id: image.id, kind: 'point', x: 0.5, y: 0.5 }] },
  });
  d.db.sqlite.exec('DELETE FROM images');
  const gone = await d.get(`/api/answers/${res.body.answer.id}/marked/${image.id}.svg`, { token: agent });
  assert.equal(gone.status, 410);
  assert.equal(JSON.parse(new TextDecoder().decode(gone.bytes)).error, 'the image has expired');
  // The marks are still in the answer.
  assert.equal((await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body.answers[0].marks.length, 1);
});

async function answerForm(d, jar, cardId, fields) {
  const page = await send(d, 'GET', `/cards/${cardId}`, { jar });
  return send(d, 'POST', `/cards/${cardId}/answer`, { jar, form: { csrf: csrfIn(page.text), ...fields } });
}

test('the form saves marks from the hidden field, and still saves without it', async () => {
  const d = await makeDesk();
  const { card, image } = await cardWithImage(d);
  const jar = await signIn(d, 'trainer');

  const without = await answerForm(d, jar, card.id, { choice: 'pass', note: 'no script here', marks: '' });
  assert.equal(without.status, 303);
  const bare = await answerForm(d, jar, card.id, { choice: 'pass' });
  assert.equal(bare.status, 303, 'no marks field at all');
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answer_marks').first()).n, 0);

  const marks = JSON.stringify([
    { image_id: image.id, kind: 'point', x: 0.4, y: 0.6, note: 'smudge' },
    { image_id: image.id, kind: 'box', x: 0.1, y: 0.1, w: 0.5, h: 0.2, note: '' },
  ]);
  const withMarks = await answerForm(d, jar, card.id, { choice: 'fail', marks });
  assert.equal(withMarks.status, 303);
  const rows = (await d.db.prepare('SELECT * FROM answer_marks ORDER BY n').all()).results;
  assert.deepEqual(rows.map((r) => [r.image_id, r.n, r.kind, r.x, r.y, r.w, r.h, r.note]), [
    [image.id, 1, 'point', 0.4, 0.6, null, null, 'smudge'],
    [image.id, 2, 'box', 0.1, 0.1, 0.5, 0.2, ''],
  ]);

  const broken = await answerForm(d, jar, card.id, { choice: 'fail', marks: '{not json' });
  assert.equal(broken.status, 400);
  const foreign = await answerForm(d, jar, card.id, { choice: 'fail', marks: JSON.stringify([{ image_id: 'nope', kind: 'point', x: 0, y: 0 }]) });
  assert.equal(foreign.status, 400);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 3, 'the refused ones stored nothing');
});

test('an htmx save returns the section with the marks as faded history', async () => {
  const d = await makeDesk();
  const { card, image } = await cardWithImage(d);
  const jar = await signIn(d, 'trainer');
  // Already answered, so it is out of the inbox and a save stays on the card.
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('admin'), body: { choice: 'pass' } });
  const page = await send(d, 'GET', `/cards/${card.id}`, { jar });
  const marks = JSON.stringify([{ image_id: image.id, kind: 'point', x: 0.5, y: 0.5, note: 'look <here>' }]);
  const saved = await send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx: true, form: { csrf: csrfIn(page.text), choice: 'fail', marks } });
  assert.equal(saved.status, 200);
  assert.ok(saved.text.includes('<svg class="overlay" viewBox="0 0 200 100"'));
  assert.ok(saved.text.includes('opacity="0.45"'));
  assert.ok(saved.text.includes('Image 1, mark 1 (point): look &lt;here&gt;'));
  assert.equal(saved.text.includes('look <here>'), false);
  assert.ok(saved.text.includes('data-annotate="marks-field"'), 'a fresh form with fresh tools follows');
});

test('the card page: annotate script, tool hooks, hidden field, faded history, CSP', async () => {
  const d = await makeDesk();
  const { card, image } = await cardWithImage(d);
  const trainerJar = await signIn(d, 'trainer');
  const before = await send(d, 'GET', `/cards/${card.id}`, { jar: trainerJar });
  assert.ok(before.text.includes('<script type="module" src="/static/annotate.js"></script>'));
  assert.ok(before.text.includes(`<figure class="shot" data-annotate="marks-field" data-image-id="${image.id}" data-image-no="1"`));
  assert.ok(before.text.includes('data-l-point="Point"'));
  assert.ok(before.text.includes('<input type="hidden" name="marks" id="marks-field" value="">'));
  assert.equal(before.text.includes('class="overlay"'), false, 'no history yet');
  const csp = before.res.headers.get('content-security-policy');
  assert.ok(csp.includes("script-src 'self';"));
  assert.ok(csp.includes("img-src 'self';"));
  assert.equal(csp.includes('unsafe-inline'), false);
  assert.equal(csp.includes('unsafe-eval'), false);
  assert.equal(before.text.includes(' onclick='), false);

  await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('admin'),
    body: { choice: 'fail', marks: [
      { image_id: image.id, kind: 'point', x: 0.5, y: 0.5, note: 'first' },
      { image_id: image.id, kind: 'box', x: 0.25, y: 0.25, w: 0.5, h: 0.5, note: 'second' },
    ] },
  });
  const after = await send(d, 'GET', `/cards/${card.id}`, { jar: trainerJar });
  assert.ok(after.text.includes('<svg class="overlay" viewBox="0 0 200 100"'));
  assert.ok(after.text.includes('<circle cx="100" cy="50" r="10"'));
  assert.ok(after.text.includes('<rect x="50" y="25" width="100" height="50"'));
  assert.equal((after.text.match(/opacity="0.45"/g) ?? []).length, 2);
  assert.ok(after.text.includes('Image 1, mark 2 (box): second'));
  assert.ok(after.text.includes('data-annotate="marks-field"'), 'the form still takes new marks');

  // A role that may not answer sees the image and the history, but no tools and no script hook.
  const builder = await send(d, 'GET', `/cards/${card.id}`, { jar: await signIn(d, 'builder') });
  assert.ok(builder.text.includes('class="overlay"'));
  assert.equal(builder.text.includes('data-annotate='), false);
  assert.equal(builder.text.includes('name="marks"'), false);
});

test('a card without images loads no annotate script', async () => {
  const d = await makeDesk();
  const { card } = await seedCard(d);
  const page = await send(d, 'GET', `/cards/${card.id}`, { jar: await signIn(d, 'trainer') });
  assert.equal(page.text.includes('annotate.js'), false);
  assert.equal(page.text.includes('<figure'), false);
});

test('a closed card shows its images and marks without a form', async () => {
  const d = await makeDesk();
  const { card, agent, image } = await cardWithImage(d);
  await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('trainer'), body: { marks: [{ image_id: image.id, kind: 'point', x: 0.5, y: 0.5, note: 'n' }] },
  });
  await d.call('POST', `/api/cards/${card.id}/close`, { token: agent });
  const page = await send(d, 'GET', `/cards/${card.id}`, { jar: await signIn(d, 'trainer') });
  assert.ok(page.text.includes('class="overlay"'));
  assert.equal(page.text.includes('data-annotate='), false);
  assert.equal(page.text.includes('<form method="post" action="/cards/'), false);
  assert.equal((await sendRaw(d, `/cards/${card.id}/images/${image.id}`, { jar: await signIn(d, 'trainer') })).status, 200);
});

test('the person who placed a mark can remove it after sending; others cannot, and the row is kept', async () => {
  const d = await makeDesk();
  const { card, agent, image } = await cardWithImage(d);
  const jar = await signIn(d, 'trainer');
  const marks = JSON.stringify([
    { image_id: image.id, kind: 'point', x: 0.4, y: 0.6, note: 'stray' },
    { image_id: image.id, kind: 'box', x: 0.1, y: 0.1, w: 0.5, h: 0.2, note: 'keep' },
  ]);
  assert.equal((await answerForm(d, jar, card.id, { choice: 'fail', marks })).status, 303);
  const answerId = (await d.db.prepare('SELECT id FROM answers').first()).id;

  const page = await send(d, 'GET', `/cards/${card.id}`, { jar });
  assert.ok(page.text.includes(`action="/cards/${card.id}/marks/withdraw"`), 'a remove button per own mark');
  assert.ok(page.text.includes('aria-label="Remove Image 1, mark 1 (point)"'));
  const other = await signIn(d, 'admin');
  const otherPage = await send(d, 'GET', `/cards/${card.id}`, { jar: other });
  assert.equal(otherPage.text.includes('/marks/withdraw'), false, 'no button on someone else\u2019s marks');
  const otherTry = await send(d, 'POST', `/cards/${card.id}/marks/withdraw`, {
    jar: other, form: { csrf: csrfIn(otherPage.text), answer_id: answerId, image_id: image.id, n: '1' },
  });
  assert.equal(otherTry.status, 403);

  const noToken = await send(d, 'POST', `/cards/${card.id}/marks/withdraw`, { jar, form: { csrf: 'x', answer_id: answerId, image_id: image.id, n: '1' } });
  assert.equal(noToken.status, 403);

  const done = await send(d, 'POST', `/cards/${card.id}/marks/withdraw`, {
    jar, hx: true, form: { csrf: csrfIn(page.text), answer_id: answerId, image_id: image.id, n: '1' },
  });
  assert.equal(done.status, 200);
  assert.equal(done.text.includes('stray'), false);
  assert.ok(done.text.includes('Image 1, mark 2 (box): keep'));
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answer_marks').first()).n, 2, 'append-only rows stay');

  const api = await d.call('GET', `/api/cards/${card.id}`, { token: agent });
  assert.deepEqual(api.body.answers[0].marks.map((m) => m.n), [2]);
  const svg = new TextDecoder().decode((await d.get(`/api/answers/${answerId}/marked/${image.id}.svg`, { token: agent })).bytes);
  assert.equal(svg.includes('stray'), false);
  assert.equal(svg.includes('<circle'), false);

  const again = await send(d, 'POST', `/cards/${card.id}/marks/withdraw`, {
    jar, form: { csrf: csrfIn(page.text), answer_id: answerId, image_id: image.id, n: '9' },
  });
  assert.equal(again.status, 404);

  await d.call('POST', `/api/cards/${card.id}/close`, { token: agent });
  const closed = await send(d, 'GET', `/cards/${card.id}`, { jar });
  assert.equal(closed.text.includes('/marks/withdraw'), false, 'a closed card is final');
  const late = await send(d, 'POST', `/cards/${card.id}/marks/withdraw`, {
    jar, form: { csrf: csrfIn(page.text), answer_id: answerId, image_id: image.id, n: '2' },
  });
  assert.equal(late.status, 409);
});

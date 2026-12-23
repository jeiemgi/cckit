import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXPIRY_DAYS, MAX_IMAGE_BYTES, MAX_IMAGES_PER_CARD, detectImage, expireImages, parseJpeg, parsePng, parseWebp } from '../src/images.js';
import { jpeg, makeDesk, png, webpExtended, webpLossless, webpLossy } from './helpers.mjs';
import { seedCard, send, sendRaw, signIn } from './session-helpers.mjs';

const DAY = 24 * 60 * 60 * 1000;

test('the parsers read width and height from PNG, JPEG and the three WebP headers', () => {
  assert.deepEqual(parsePng(png(640, 480)), { width: 640, height: 480 });
  assert.deepEqual(parseJpeg(jpeg(1024, 768)), { width: 1024, height: 768 });
  assert.deepEqual(parseWebp(webpLossy(321, 123)), { width: 321, height: 123 });
  assert.deepEqual(parseWebp(webpLossless(4000, 3000)), { width: 4000, height: 3000 });
  assert.deepEqual(parseWebp(webpExtended(16000, 9000)), { width: 16000, height: 9000 });
  assert.deepEqual(detectImage(png(2, 3)), { type: 'image/png', width: 2, height: 3 });
  assert.deepEqual(detectImage(jpeg(2, 3)), { type: 'image/jpeg', width: 2, height: 3 });
  assert.deepEqual(detectImage(webpLossless(2, 3)), { type: 'image/webp', width: 2, height: 3 });
});

test('the parsers refuse bytes that only look a little like an image', () => {
  assert.equal(detectImage(new Uint8Array(0)), null);
  assert.equal(detectImage(new TextEncoder().encode('GIF89a not an image at all, but long enough to pass the length')), null);
  assert.equal(detectImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>')), null);
  assert.equal(detectImage(png(0, 5)), null, 'zero width');
  assert.equal(detectImage(jpeg(5, 0)), null, 'zero height');
  const brokenPng = png(10, 10);
  brokenPng[12] = 0x58; // IHDR becomes XHDR
  assert.equal(parsePng(brokenPng), null);
  const noFrame = Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, ...new Array(30).fill(0)]);
  assert.equal(parseJpeg(noFrame), null, 'start of scan before any frame header');
  const badStart = webpLossy(5, 5);
  badStart[23] = 0;
  assert.equal(parseWebp(badStart), null);
  assert.equal(parseJpeg(Uint8Array.from([0xff, 0xd8, 0xff])), null, 'truncated');
});

test('an agent uploads PNG, JPEG and WebP and gets width, height and a path back', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  for (const [bytes, type, w, h] of [
    [png(800, 600), 'image/png', 800, 600],
    [jpeg(1280, 720), 'image/jpeg', 1280, 720],
    [webpLossy(50, 60), 'image/webp', 50, 60],
  ]) {
    const res = await d.upload(card.id, bytes, { token: agent, type });
    assert.equal(res.status, 201);
    assert.equal(res.body.content_type, type);
    assert.equal(res.body.width, w);
    assert.equal(res.body.height, h);
    assert.equal(res.body.bytes, bytes.length);
    assert.equal(res.body.card_id, card.id);
    assert.equal(res.body.path, `/api/cards/${card.id}/images/${res.body.id}`);
    assert.deepEqual(new Uint8Array(d.env.IMAGES.objects.get(`cards/${card.id}/${res.body.id}`).bytes), bytes);
    assert.equal(d.env.IMAGES.objects.get(`cards/${card.id}/${res.body.id}`).opts.httpMetadata.contentType, type);
  }
  const read = await d.call('GET', `/api/cards/${card.id}`, { token: agent });
  assert.equal(read.body.images.length, 3);
  assert.equal(read.body.keep_as_example, false);
});

test('wrong magic bytes, a header that disagrees with the bytes, and other types are 415', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const text = new TextEncoder().encode('this is plainly not an image, whatever the header claims');
  assert.equal((await d.upload(card.id, text, { token: agent, type: 'image/png' })).status, 415);
  assert.equal((await d.upload(card.id, jpeg(5, 5), { token: agent, type: 'image/png' })).status, 415, 'JPEG bytes under a PNG header');
  assert.equal((await d.upload(card.id, png(5, 5), { token: agent, type: 'image/gif' })).status, 415);
  assert.equal((await d.upload(card.id, png(5, 5), { token: agent, type: 'application/octet-stream' })).status, 415);
  assert.equal((await d.upload(card.id, png(5, 5), { token: agent, type: 'image/svg+xml' })).status, 415);
  assert.equal(d.env.IMAGES.objects.size, 0, 'nothing stored');
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM images').first()).n, 0);
  assert.equal((await d.upload(card.id, new Uint8Array(0), { token: agent })).status, 400);
});

test('5 MB is the limit: one byte more is 413, with or without a content-length', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
  big.set(png(10, 10));
  assert.equal((await d.upload(card.id, big, { token: agent })).status, 413);
  const exact = new Uint8Array(MAX_IMAGE_BYTES);
  exact.set(png(10, 10));
  assert.equal((await d.upload(card.id, exact, { token: agent })).status, 201);

  // A streamed body has no content-length; it is cut off once it passes the limit.
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(big.subarray(0, 3 * 1024 * 1024));
      c.enqueue(big.subarray(3 * 1024 * 1024));
      c.close();
    },
  });
  const res = await d.handler.fetch(
    new Request(`https://desk.example.com/api/cards/${card.id}/images`, {
      method: 'POST', headers: { 'content-type': 'image/png', authorization: `Bearer ${agent}` }, body: stream, duplex: 'half',
    }),
    d.env,
    d.ctx,
  );
  assert.equal(res.status, 413);
});

test('who may upload: an agent, and a person whose role creates that kind of card', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d, { kind: 'plan_draft' });
  const bytes = png(5, 5);
  assert.equal((await d.upload(card.id, bytes, { token: await d.personToken('trainer') })).status, 403);
  assert.equal((await d.upload(card.id, bytes, { token: await d.personToken('support') })).status, 403);
  assert.equal((await d.upload(card.id, bytes, { token: await d.personToken('builder') })).status, 201, 'builders create plan drafts');
  assert.equal((await d.upload(card.id, bytes, { token: await d.personToken('admin') })).status, 201);
  assert.equal((await d.upload(card.id, bytes)).status, 401);
  assert.equal((await d.upload(card.id, bytes, { token: agent })).status, 201);

  const judge = (await seedCard(d, { kind: 'judge_label' }, 'other')).card;
  assert.equal((await d.upload(judge.id, bytes, { token: await d.personToken('builder') })).status, 403, 'builders do not create judge labels');
  assert.equal((await d.upload('no-such-card', bytes, { token: agent })).status, 404);
  await d.call('POST', `/api/cards/${card.id}/close`, { token: agent });
  assert.equal((await d.upload(card.id, bytes, { token: agent })).status, 409, 'closed card');
});

test('a card holds a limited number of images', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  for (let i = 0; i < MAX_IMAGES_PER_CARD; i += 1) assert.equal((await d.upload(card.id, png(4, 4), { token: agent })).status, 201);
  assert.equal((await d.upload(card.id, png(4, 4), { token: agent })).status, 409);
});

test('uploads answer 503 when the IMAGES bucket is not bound', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  delete d.env.IMAGES;
  assert.equal((await d.upload(card.id, png(4, 4), { token: agent })).status, 503);
});

test('serving: bearer route and cookie route, by role, with the exact headers', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const bytes = jpeg(30, 20);
  const up = await d.upload(card.id, bytes, { token: agent, type: 'image/jpeg' });
  const apiPath = `/api/cards/${card.id}/images/${up.body.id}`;
  const pagePath = `/cards/${card.id}/images/${up.body.id}`;

  const viaAgent = await d.get(apiPath, { token: agent });
  assert.equal(viaAgent.status, 200);
  assert.deepEqual(viaAgent.bytes, bytes);
  assert.equal(viaAgent.res.headers.get('content-type'), 'image/jpeg');
  assert.equal(viaAgent.res.headers.get('cache-control'), 'private, no-store');
  assert.equal(viaAgent.res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(viaAgent.res.headers.get('content-disposition'), 'inline');

  for (const role of ['builder', 'trainer', 'admin', 'superadmin']) {
    assert.equal((await d.get(apiPath, { token: await d.personToken(role) })).status, 200, `${role} reads over the API`);
    const jar = await signIn(d, role);
    const page = await sendRaw(d, pagePath, { jar });
    assert.equal(page.status, 200, `${role} reads on the page`);
    assert.deepEqual(page.bytes, bytes);
    assert.equal(page.res.headers.get('cache-control'), 'private, no-store');
    assert.equal(page.res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.res.headers.get('content-disposition'), 'inline');
  }
  assert.equal((await d.get(apiPath, { token: await d.personToken('support') })).status, 403);
  assert.equal((await d.get(apiPath)).status, 401);
  assert.equal((await sendRaw(d, pagePath, { jar: await signIn(d, 'support') })).status, 403);
  const anonymous = await sendRaw(d, pagePath);
  assert.equal(anonymous.status, 302);
  assert.equal(anonymous.res.headers.get('location'), `/login?next=${encodeURIComponent(pagePath)}`);

  const other = (await seedCard(d, {}, 'other')).card;
  assert.equal((await d.get(`/api/cards/${other.id}/images/${up.body.id}`, { token: agent })).status, 404, "another card's id");
  assert.equal((await d.get(`/api/cards/${card.id}/images/no-such`, { token: agent })).status, 404);
});

test('the expiry job deletes only images older than 90 days on cards that are not kept', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const kept = (await seedCard(d, { title: 'Kept' }, 'other')).card;
  const admin = await d.personToken('admin');
  assert.equal((await d.call('PATCH', `/api/cards/${kept.id}`, { token: admin, body: { keep_as_example: true } })).body.keep_as_example, true);

  const old = await d.upload(card.id, png(9, 9), { token: agent });
  const oldKept = await d.upload(kept.id, png(9, 9), { token: await d.personToken('superadmin') });
  d.clock.t += (EXPIRY_DAYS - 1) * DAY;
  const recent = await d.upload(card.id, png(8, 8), { token: agent });
  d.clock.t += 2 * DAY; // the first two are now 91 days old, the third 2 days

  // Marks that name the old image, so the job can be shown to leave them.
  const a = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('admin'), body: { marks: [{ image_id: old.body.id, kind: 'point', x: 0.5, y: 0.5, note: 'here' }] },
  });
  assert.equal(a.status, 201);

  const deleted = await expireImages(d.env, { now: () => new Date(d.clock.t) });
  assert.equal(deleted, 1);
  const rows = (await d.db.prepare('SELECT id FROM images').all()).results.map((r) => r.id).sort();
  assert.deepEqual(rows, [oldKept.body.id, recent.body.id].sort());
  assert.equal(d.env.IMAGES.objects.has(`cards/${card.id}/${old.body.id}`), false);
  assert.equal(d.env.IMAGES.objects.has(`cards/${kept.id}/${oldKept.body.id}`), true);
  assert.equal(d.env.IMAGES.objects.has(`cards/${card.id}/${recent.body.id}`), true);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answer_marks').first()).n, 1, 'the marks stay');
  assert.equal((await d.get(`/api/cards/${card.id}/images/${old.body.id}`, { token: agent })).status, 404);

  // The job runs from the daily cron, after the backup.
  d.clock.t += 400 * DAY;
  await d.handler.scheduled({ cron: '0 6 * * *' }, d.env, d.ctx);
  await d.settle();
  assert.deepEqual((await d.db.prepare('SELECT id FROM images').all()).results.map((r) => r.id), [oldKept.body.id]);
});

test('the expiry job pages through more images than one batch', async () => {
  const d = await makeDesk();
  const { card } = await seedCard(d);
  const insert = d.db.sqlite.prepare(
    `INSERT INTO images (id, card_id, r2_key, content_type, bytes, width, height, created_at, created_by)
     VALUES (?, ?, ?, 'image/png', 1, 1, 1, '2026-01-01T00:00:00.000Z', 'agent')`,
  );
  for (let i = 0; i < 230; i += 1) {
    insert.run(`img-${i}`, card.id, `cards/${card.id}/img-${i}`);
    await d.env.IMAGES.put(`cards/${card.id}/img-${i}`, png(1, 1));
  }
  assert.equal(await expireImages(d.env, { now: () => new Date(d.clock.t) }), 230);
  assert.equal(d.env.IMAGES.objects.size, 0);
  assert.equal(await expireImages({ DB: d.db }, { now: () => new Date(d.clock.t) }), 0, 'no binding: skipped');
});

test('only an admin or superadmin person marks a card as a judge example', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const patch = (token, body) => d.call('PATCH', `/api/cards/${card.id}`, { token, body });
  assert.equal((await patch(agent, { keep_as_example: true })).status, 403);
  assert.equal((await patch(await d.personToken('trainer'), { keep_as_example: true })).status, 403);
  assert.equal((await patch(await d.personToken('builder'), { keep_as_example: true })).status, 403);
  assert.equal((await patch(await d.personToken('admin'), { keep_as_example: 'yes' })).status, 400);
  assert.equal((await patch(await d.personToken('admin'), {})).status, 400);
  assert.equal((await patch(await d.personToken('admin'), { keep_as_example: true })).body.keep_as_example, true);
  assert.equal((await patch(await d.personToken('superadmin'), { keep_as_example: false })).body.keep_as_example, false);
  assert.equal((await d.call('PATCH', '/api/cards/nope', { token: await d.personToken('admin'), body: { keep_as_example: true } })).status, 404);
});

test('the card page shows its images through the signed-in route only', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const up = await d.upload(card.id, png(40, 30), { token: agent });
  const page = await send(d, 'GET', `/cards/${card.id}`, { jar: await signIn(d, 'trainer') });
  assert.ok(page.text.includes(`src="/cards/${card.id}/images/${up.body.id}"`));
  assert.ok(page.text.includes('width="40" height="30"'));
});

test('the creating agent deletes or replaces an image while the card has no answer', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d, { kind: 'plan_draft', items: [{ id: 'a', label: 'A', options: ['yes', 'no'] }] });
  const raw = async (method, imageId, { token = agent, bytes, type = 'image/png' } = {}) => {
    const headers = { authorization: `Bearer ${token}` };
    if (bytes) headers['content-type'] = type;
    const res = await d.handler.fetch(
      new Request(`https://desk.example.com/api/cards/${card.id}/images/${imageId}`, { method, headers, body: bytes }),
      d.env,
      d.ctx,
    );
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  const first = (await d.upload(card.id, png(4, 4), { token: agent })).body;
  const second = (await d.upload(card.id, png(5, 5), { token: agent, item: 'a' })).body;
  const ids = async () => (await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body.images.map((i) => [i.id, i.item_id, i.width]);

  // Replace: a new id in the old place and row, the old bytes gone.
  assert.equal((await raw('PUT', second.id, { token: await d.agentToken('someone-else'), bytes: png(9, 9) })).status, 403);
  assert.equal((await raw('PUT', second.id, { bytes: png(9, 9), type: 'image/jpeg' })).status, 415);
  assert.equal((await raw('PUT', 'missing', { bytes: png(9, 9) })).status, 404);
  const replaced = await raw('PUT', second.id, { bytes: png(9, 9) });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  assert.notEqual(replaced.body.id, second.id);
  assert.deepEqual(await ids(), [[first.id, null, 4], [replaced.body.id, 'a', 9]]);
  assert.equal(d.env.IMAGES.objects.has(`cards/${card.id}/${second.id}`), false);
  assert.equal((await d.get(`/api/cards/${card.id}/images/${second.id}`, { token: agent })).status, 404);

  // Delete frees a place in the card's limit.
  assert.equal((await raw('DELETE', first.id, { token: await d.agentToken('someone-else') })).status, 403);
  assert.equal((await raw('DELETE', first.id)).status, 204);
  assert.deepEqual(await ids(), [[replaced.body.id, 'a', 9]]);
  assert.equal(d.env.IMAGES.objects.has(`cards/${card.id}/${first.id}`), false);
  assert.equal((await raw('DELETE', first.id)).status, 404);

  // Once answered, the images an answer may have marked stay as they are.
  const answered = await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('admin'), body: { choice: 'pass', choices: { a: 'yes' } } });
  assert.equal(answered.status, 201, JSON.stringify(answered.body));
  assert.equal((await raw('DELETE', replaced.body.id)).status, 409);
  assert.equal((await raw('PUT', replaced.body.id, { bytes: png(9, 9) })).status, 409);
});

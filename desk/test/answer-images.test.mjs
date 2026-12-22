import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { answerImageType } from '../src/answer-images.js';
import { EXPIRY_DAYS, MAX_IMAGE_BYTES, expireImages, titleSlug } from '../src/images.js';
import { verifySignature } from '../src/notice.js';
import { ATTACH_TEXT, NOTICE_SECRET, jpeg, makeDesk, png, webpLossy } from './helpers.mjs';
import { ORIGIN, csrfIn, seedCard, send, sendRaw, signIn } from './session-helpers.mjs';

const gif = (w = 4, h = 4) => Uint8Array.from([...Buffer.from('GIF89a'), w, 0, h, 0, 0, 0, 0, 0x3b]);

// Posts the answer form as multipart, the way the page does.
async function answer(d, card, jar, { files = [], fields = {} } = {}) {
  const page = await send(d, 'GET', `/cards/${card.id}`, { jar });
  const form = new FormData();
  form.set('csrf', csrfIn(page.text));
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  for (const [i, bytes] of files.entries()) form.append('images', new File([bytes], `shot-${i}.png`, { type: 'image/png' }));
  const res = await d.handler.fetch(
    new Request(`${ORIGIN}/cards/${card.id}/answer`, {
      method: 'POST',
      headers: { cookie: `desk_session=${jar.desk_session}`, origin: ORIGIN },
      body: form,
    }),
    d.env,
    d.ctx,
  );
  await d.settle();
  return { status: res.status, text: await res.text() };
}

const count = async (d, table) => (await d.db.prepare(`SELECT count(*) AS n FROM ${table}`).first()).n;

async function setup(over = {}) {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d, over);
  const jar = await signIn(d, 'trainer');
  return { d, card, agent, jar };
}

test('the type comes from the bytes: the four image types, nothing else', () => {
  assert.equal(answerImageType(png(1, 1)), 'image/png');
  assert.equal(answerImageType(jpeg(1, 1)), 'image/jpeg');
  assert.equal(answerImageType(webpLossy(1, 1)), 'image/webp');
  assert.equal(answerImageType(gif()), 'image/gif');
  assert.equal(answerImageType(gif(0, 1)), null);
  assert.equal(answerImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
});

test('file names come from the card title', () => {
  assert.equal(titleSlug('  Página de inicio: ¿cuál?  '), 'pagina-de-inicio-cual');
  assert.equal(titleSlug('"; rm\r\n'), 'rm');
  assert.equal(titleSlug('日本'), 'card');
});

test('an answer with images reaches the asking agent through GET, wait and the signed webhook', async () => {
  const { d, card, agent, jar } = await setup({ callback_url: 'https://agent.example.com/hook' });
  const res = await answer(d, card, jar, { files: [png(5, 5), gif()], fields: { note: 'see these' } });
  assert.equal(res.status, 303);

  const read = await d.call('GET', `/api/cards/${card.id}`, { token: agent });
  const [a] = read.body.answers;
  const base = `/api/cards/${card.id}/answers/${a.id}/images`;
  const expected = [
    { n: 1, url: `${base}/1`, content_type: 'image/png', bytes: png(5, 5).length },
    { n: 2, url: `${base}/2`, content_type: 'image/gif', bytes: gif().length },
  ];
  assert.deepEqual(a.images, expected);
  assert.deepEqual([...d.env.IMAGES.objects.keys()].sort(), [`answers/${a.id}/1.png`, `answers/${a.id}/2.gif`]);
  const waited = await d.call('GET', `/api/cards/${card.id}/wait?timeout=0`, { token: agent });
  assert.deepEqual(waited.body.answers[0].images, expected);

  const hook = d.calls.find((c) => c.url === 'https://agent.example.com/hook');
  const { headers, body } = hook.init;
  assert.ok(await verifySignature(NOTICE_SECRET, headers['x-desk-timestamp'], body, headers['x-desk-signature']));
  assert.deepEqual(JSON.parse(body).answer_images, expected);

  const got = await d.get(expected[1].url, { token: agent });
  assert.equal(got.status, 200);
  assert.deepEqual(got.bytes, gif());
});

test('images alone are an answer, and a form with no file picked saves none', async () => {
  const { d, card, jar } = await setup();
  assert.equal((await answer(d, card, jar, { files: [png(5, 5)] })).status, 303);
  assert.equal((await answer(d, card, jar, { fields: { note: 'no files' } })).status, 303);
  assert.equal(await count(d, 'answers'), 2);
  assert.equal(await count(d, 'answer_images'), 1);
});

test('six images, an image over 5 MB and a fake PNG are refused and nothing is saved', async () => {
  const { d, card, jar } = await setup();
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
  big.set(png(1, 1));
  const fake = new TextEncoder().encode('not an image, whatever the name and type say');
  for (const [files, status] of [
    [Array.from({ length: 6 }, () => png(1, 1)), 400],
    [[png(1, 1), big], 413],
    [[png(1, 1), fake], 415],
  ]) {
    assert.equal((await answer(d, card, jar, { files, fields: { note: 'x' } })).status, status);
  }
  assert.equal(await count(d, 'answers'), 0);
  assert.equal(await count(d, 'answer_images'), 0);
  assert.equal(d.env.IMAGES.objects.size, 0);
});

test('a failed upload saves nothing', async () => {
  const { d, card, jar } = await setup();
  const put = d.env.IMAGES.put;
  let puts = 0;
  d.env.IMAGES.put = async (...args) => {
    puts += 1;
    if (puts === 2) throw new Error('R2 is down');
    return put(...args);
  };
  const log = console.error;
  console.error = () => {};
  try {
    assert.equal((await answer(d, card, jar, { files: [png(1, 1), png(2, 2)] })).status, 500);
  } finally {
    console.error = log;
  }
  assert.equal(await count(d, 'answers'), 0);
  assert.equal(d.env.IMAGES.objects.size, 0);
});

test('a JSON answer cannot name images', async () => {
  const { d, card } = await setup();
  const res = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: await d.personToken('trainer'), body: { note: 'x', images: [{ type: 'image/png' }] },
  });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.answer.images, []);
  assert.equal(await count(d, 'answer_images'), 0);
});

test('full size and download need sign-in and send the right headers', async () => {
  const { d, card, agent, jar } = await setup({ title: 'Which logo?' });
  const up = await d.upload(card.id, png(2480, 1280), { token: agent });
  await answer(d, card, jar, { files: [jpeg(9, 9)] });
  const a = (await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body.answers[0];
  const routes = [
    [`/cards/${card.id}/images/${up.body.id}`, `/api/cards/${card.id}/images/${up.body.id}`, 'which-logo-1.png'],
    [`/cards/${card.id}/answers/${a.id}/images/1`, a.images[0].url, 'which-logo-1.jpg'],
  ];
  for (const [pagePath, apiPath, name] of routes) {
    for (const [query, disposition] of [['', 'inline'], ['?download=1', `attachment; filename="${name}"`]]) {
      const page = await sendRaw(d, pagePath + query, { jar });
      assert.equal(page.status, 200);
      assert.equal(page.res.headers.get('content-disposition'), disposition);
      assert.equal(page.res.headers.get('cache-control'), 'private, no-store');
      assert.equal(page.res.headers.get('x-content-type-options'), 'nosniff');
      const api = await d.get(apiPath + query, { token: agent });
      assert.equal(api.res.headers.get('content-disposition'), disposition);
      assert.equal((await sendRaw(d, pagePath + query)).status, 302);
      assert.equal((await sendRaw(d, pagePath + query, { jar: await signIn(d, 'support') })).status, 403);
      assert.equal((await d.get(apiPath + query)).status, 401);
      assert.equal((await d.get(apiPath + query, { token: 'dsk_unknown' })).status, 401);
      assert.equal((await d.get(apiPath + query, { token: await d.personToken('support') })).status, 403);
    }
  }
  const other = (await seedCard(d, {}, 'other')).card;
  assert.equal((await d.get(`/api/cards/${other.id}/answers/${a.id}/images/1`, { token: agent })).status, 404);
  assert.equal((await d.get(`/api/cards/${card.id}/answers/${a.id}/images/2`, { token: agent })).status, 404);

  const html = (await send(d, 'GET', `/cards/${card.id}`, { jar })).text;
  for (const [pagePath] of routes) {
    assert.ok(html.includes(`<a href="${pagePath}" target="_blank" rel="noopener"><img src="${pagePath}"`));
    assert.ok(html.includes(`href="${pagePath}?download=1"`));
  }
  assert.ok(html.includes('enctype="multipart/form-data"') && html.includes('hx-encoding="multipart/form-data"'));
  assert.ok(html.includes('<script src="/static/attach.js" defer></script>'));
  assert.equal((await send(d, 'GET', '/static/attach.js')).text, ATTACH_TEXT);
});

test('the image expiry leaves answer images', async () => {
  const { d, card, jar } = await setup();
  await answer(d, card, jar, { files: [png(1, 1)] });
  d.clock.t += (EXPIRY_DAYS + 1) * 24 * 60 * 60 * 1000;
  await expireImages(d.env, { now: () => new Date(d.clock.t) });
  assert.equal(d.env.IMAGES.objects.size, 1);
  assert.equal(await count(d, 'answer_images'), 1);
});

test('the script adds pasted images to the file field and refuses what the desk would', () => {
  const listeners = {};
  const node = () => ({ textContent: '', append() {}, addEventListener() {} });
  const list = node();
  const status = node();
  const input = { files: [] };
  const box = {
    dataset: { max: '2', maxBytes: '10', lMany: 'many', lBig: 'big', lType: 'type', lRemove: 'Remove' },
    querySelector: (s) => ({ 'input[type=file]': input, '.picked': list, '[data-attach-status]': status })[s],
  };
  class DataTransfer {
    files = [];
    items = { add: (f) => this.files.push(f) };
  }
  const document = { addEventListener: (type, fn) => (listeners[type] = fn), createElement: node, querySelector: () => null };
  vm.runInNewContext(ATTACH_TEXT, { document, DataTransfer });

  const paste = (files, text = '') => {
    let prevented = false;
    const form = { querySelector: () => box };
    listeners.paste({
      target: { matches: () => true, closest: () => form },
      clipboardData: { files, getData: () => text },
      preventDefault: () => (prevented = true),
    });
    return prevented;
  };
  const image = (name, size = 1) => ({ name, size, type: 'image/png' });
  assert.equal(paste([image('a')]), true);
  assert.equal(paste([image('b')], 'some text'), false);
  assert.deepEqual(Array.from(input.files, (f) => f.name), ['a', 'b']);
  paste([image('c')]);
  assert.equal(status.textContent, 'many');
  paste([image('d', 11)]);
  assert.equal(status.textContent, 'big');
  assert.equal(input.files.length, 2);
});

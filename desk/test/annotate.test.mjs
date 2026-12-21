import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  MAX_MARKS, MAX_NOTE, MIN_BOX, boxFrom, clamp01, isBigEnough, moveMark, serializeMarks, toFraction,
} from '../static/annotate-core.js';
import { ANNOTATE_CORE_PATH, ANNOTATE_PATH, makeDesk, THEME_PATH } from './helpers.mjs';

const rect = { left: 100, top: 50, width: 400, height: 200 };

test('toFraction turns a pointer position into fractions of the image and clamps to its edges', () => {
  assert.deepEqual(toFraction(300, 150, rect), { x: 0.5, y: 0.5 });
  assert.deepEqual(toFraction(100, 50, rect), { x: 0, y: 0 });
  assert.deepEqual(toFraction(500, 250, rect), { x: 1, y: 1 });
  assert.deepEqual(toFraction(-9000, 9000, rect), { x: 0, y: 1 }, 'outside the image');
  assert.deepEqual(toFraction(200, 100, { ...rect, width: 0 }), { x: 0, y: 0 }, 'a collapsed image does not divide by zero');
  assert.deepEqual(toFraction(Number.NaN, 150, rect), { x: 0, y: 0.5 });
  assert.equal(clamp01(2), 1);
  assert.equal(clamp01(-2), 0);
  assert.equal(clamp01(Infinity), 0);
});

test('boxFrom is the same box whichever corner the drag starts at; small ones are slips', () => {
  const a = { x: 0.2, y: 0.3 };
  const b = { x: 0.6, y: 0.9 };
  const want = { x: 0.2, y: 0.3, w: 0.4, h: 0.6 };
  const close = (got) => {
    for (const k of Object.keys(want)) assert.ok(Math.abs(got[k] - want[k]) < 1e-12, k);
  };
  close(boxFrom(a, b));
  close(boxFrom(b, a));
  close(boxFrom({ x: 0.6, y: 0.3 }, { x: 0.2, y: 0.9 }));
  assert.equal(isBigEnough({ x: 0, y: 0, w: MIN_BOX, h: MIN_BOX }), true);
  assert.equal(isBigEnough({ x: 0, y: 0, w: MIN_BOX / 2, h: 0.5 }), false);
  assert.equal(isBigEnough({ x: 0, y: 0, w: 0.5, h: 0 }), false);
});

test('moveMark keeps a point and a whole box inside the image', () => {
  assert.deepEqual(moveMark({ kind: 'point', x: 0.5, y: 0.5 }, 0.25, -0.25), { kind: 'point', x: 0.75, y: 0.25 });
  assert.deepEqual(moveMark({ kind: 'point', x: 0.9, y: 0.1 }, 0.5, -0.5), { kind: 'point', x: 1, y: 0 });
  const box = { kind: 'box', x: 0.5, y: 0.5, w: 0.25, h: 0.25, note: 'n' };
  assert.deepEqual(moveMark(box, 1, 1), { ...box, x: 0.75, y: 0.75 }, 'stops with its far edge on the image edge');
  assert.deepEqual(moveMark(box, -1, -1), { ...box, x: 0, y: 0 });
});

test('serializeMarks writes the JSON the desk accepts, and nothing when there are no marks', () => {
  assert.equal(serializeMarks([]), '');
  const out = JSON.parse(
    serializeMarks([
      { imageId: 'i1', kind: 'point', x: 0.123456789, y: 0.5, note: '  look  ' },
      { imageId: 'i1', kind: 'box', x: 0.5, y: 0.25, w: 0.25, h: 0.5, note: '' },
    ]),
  );
  assert.deepEqual(out, [
    { image_id: 'i1', kind: 'point', x: 0.123457, y: 0.5, note: 'look' },
    { image_id: 'i1', kind: 'box', x: 0.5, y: 0.25, w: 0.25, h: 0.5, note: '' },
  ]);
});

test('serializeMarks clamps what it writes: fractions, box size, note length and the mark count', () => {
  const [p, b] = JSON.parse(
    serializeMarks([
      { imageId: 'i', kind: 'point', x: 1.5, y: -2, note: 'x'.repeat(MAX_NOTE + 50) },
      { imageId: 'i', kind: 'box', x: 0.9, y: 0.9, w: 0.5, h: 0.5, note: undefined },
    ]),
  );
  assert.deepEqual([p.x, p.y, p.note.length], [1, 0, MAX_NOTE]);
  assert.deepEqual([b.x, b.y, b.w, b.h, b.note], [0.9, 0.9, 0.1, 0.1, '']);
  const many = Array.from({ length: MAX_MARKS + 5 }, () => ({ imageId: 'i', kind: 'point', x: 0.5, y: 0.5, note: '' }));
  assert.equal(JSON.parse(serializeMarks(many)).length, MAX_MARKS);
  assert.equal(serializeMarks([{ imageId: 'i', kind: 'point', x: 0.1, y: 0.1, note: '</script>' }]).includes('</script>'), true, 'it is data, the page never inserts it as markup');
});

test('annotate.js parses and loads in Node without a DOM, and uses no unsafe constructs', async () => {
  const mod = await import('../static/annotate.js');
  assert.equal(typeof mod.init, 'function');
  for (const path of [ANNOTATE_PATH, ANNOTATE_CORE_PATH]) {
    const source = readFileSync(path, 'utf8');
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|onclick|setAttribute\('style'/.test(source), false, `${path.pathname} avoids unsafe sinks`);
    assert.equal(/\bfetch\(|XMLHttpRequest|localStorage/.test(source), false, `${path.pathname} makes no requests`);
  }
});

test('the scripts are served first-party with a short cache; htmx keeps its long one', async () => {
  const d = await makeDesk();
  for (const [path, file] of [['/static/annotate.js', ANNOTATE_PATH], ['/static/annotate-core.js', ANNOTATE_CORE_PATH], ['/static/theme.js', THEME_PATH]]) {
    const res = await d.handler.fetch(new Request(`https://desk.example.com${path}`), d.env, d.ctx);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/javascript');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(await res.text(), readFileSync(file, 'utf8'));
    const post = await d.handler.fetch(new Request(`https://desk.example.com${path}`, { method: 'POST' }), d.env, d.ctx);
    assert.equal(post.status, 404);
  }
  const htmx = await d.handler.fetch(new Request('https://desk.example.com/static/htmx.min.js'), d.env, d.ctx);
  assert.equal(htmx.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal((await d.handler.fetch(new Request('https://desk.example.com/static/other.js'), d.env, d.ctx)).status, 404);
  assert.equal((await d.handler.fetch(new Request('https://desk.example.com/static/toString'), d.env, d.ctx)).status, 404);
});

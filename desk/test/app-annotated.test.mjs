// A row answered by marking or noting its images (the maintainer, 2026-12-28): it counts as answered,
// and the agent reads it as feedback with no option chosen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { annotatedRows, imageRows } from '../src/annotated.js';

test('an image belongs to its row, or to the only row when it names none', () => {
  const rows = imageRows([{ id: 'a', item_id: 'q2' }, { id: 'b', item_id: null }, { id: 'c', item_id: 'gone' }], ['q1', 'q2']);
  assert.equal(rows.get('a'), 'q2');
  assert.equal(rows.has('b'), false);
  assert.equal(rows.has('c'), false);
  assert.equal(imageRows([{ id: 'b', item_id: null }], ['only']).get('b'), 'only');
});

test('a mark or a non-blank image note marks its row, in row order', () => {
  const rows = new Map([['a', 'q2'], ['b', 'q1'], ['c', 'q3']]);
  assert.deepEqual(annotatedRows({ marks: [{ image_id: 'a' }], imageNotes: { b: 'too small', c: '' } }, rows, ['q1', 'q2', 'q3']), ['q1', 'q2']);
  assert.deepEqual(annotatedRows({}, rows, ['q1']), []);
});

test('the app counts an annotated row as answered and never approves it', () => {
  const store = readFileSync(new URL('../app/src/lib/store.svelte.js', import.meta.url), 'utf8');
  assert.match(store, /answered = \(card, id\) => Boolean\([^\n]*annotatedSent\(card, id\)\)/);
  const card = readFileSync(new URL('../app/src/Card.svelte', import.meta.url), 'utf8');
  assert.match(card, /!annotatedDraft\(card, it\.id\) && !annotatedSent\(card, it\.id\) && recommended\(it\)/);
  assert.match(card, /Notas en la imagen, sin opción/);
});

test('the server counts it on the inbox and tells the agent', () => {
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /last\.annotated\.includes\(i\.id\)/);
  const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(index, /annotated_items: annotatedRows/);
  const guide = readFileSync(new URL('../src/guide.js', import.meta.url), 'utf8');
  assert.match(guide, /never an approval/);
});

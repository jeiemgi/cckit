import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupImages } from '../app/src/lib/images.js';

const im = (id, width, height, item_id = 'a') => ({ id, width, height, item_id });
const ids = (images) => groupImages(images).map((g) => g.map((x) => x.id).join('+'));

test('a desktop and a phone image of one question are a pair, desktop first', () => {
  assert.deepEqual(ids([im('d', 1440, 900), im('m', 390, 844)]), ['d+m']);
  assert.deepEqual(ids([im('m', 780, 1688), im('d', 1440, 900)]), ['d+m']);
  assert.deepEqual(ids([im('d', 1440, 1900), im('m', 390, 844)]), ['d+m']);
  assert.deepEqual(ids([im('d1', 1440, 900), im('m1', 390, 844), im('d2', 1440, 900), im('m2', 390, 844)]), ['d1+m1', 'd2+m2']);
});

test('other images stay alone', () => {
  assert.deepEqual(ids([im('d1', 1440, 900), im('d2', 1440, 900)]), ['d1', 'd2']);
  assert.deepEqual(ids([im('m1', 390, 844), im('m2', 390, 844)]), ['m1', 'm2']);
  assert.deepEqual(ids([im('d', 1440, 900, 'a'), im('m', 390, 844, 'b')]), ['d', 'm']);
  assert.deepEqual(ids([im('d', 1440, 900), im('long', 390, 3000)]), ['d', 'long']);
  assert.deepEqual(ids([]), []);
});

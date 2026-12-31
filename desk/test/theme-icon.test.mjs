// The desk's icon follows its theme: a preset's own image, or the nearest hue's for a slider colour.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { themeIcon, themeIcons } from '../src/theme-icon.js';

const env = { DESK_THEME_ICONS: JSON.stringify({
  forest: { url: 'https://x.test/forest.png', hue: 150 },
  ocean: { url: 'https://x.test/ocean.png', hue: 260 },
  graphite: 'https://x.test/graphite.png',
  bad: 'http://x.test/no.png',
}) };

test('a preset gets its own image; an unknown preset gets none', () => {
  assert.equal(themeIcon(env, { preset: 'ocean', hue: null }), 'https://x.test/ocean.png');
  assert.equal(themeIcon(env, { preset: 'graphite', hue: null }), 'https://x.test/graphite.png');
  assert.equal(themeIcon(env, { preset: 'grape', hue: null }), null);
});

test('a slider hue gets the image with the nearest hue, across 0°', () => {
  assert.equal(themeIcon(env, { preset: 'graphite', hue: 170 }), 'https://x.test/forest.png');
  assert.equal(themeIcon(env, { preset: 'forest', hue: 300 }), 'https://x.test/ocean.png');
});

test('unset, invalid or non-https entries give nothing', () => {
  assert.equal(themeIcon({}, { preset: 'forest' }), null);
  assert.equal(themeIcon({ DESK_THEME_ICONS: 'nope' }, { preset: 'forest' }), null);
  assert.deepEqual(themeIcons(env).map((i) => i.key), ['forest', 'ocean', 'graphite']);
});

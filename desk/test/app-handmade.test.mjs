// The app is built on daisyUI. A class app.css styles is either a daisyUI component it adjusts or a
// hand-made piece listed in app/handmade.json with the reason daisyUI does not cover it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../app/src/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const list = JSON.parse(readFileSync(new URL('../app/handmade.json', import.meta.url), 'utf8'));

test('every class app.css styles is daisyUI or a hand-made piece with its reason', () => {
  const classes = new Set([...css.matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1]));
  const known = new Set([...list.daisyui, ...Object.keys(list.handmade)]);
  const unlisted = [...classes].filter((c) => !known.has(c));
  assert.deepEqual(unlisted, [], `add each to app/handmade.json with its reason, or use the daisyUI component: ${unlisted.join(', ')}`);
  for (const [c, why] of Object.entries(list.handmade)) assert.ok(why.length > 20, `${c} needs a reason`);
});


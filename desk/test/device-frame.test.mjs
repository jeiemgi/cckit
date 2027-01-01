// The device frame sits only around a prototype; a screen sent at two sizes shows one at a time; in the
// image viewer a click zooms and marking starts from a button (the maintainer, 2026-12-31).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { groupVars, imageVars } from '../app/src/lib/images.js';

const src = (f) => readFileSync(new URL(`../app/src/${f}`, import.meta.url), 'utf8');

test('only the prototype uses the device frame', () => {
  for (const f of ['Card.svelte', 'Lightbox.svelte', 'Annotate.svelte']) assert.doesNotMatch(src(f), /Frame/, f);
  assert.match(src('Prototype.svelte'), /<Frame kind=\{phone \? 'phone' : 'window'\}/);
});

test('an image is sized by its own shape, with nothing added for a frame', () => {
  assert.equal(imageVars({ width: 1200, height: 600 }), '--r:2');
  assert.equal(groupVars([{ width: 1200, height: 600 }]), '--sum:2;--gaps:0;--natural:600px');
});

test('the frame is 6 px thick and animates between the window and the phone', () => {
  const css = src('app.css');
  assert.match(css, /\.frame\{[^}]*padding:6px[^}]*transition:max-width/);
  assert.match(css, /\.frame\.phone\{max-width:402px/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.frame,/);
});

test('a screen at two sizes shows one at a time behind the size switch', () => {
  assert.match(src('Sizes.svelte'), /aria-label="Computadora" title="Computadora"[\s\S]*aria-label="Teléfono" title="Teléfono"/);
  assert.match(src('Card.svelte'), /phoneOf\[g\[0\]\.id\] \? g\[1\] : g\[0\]/);
  assert.match(src('Lightbox.svelte'), /\{#each shown as im \(im\.id\)\}/);
  assert.match(src('Prototype.svelte'), /<Sizes \{phone\}/);
});

test('in the viewer a click zooms; marking starts from the Marcar button', () => {
  const s = src('Lightbox.svelte');
  assert.match(s, /let marking = \$state\(false\)/);
  assert.match(s, /if \(!editable \|\| !marking \|\| open/);
  assert.match(s, /aria-pressed=\{marking\}/);
  assert.match(s, /if \(!marking && !open && !e\.target\.closest\('\.mk'\)\) zoom = !zoom/);
});

test('an image has its own frame with what the capture is, and the viewer has no white bar', () => {
  assert.match(src('ShotBar.svelte'), /NAME\[kind\]\}\{im\.width && im\.height \? ` · \$\{im\.width\} × \$\{im\.height\}`/);
  assert.match(src('Card.svelte'), /<span class="shot-frame"><ShotBar \{im\} \/>/);
  const s = src('Lightbox.svelte');
  assert.match(s, /<ShotBar \{im\} \/>/);
  assert.doesNotMatch(s, /lb-side/);
  assert.match(s, /<p class="lb-hint">/);
  assert.match(s, /aria-label="Marcar puntos y cuadros"/);
  assert.match(s, /aria-label="Nota sobre la imagen entera" title=/);
});

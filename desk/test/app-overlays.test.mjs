// The app's full-window layers open as native modal dialogs, so they sit in the browser's top layer:
// no rail, sticky header or clipping container can paint over them (the maintainer, 2026-12-28).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../app/src/${f}`, import.meta.url), 'utf8');

test('the image viewer is a daisyUI modal on a dialog opened with showModal', () => {
  const s = src('Lightbox.svelte');
  assert.match(s, /<dialog class="modal lightbox"/);
  assert.match(s, /showModal\(\)/);
  assert.doesNotMatch(s, /role="dialog" aria-modal/);
});

test('the full-size prototype is a dialog opened with showModal', () => {
  const s = src('Prototype.svelte');
  assert.match(s, /<dialog class="proto-wrap"/);
  assert.match(s, /showModal\(\)/);
});

test('no hand-made fixed layer stacks itself with z-index over the page', () => {
  const css = src('app.css');
  assert.doesNotMatch(css, /\.lightbox\{[^}]*z-index/);
  assert.doesNotMatch(css, /\.proto-wrap\.full\{[^}]*z-index/);
  assert.doesNotMatch(css, /:has\(\.lightbox\)/);
});

test('a tall capture scrolls inside the viewer, and only a pair names its desktop frame', () => {
  const s = src('Lightbox.svelte');
  assert.match(s, /class:tall/);
  assert.match(s, /class="lb-scroll"[^>]*onscroll=\{placeNote\}/);
  assert.match(s, /label=\{pair && frameOf\(im\) === 'window' \? 'Computadora' : ''\}/);
  const css = src('app.css');
  assert.match(css, /\.lb-stage\.tall \.lb-frame\{touch-action:pan-y\}/);
});

test('unsent marks and notes stay in sight: Pendientes keeps the card and the card says how to send', () => {
  const store = src('lib/store.svelte.js');
  assert.match(store, /pendingOf\(c\)\.length > 0 \|\| toSend\(c\) > 0/);
  const app = src('App.svelte');
  assert.match(app, /\{#if toSend\(c\)\}<span class="unsent">/);
  const card = src('Card.svelte');
  assert.match(card, /\{#if count && step !== last\}/);
  assert.match(card, /onclick=\{\(\) => \(step = last\)\}>Revisar y enviar</);
});

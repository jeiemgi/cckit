// Answering a card in fewer steps (the maintainer, 2026-12-31): the panel closes from its corner, only a
// card with more than three questions has a summary, the steps walk what is unanswered, a send is
// confirmed, and an image dropped anywhere on the card opens full screen to be marked.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { wrapLines } from '../app/src/lib/flatten.js';

const src = (f) => readFileSync(new URL(`../app/src/${f}`, import.meta.url), 'utf8');

test('the card has a close button at the far right of its control bar', () => {
  assert.match(src('Card.svelte'), /class="btn btn-ghost btn-square close-card" href=\{closeHref\} aria-label="Cerrar la tarjeta"/);
  const card = src('Card.svelte');
  assert.match(card, /<div class="card-bar">[\s\S]*close-card[\s\S]*<\/div>\s*<div class="hero-in">\s*<h2 id="card-title">/);
  assert.match(src('Postpone.svelte'), /class="btn btn-ghost btn-square" aria-label="Posponer esta tarjeta" title="Posponer">\s*<svg[^>]*>.*<\/svg>\s*<\/div>/);
  assert.match(src('app.css'), /\.card-bar\{display:flex;[^}]*border-bottom:1px solid var\(--line\)\}/);
});

test('only a card with more than three questions has a summary; one question is one screen that sends', () => {
  const card = src('Card.svelte');
  assert.match(card, /const SUMMARY_FROM = 3;/);
  assert.match(card, /hasSummary = \$derived\(card\.items\.length > SUMMARY_FROM\)/);
  assert.match(card, /last = \$derived\(single \? 1 : card\.items\.length \+ 1\)/);
  assert.match(card, /\{#if hasSummary\}<li><button class="seg-end"[^\n]*Resumen/);
  assert.match(card, /\{#if !single\}\n\s*<ol class="qbar"/);
  assert.match(card, /single \? 'Enviar decisión'/);
});

test('Empezar, Siguiente and Atrás walk the unanswered questions only', () => {
  const card = src('Card.svelte');
  assert.match(card, /mark\(it\) === 'todo' \? \[i \+ 1\] : \[\]/);
  assert.match(card, /nextStep = \(from\) => walk\.find\(\(s\) => s > from\) \?\? last/);
  assert.match(card, /onclick=\{\(\) => \(step = nextStep\(step\)\)\}/);
  assert.match(card, /onclick=\{\(\) => \(step = back\)\}/);
  assert.doesNotMatch(card, /step \+= 1|step -= 1/);
});

test('a send is confirmed by a toast, and the send button is never disabled for lack of input', () => {
  const card = src('Card.svelte');
  assert.match(card, /await sendAll\(card\);\n\s*notify\(/);
  assert.match(card, /disabled=\{sending\} onclick=\{sendDecisions\}/);
  assert.match(card, /if \(!count\) \{ error = 'Elige una opción/);
  assert.match(src('App.svelte'), /\{:else if desk\.toast\}/);
  assert.match(src('lib/store.svelte.js'), /export function notify\(text, tone = 'ok'\)/);
});

test('an image dropped or pasted anywhere on an open card opens in the full-screen editor', () => {
  const card = src('Card.svelte');
  assert.match(card, /<svelte:window ondragover=\{dragOver\} ondragleave=\{dragOut\} ondrop=\{drop\} onpaste=\{paste\} \/>/);
  assert.match(card, /takeFiles\(e\.dataTransfer\.files, \{ edit: true, say: true \}\)/);
  assert.match(card, /\{#if editing\}<Annotate /);
  const editor = src('Annotate.svelte');
  assert.match(editor, /<dialog class="modal lightbox annotate"/);
  assert.match(editor, /showModal\(\)/);
  assert.match(src('lib/store.svelte.js'), /await flatten\(source, kept, text\)/);
});

test('notes drawn under an image wrap to its width and keep the person\'s line breaks', () => {
  const measure = (t) => t.length; // one unit per character
  assert.deepEqual(wrapLines('uno dos tres', 7, measure), ['uno dos', 'tres']);
  assert.deepEqual(wrapLines('a\nb', 10, measure), ['a', 'b']);
  assert.deepEqual(wrapLines('abcdefghij', 4, measure), ['abcd', 'efgh', 'ij']);
});

test('one tag control picks an existing tag or creates one, and the rule shows only when broken', () => {
  const t = src('Tags.svelte');
  assert.match(t, /placeholder="Busca o crea una etiqueta"/);
  assert.match(t, /if \(cur < list\.length\) toggle\(list\[cur\]\); else if \(fresh\) create\(\)/);
  assert.match(t, /Crear «\{fresh\}»/);
  assert.doesNotMatch(t, /El área del producto de la que trata la tarjeta, en una a tres palabras/);
  assert.match(t, /setColor\(t, col\)/);
});

test('the note and the images of an answer are one block', () => {
  const card = src('Card.svelte');
  assert.match(card, /\{#snippet compose\(label, text, withFiles\)\}/);
  assert.equal(card.match(/\{@render compose\(/g).length, 2);
  assert.match(src('app.css'), /\.compose:focus-within\{border-color:var\(--focus\)/);
});

// A list row holds its own controls, rows are chosen together in Pendientes and Avisos, and a notice
// shows only under Avisos (the maintainer, 2026-12-31).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../app/src/${f}`, import.meta.url), 'utf8');

test('the checkbox and the one-press answers sit inside the row', () => {
  const s = src('App.svelte');
  assert.match(s, /<li class="row" class:on=\{open\?\.id === c\.id\}>\s*\{#if bulk\}<input type="checkbox" class="checkbox checkbox-sm checkbox-primary row-check"/);
  assert.match(s, /<div class="row-main">[\s\S]*<QuickAnswer cards=\{\[c\]\} \/>\{\/if\}\s*<\/div>\s*<\/li>/);
  const css = src('app.css');
  assert.match(css, /\.rows li\.row\{display:grid;grid-template-columns:auto minmax\(0,1fr\)/);
  assert.match(css, /\.row-main \.quick \.btn\{min-height:0\}/);
});

test('Pendientes and Avisos both choose rows; only alike rows are answered together', () => {
  const s = src('App.svelte');
  assert.match(s, /const bulk = \$derived\(listView === 'inbox' \|\| listView === 'avisos'\)/);
  assert.match(s, /keys\[0\] && keys\.every\(\(k\) => k === keys\[0\]\)/);
  assert.match(s, /data-tip="Solo se contestan juntas las que tienen las mismas respuestas"><button type="button" class="btn btn-sm" disabled>/);
  assert.match(s, /onclick=\{postponeChosen\}>Posponer a mañana</);
});

test('a note with one question and up to three options is a notice, out of Pendientes', () => {
  const s = src('lib/store.svelte.js');
  assert.match(s, /isNotice = \(c\) => NOTE_KINDS\.includes\(c\.kind\) && c\.items\.length === 1 && c\.items\[0\]\.options\.length <= 3 && !c\.images\?\.length && !c\.prototype/);
  assert.match(s, /inbox = \(\) => liveCards\(\)\.filter\(\(c\) => !isNotice\(c\)/);
});

test('a tag on a row has its own opaque background, border and dark text', () => {
  assert.match(src('app.css'), /\.badge\.tag\{background-color:color-mix\(in oklab,var\(--tc\) 12%,var\(--surface\)\);color:color-mix\(in oklab,var\(--tc\) 50%,var\(--text\)\);border:1px solid/);
});

test('a chosen row has its own look, and the checkbox a firm edge', () => {
  const css = src('app.css');
  assert.match(css, /\.rows li\.row:has\(\.row-check:checked\)\{background:/);
  assert.match(css, /\.row-check,\.row-check-all\{border-radius:\.3125rem;border:1\.5px solid/);
  assert.match(src('App.svelte'), /\$effect\(\(\) => \{ listView; chosen = \[\]; \}\)/);
});

// The desk app's side bar is a 4.5rem icon rail: square icons, a tooltip on each, no folded or open state.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const app = readFileSync(new URL('../app/src/App.svelte', import.meta.url), 'utf8');
const css = readFileSync(new URL('../app/src/app.css', import.meta.url), 'utf8');

test('the side bar is an icon rail with tooltips and accessible names', () => {
  const rail = app.slice(app.indexOf('<nav class="side"'), app.indexOf('</nav>', app.indexOf('<nav class="side"')));
  assert.ok(!/collapsed|side-closed|class="label"/.test(app), 'no open/closed state and no text labels in the rail');
  const links = rail.match(/class="btn btn-ghost btn-square rail-btn"/g) ?? [];
  assert.ok(links.length >= 3, 'square icon buttons');
  // The desk switcher has no tooltip: its coloured initial names the desk, and its menu lists them.
  const switcher = rail.includes('desk-switch') ? 1 : 0;
  const sw = rail.indexOf('desk-switch');
  if (sw >= 0) assert.ok(!rail.slice(sw, rail.indexOf('rail-sep', sw)).includes('data-tip='), 'the desk switcher has no tooltip');
  assert.equal((rail.match(/data-tip=/g) ?? []).length, links.length - switcher, 'every other icon has a tooltip');
  assert.equal((rail.match(/aria-label=/g) ?? []).length - 1, links.length, 'every icon has an accessible name');
  assert.match(rail, /dropdown-right/, 'the account menu opens beside the rail, not inside it');
  assert.match(css, /\.shell\{--side-w:4\.5rem;/, 'the rail is 4.5rem wide');
  assert.match(css, /\.side\{[^}]*overflow:visible/, 'the rail clips nothing');
  // 10% under the earlier 3.5rem button and 1.5rem icon (the maintainer, 2026-12-28).
  assert.match(css, /\.rail-btn\{width:3\.15rem;height:3\.15rem;/, 'rail buttons are 3.15rem');
  assert.match(css, /\.rail-btn svg\{width:1\.35rem;height:1\.35rem;/, 'rail icons are 1.35rem');
  const nav = app.slice(app.indexOf('const groups'), app.indexOf(']);', app.indexOf('const groups')));
  assert.equal((nav.match(/places:/g) ?? []).length, 1, 'the Board and Pendientes share one division');
});

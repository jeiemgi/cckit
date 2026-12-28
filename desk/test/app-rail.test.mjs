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
  assert.equal((rail.match(/data-tip=/g) ?? []).length, links.length, 'every icon has a tooltip');
  assert.equal((rail.match(/aria-label=/g) ?? []).length - 1, links.length, 'every icon has an accessible name');
  assert.match(rail, /dropdown-right/, 'the account menu opens beside the rail, not inside it');
  assert.match(css, /\.shell\{--side-w:4\.5rem;/, 'the rail is 4.5rem wide');
  assert.match(css, /\.side\{[^}]*overflow:visible/, 'the rail clips nothing');
});

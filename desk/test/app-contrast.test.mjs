// The desk app's surfaces and controls stay readable in every theme, light and dark (the maintainer,
// 2026-12-28): a field's or a plain button's edge keeps 3:1 on its surface, and a settings card stands
// apart from the page. The values mirror app/src/app.css, which mixes in oklab.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PRESET_IDS, colours, contrast } from '../src/theme.js';

const css = readFileSync(new URL('../app/src/app.css', import.meta.url), 'utf8');
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const toLab = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const toHex = ([L, A, B]) => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + rgb.map((c) => Math.round(Math.min(1, Math.max(0, gam(c))) * 255).toString(16).padStart(2, '0')).join('');
};
// color-mix(in oklab, a p%, b)
const mixOk = (a, p, b) => { const [x, y] = [toLab(a), toLab(b)]; return toHex(x.map((v, i) => v * p + y[i] * (1 - p))); };

test('app.css sets the control edge and the card surface this test measures', () => {
  assert.match(css, /--control-line:color-mix\(in oklab,var\(--color-base-content\) 58%,var\(--color-base-100\)\)/);
  assert.match(css, /\.input,\.select,\.textarea\{--input-color:var\(--control-line\)\}/);
  assert.match(css, /\.set-card\{background:var\(--pane\)/);
  assert.match(css, /--pane:color-mix\(in oklab,var\(--color-base-content\) 14%,var\(--color-base-100\)\)/);
  assert.match(css, /--shell:color-mix\(in oklab,var\(--color-base-content\) 5%,var\(--color-base-200\)\)/);
});

for (const id of PRESET_IDS) for (const mode of ['light', 'dark']) {
  test(`${id} ${mode}: controls keep 3:1, settings cards stand apart from the page`, () => {
    const c = colours({ preset: id, custom: { light: {}, dark: {} } }, mode);
    const line = mixOk(c['base-content'], 0.58, c['base-100']);
    // Light: white panes on the grey shell. Dark: lighter panes on the base-100 shell.
    const [page, pane] = mode === 'light'
      ? [mixOk(c['base-content'], 0.05, c['base-200']), c['base-100']]
      : [c['base-100'], mixOk(c['base-content'], 0.14, c['base-100'])];
    for (const [name, bg] of [['field', c['base-100']], ['pane', pane], ['page', page]]) {
      assert.ok(contrast(line, bg) >= 3, `control edge on ${name}: ${contrast(line, bg).toFixed(2)}:1`);
    }
    assert.ok(contrast(pane, page) >= 1.15, `card on page: ${contrast(pane, page).toFixed(2)}:1`);
    assert.ok(contrast(c['base-content'], pane) >= 4.5, `text on card: ${contrast(c['base-content'], pane).toFixed(2)}:1`);
  });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, csrfIn, send, signIn } from './session-helpers.mjs';
import { PRESET_IDS, colours, contrast, parseTheme, themeCss } from '../src/theme.js';

test('every preset keeps text at 4.5:1 or more, light and dark', () => {
  for (const id of PRESET_IDS) assert.doesNotThrow(() => parseTheme({ preset: id }), id);
  assert.ok(contrast('#ffffff', '#000000') > 20);
});

test('custom colours are checked: unknown keys, bad hex and low contrast are refused', () => {
  assert.throws(() => parseTheme({ preset: 'nope' }), /preset must be one of/);
  assert.throws(() => parseTheme({ preset: 'ocean', custom: { light: { glow: '#ffffff' } } }), /unknown colour/);
  assert.throws(() => parseTheme({ preset: 'ocean', custom: { light: { primary: 'blue' } } }), /must be a colour/);
  assert.throws(() => parseTheme({ preset: 'ocean', custom: { light: { primary: '#eeeeee' } } }), /primary-content on primary has contrast/);
  const ok = parseTheme({ preset: 'ocean', custom: { dark: { primary: '#67E8F9', 'primary-content': '#083344' } } });
  assert.equal(colours(ok, 'dark').primary, '#67e8f9');
  assert.equal(themeCss(parseTheme({ preset: 'forest' })), '', 'the default adds no CSS');
  assert.match(themeCss(ok), /\[data-theme=dark\]\{--color-primary:#67e8f9;--color-primary-content:#083344;--color-base-100:#[0-9a-f]{6};/);
});

test('an agent sets the theme over the API and every page carries it', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken('planner');
  let r = await d.call('GET', '/api/settings/theme', { token: agent });
  assert.equal(r.body.preset, 'forest');
  assert.deepEqual(r.body.presets.ocean.light.primary, '#1d4ed8');
  r = await d.call('PUT', '/api/settings/theme', { token: agent, body: { preset: 'grape', custom: { light: { primary: '#5b21b6' } } } });
  assert.equal(r.status, 200);
  assert.equal(r.body.preset, 'grape');
  r = await d.call('PUT', '/api/settings/theme', { token: agent, body: { preset: 'grape', custom: { light: { 'base-content': '#cccccc' } } } });
  assert.equal(r.status, 400);
  const jar = await signIn(d, 'admin');
  const page = await send(d, 'GET', '/', { jar });
  assert.ok(page.text.includes('<style id="desk-theme">:root,[data-theme=light]{--color-primary:#5b21b6;--color-primary-content:#ffffff;--color-base-100:'));
  // The page's CSP allows that <style> by its hash, so the browser applies it.
  const css = /<style id="desk-theme">([^<]*)<\/style>/.exec(page.text)[1];
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(css))).toString('base64');
  assert.ok(page.res.headers.get('content-security-policy').includes(`'sha256-${hash}'`));
});

test('an admin picks a preset in Settings; the custom colours stay when they still fit', async () => {
  const d = await makeDesk();
  const agent = await d.agentToken('planner');
  await d.call('PUT', '/api/settings/theme', { token: agent, body: { preset: 'grape', custom: { dark: { 'base-200': '#000000' } } } });
  const jar = await signIn(d, 'admin');
  let page = await send(d, 'GET', '/preferences', { jar });
  assert.match(page.text, /<button type="submit" name="preset" value="grape" class="theme-opt" aria-pressed="true">/);
  const csrf = /action="\/preferences\/theme" class="theme-form"><input type="hidden" name="csrf" value="([^"]+)"/.exec(page.text)[1];
  const done = await send(d, 'POST', '/preferences/theme', { jar, form: { csrf, preset: 'midnight' } });
  assert.equal(done.status, 303);
  const r = await d.call('GET', '/api/settings/theme', { token: agent });
  assert.equal(r.body.preset, 'midnight');
  assert.equal(r.body.custom.dark['base-200'], '#000000');
  page = await send(d, 'GET', '/preferences', { jar });
  assert.match(page.text, /value="midnight" class="theme-opt" aria-pressed="true"/);
});

test('a person who may not set models sees the theme but cannot change it', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'trainer');
  const page = await send(d, 'GET', '/preferences', { jar });
  assert.match(page.text, /<span class="theme-opt" aria-current="true">/);
  assert.equal(page.text.includes('action="/preferences/theme"'), false);
  const r = await d.call('PUT', '/api/settings/theme', { token: await d.personToken('trainer'), body: { preset: 'grape' } });
  assert.equal(r.status, 403);
});

test('red is kept for errors: a red primary or tag is refused, a stored one is ignored', async () => {
  const d = await makeDesk();
  const token = await d.personToken('admin');
  const red = await d.call('PUT', '/api/settings/theme', { token, body: { preset: 'forest', custom: { light: { primary: '#be123c' } } } });
  assert.equal(red.status, 400);
  assert.match(red.body.error, /red is kept for errors/);
  const ok = await d.call('PUT', '/api/settings/theme', { token, body: { preset: 'forest', custom: { light: { error: '#991b1b' } } } });
  assert.equal(ok.status, 200);
  assert.equal((await d.call('PUT', '/api/settings/theme', { token, body: { preset: 'rose' } })).status, 400);
  await d.db.prepare("INSERT OR REPLACE INTO settings (key, value_json, updated_at, updated_by) VALUES ('theme', ?, '2026-12-01', 'x')")
    .bind(JSON.stringify({ preset: 'rose', custom: { dark: { primary: '#e11d48', 'base-100': '#101010' } } })).run();
  const got = await d.call('GET', '/api/settings/theme', { token });
  assert.equal(got.body.preset, 'forest');
  assert.deepEqual(got.body.custom.dark, { 'base-100': '#101010' });
});

test('every preset reads in both modes: text, buttons and coloured text on each surface', async () => {
  const { PRESETS, colours, contrast } = await import('../src/theme.js');
  const pairs = [
    ['base-100', 'base-content'], ['base-200', 'base-content'], ['base-300', 'base-content'],
    ['primary', 'primary-content'], ['warning', 'warning-content'], ['success', 'success-content'], ['error', 'error-content'],
    // Coloured text and outline buttons on the surfaces: "Aprobar todo", "Te faltan", "Contestada".
    ['base-100', 'primary'], ['base-200', 'primary'], ['base-100', 'warning'], ['base-100', 'success'], ['base-100', 'error'],
  ];
  for (const preset of Object.keys(PRESETS)) {
    for (const mode of ['light', 'dark']) {
      const c = colours({ preset, custom: {} }, mode);
      for (const [bg, fg] of pairs) {
        const r = contrast(c[bg], c[fg]);
        assert.ok(r >= 4.5, `${preset} ${mode}: ${fg} on ${bg} is ${r.toFixed(2)}:1`);
      }
    }
  }
});

test('a preset with dark colours applies them in system dark mode, not only under data-theme=dark', async () => {
  const css = themeCss(parseTheme({ preset: 'midnight' }));
  const base200 = colours(parseTheme({ preset: 'midnight' }), 'dark')['base-200'];
  assert.match(css, new RegExp(`@media \\(prefers-color-scheme:dark\\)\\{:root:not\\(\\[data-theme=light\\]\\)\\{[^}]*--color-base-200:${base200};`));
  assert.ok(css.indexOf('@media') > css.indexOf(':root,[data-theme=light]'), 'the dark block comes after the light one, so it wins');
});

test('surfaces take a tint of the primary colour; a surface set by hand keeps its value', async () => {
  const { DESK_THEMES } = await import('../src/desk-theme.js');
  const { DEFAULT_SURFACES, mix } = await import('../src/theme.js');
  const { readFileSync } = await import('node:fs');
  const appCss = readFileSync(new URL('../app/src/app.css', import.meta.url), 'utf8');
  for (const mode of ['light', 'dark']) {
    for (const k of ['base-100', 'base-200', 'base-300']) {
      assert.ok(DESK_THEMES.includes(`--color-${k}:${DEFAULT_SURFACES[mode][k]};`), `desk-theme.js carries the tinted ${mode} ${k}`);
      assert.ok(appCss.includes(`--color-${k}:${DEFAULT_SURFACES[mode][k]};`), `app.css carries the tinted ${mode} ${k}`);
    }
    const seen = new Set(PRESET_IDS.map((p) => colours(parseTheme({ preset: p }), mode)['base-100']));
    assert.equal(seen.size, PRESET_IDS.length, `every preset tints ${mode} surfaces its own way`);
  }
  const fixed = parseTheme({ preset: 'ocean', custom: { light: { 'base-100': '#ffffff' } } });
  assert.equal(colours(fixed, 'light')['base-100'], '#ffffff');
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
});

test('a hue from the slider sets the primary in both modes, readable and never red', async () => {
  const { HUE_MIN, HUE_MAX, isRed } = await import('../src/theme.js');
  for (let h = HUE_MIN; h <= HUE_MAX; h += 5) {
    const t = parseTheme({ preset: 'forest', hue: h });
    for (const m of ['light', 'dark']) {
      const c = colours(t, m);
      assert.ok(contrast(c.primary, c['primary-content']) >= 4.5, `${h} ${m}`);
      assert.ok(!isRed(c.primary), `${h} ${m} is red`);
    }
  }
  assert.throws(() => parseTheme({ preset: 'forest', hue: 20 }), /hue must be a whole number/);
  assert.throws(() => parseTheme({ preset: 'forest', hue: 100.5 }), /hue must be a whole number/);
  assert.match(themeCss(parseTheme({ preset: 'forest', hue: 265 })), /:root,\[data-theme=light\]\{--color-primary:#[0-9a-f]{6};--color-primary-content:#ffffff;/);
  const d = await makeDesk();
  const agent = await d.agentToken('planner');
  const r = await d.call('PUT', '/api/settings/theme', { token: agent, body: { preset: 'ocean', hue: 200 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.hue, 200);
  assert.equal((await d.call('GET', '/api/settings/theme', { token: agent })).body.hue, 200);
});

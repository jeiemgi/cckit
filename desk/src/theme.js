// The desk's colour theme: one preset, plus any custom colours on top of it, stored per desk (desks.js):
// each desk of a deployment has its own, read and written for the caller's desk.
// A preset changes only the colours it names; everything else keeps the default look (src/desk-theme.js).
//
//   GET /api/settings/theme   {preset, custom, presets, keys, updated_at, updated_by}
//   PUT /api/settings/theme   body = {preset, hue?, custom?}; custom = {light: {key: "#rrggbb"}, dark: {...}}
//                             hue = an OKLCH hue from HUE_MIN to HUE_MAX, or null: the primary colour picked on a slider
//
// A person whose role may set models (roles.js) or an agent may set it. Every colour is #rrggbb, and a
// colour is refused when it leaves text under 4.5:1 contrast against the colour it sits on.

import { HttpError, json } from './http.js';
import { canSetModels } from './roles.js';
import { deskKey } from './desks.js';

const KEY = 'theme';
export const THEME_KEYS = [
  'base-100', 'base-200', 'base-300', 'base-content',
  'primary', 'primary-content', 'secondary', 'secondary-content', 'accent', 'accent-content',
  'info', 'info-content', 'success', 'success-content', 'warning', 'warning-content', 'error', 'error-content',
];
const MODES = ['light', 'dark'];
const HEX = /^#[0-9a-f]{6}$/i;

// The default look's colours, the ones a contrast check needs when a theme leaves them alone.
const BASE = {
  light: {
    'base-100': '#ffffff', 'base-200': '#f6f7f9', 'base-300': '#e4e7ec', 'base-content': '#16202e',
    primary: '#166534', 'primary-content': '#ffffff', secondary: '#556070', 'secondary-content': '#ffffff',
    accent: '#b45309', 'accent-content': '#ffffff', info: '#1d4ed8', 'info-content': '#ffffff',
    success: '#15803d', 'success-content': '#ffffff', warning: '#b45309', 'warning-content': '#ffffff',
    error: '#b91c1c', 'error-content': '#ffffff',
  },
  dark: {
    'base-100': '#161b22', 'base-200': '#0d1117', 'base-300': '#2a313c', 'base-content': '#e7ebf0',
    primary: '#4ade80', 'primary-content': '#052e16', secondary: '#9aa5b4', 'secondary-content': '#0d1117',
    accent: '#fbbf24', 'accent-content': '#1c1404', info: '#60a5fa', 'info-content': '#0b1b3a',
    success: '#4ade80', 'success-content': '#052e16', warning: '#fbbf24', 'warning-content': '#1c1404',
    error: '#f87171', 'error-content': '#2a0606',
  },
};

// The presets, each a light and a dark set of the colours it changes. `forest` is the default look.
export const PRESETS = {
  forest: { light: {}, dark: {} },
  ocean: {
    light: { primary: '#1d4ed8', 'primary-content': '#ffffff' },
    dark: { primary: '#60a5fa', 'primary-content': '#0b1b3a' },
  },
  grape: {
    light: { primary: '#6d28d9', 'primary-content': '#ffffff' },
    dark: { primary: '#c4b5fd', 'primary-content': '#1e1036' },
  },
  graphite: {
    light: { primary: '#27272a', 'primary-content': '#ffffff' },
    dark: { primary: '#e4e4e7', 'primary-content': '#18181b' },
  },
  // A terminal look: near-black surfaces at night, a cyan accent.
  midnight: {
    light: { primary: '#0f766e', 'primary-content': '#ffffff', 'base-200': '#f1f5f4' },
    dark: {
      primary: '#2dd4bf', 'primary-content': '#042f2e',
      'base-100': '#11161d', 'base-200': '#0b0f14', 'base-300': '#232b36', 'base-content': '#d7e0ea',
    },
  },
};
export const PRESET_IDS = Object.keys(PRESETS);

// Red means an error and nothing else (the maintainer, 2026-12-28): only `error` may be red, so a
// primary, a badge or a tag never reads as a failure. A colour is red when its hue is within 20° of
// pure red and it is saturated enough to look red rather than grey or brown-grey.
const RED_ALLOWED = new Set(['error', 'error-content']);
export function isRed(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (max === 0 || d / max < 0.35 || max < 0.25) return false;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return h <= 20 || h >= 340;
}
const redKey = (k, v) => !RED_ALLOWED.has(k) && !k.endsWith('-content') && isRed(v);
export const DEFAULT_THEME = { preset: 'forest', hue: null, custom: { light: {}, dark: {} } };

// A primary colour picked on a slider (the maintainer, 2026-12-28): an OKLCH hue at a lightness and
// chroma set per mode, so every hue keeps its text readable (white on it in light, ink on it in dark,
// 5.6:1 or more). The range leaves out the reds, which stay for errors.
export const HUE_MIN = 50;
export const HUE_MAX = 330;
const HUE_LC = { light: [0.5, 0.15, '#ffffff'], dark: [0.8, 0.13, '#0b0f14'] };
const gamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
// OKLCH to #rrggbb, lowering the chroma until the colour fits in sRGB.
export function oklchHex(L, C, h) {
  for (let c = C; c >= 0; c -= 0.005) {
    const a = c * Math.cos((h * Math.PI) / 180);
    const b = c * Math.sin((h * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const q = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * q];
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, gamma(v))) * 255).toString(16).padStart(2, '0')).join('');
  }
  return '#808080';
}
export const hueColours = (h, mode) => ({ primary: oklchHex(HUE_LC[mode][0], HUE_LC[mode][1], h), 'primary-content': HUE_LC[mode][2] });
const validHue = (h) => Number.isInteger(h) && h >= HUE_MIN && h <= HUE_MAX;

// WCAG relative luminance and contrast ratio of two #rrggbb colours.
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Surfaces take a tint of the theme's primary colour (the maintainer, 2026-12-28), so the page reads
// as the colour picked in Settings. A surface the person set by hand in custom colours keeps its value.
const TINT = {
  light: { 'base-100': 0.05, 'base-200': 0.12, 'base-300': 0.22 },
  dark: { 'base-100': 0.18, 'base-200': 0.14, 'base-300': 0.26 },
};
export const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
// The tint is a pale (light) or deep (dark) shade of the primary, so a surface changes hue, not lightness.
const SHADE = { light: ['#ffffff', 0.3], dark: ['#000000', 0.45] };
const tint = (c, mode, keep) => {
  const shade = mix(SHADE[mode][0], c.primary, SHADE[mode][1]);
  return { ...c, ...Object.fromEntries(Object.entries(TINT[mode]).filter(([k]) => !(k in keep)).map(([k, t]) => [k, mix(c[k], shade, t)])) };
};

// The full colour set a theme gives one mode: the default look, the preset, the custom colours, then the tint.
export const colours = (theme, mode) => tint({ ...BASE[mode], ...PRESETS[theme.preset]?.[mode], ...(validHue(theme.hue) ? hueColours(theme.hue, mode) : {}), ...theme.custom?.[mode] }, mode, theme.custom?.[mode] ?? {});
// The default look's tinted surfaces: src/desk-theme.js and app/src/app.css carry these values.
export const DEFAULT_SURFACES = { light: colours(DEFAULT_THEME_REF(), 'light'), dark: colours(DEFAULT_THEME_REF(), 'dark') };
function DEFAULT_THEME_REF() { return { preset: 'forest', custom: { light: {}, dark: {} } }; }

// The pairs whose text must stay readable: every `-content` on its colour, and the page text on each surface.
const PAIRS = [
  ...THEME_KEYS.filter((k) => k.endsWith('-content') && k !== 'base-content').map((k) => [k.replace(/-content$/, ''), k]),
  ['base-100', 'base-content'],
  ['base-200', 'base-content'],
];

export function parseTheme(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'the body must be an object');
  for (const k of Object.keys(data)) if (!['preset', 'hue', 'custom'].includes(k)) throw new HttpError(400, `unknown field ${k}: use preset, hue, custom`);
  const hue = data.hue ?? null;
  if (hue !== null && !validHue(hue)) throw new HttpError(400, `hue must be a whole number from ${HUE_MIN} to ${HUE_MAX}, or null`);
  const preset = data.preset ?? 'forest';
  if (!PRESET_IDS.includes(preset)) throw new HttpError(400, `preset must be one of ${PRESET_IDS.join(', ')}`);
  const raw = data.custom ?? {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'custom must be an object');
  for (const m of Object.keys(raw)) if (!MODES.includes(m)) throw new HttpError(400, `unknown mode custom.${m}: use light, dark`);
  const custom = { light: {}, dark: {} };
  for (const m of MODES) {
    const set = raw[m] ?? {};
    if (set === null || typeof set !== 'object' || Array.isArray(set)) throw new HttpError(400, `custom.${m} must be an object`);
    for (const [k, v] of Object.entries(set)) {
      if (!THEME_KEYS.includes(k)) throw new HttpError(400, `unknown colour custom.${m}.${k}: use ${THEME_KEYS.join(', ')}`);
      if (typeof v !== 'string' || !HEX.test(v)) throw new HttpError(400, `custom.${m}.${k} must be a colour like #1d4ed8`);
      if (redKey(k, v)) throw new HttpError(400, `custom.${m}.${k} is red: red is kept for errors, pick another colour`);
      custom[m][k] = v.toLowerCase();
    }
  }
  const theme = { preset, hue, custom };
  for (const m of MODES) {
    const c = colours(theme, m);
    for (const [bg, fg] of PAIRS) {
      const ratio = contrast(c[bg], c[fg]);
      if (ratio < 4.5) throw new HttpError(400, `${m}: ${fg} on ${bg} has contrast ${ratio.toFixed(2)}:1; it needs at least 4.5:1`);
    }
  }
  return theme;
}

export async function readTheme(db, desk) {
  const row = await db.prepare('SELECT value_json, updated_at, updated_by FROM settings WHERE key = ?').bind(deskKey(KEY, desk)).first();
  if (!row) return { ...DEFAULT_THEME, updated_at: null, updated_by: null };
  let stored;
  try {
    stored = JSON.parse(row.value_json);
  } catch {
    stored = {};
  }
  const preset = PRESET_IDS.includes(stored.preset) ? stored.preset : 'forest';
  // A stored red colour outside `error` (saved before the rule) is dropped, so the default shows.
  const clean = (set) => Object.fromEntries(Object.entries(set ?? {}).filter(([k, v]) => typeof v === 'string' && HEX.test(v) && !redKey(k, v)));
  return { preset, hue: validHue(stored.hue) ? stored.hue : null, custom: { light: clean(stored.custom?.light), dark: clean(stored.custom?.dark) }, updated_at: row.updated_at, updated_by: row.updated_by };
}

export async function writeTheme(db, theme, by, at, desk) {
  const key = deskKey(KEY, desk);
  const value = JSON.stringify({ preset: theme.preset, hue: theme.hue ?? null, custom: theme.custom });
  await db.batch([
    db.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET value_json = ?2, updated_at = ?3, updated_by = ?4`,
    ).bind(key, value, at, by),
    db.prepare('INSERT INTO settings_history (key, value_json, changed_at, changed_by) VALUES (?, ?, ?, ?)').bind(key, value, at, by),
  ]);
  return readTheme(db, desk);
}

// The CSS that puts a theme over the default look: only the colours it changes, nothing for the default.
export function themeCss(theme) {
  const block = (sel, mode) => {
    const set = { ...PRESETS[theme.preset]?.[mode], ...(validHue(theme.hue) ? hueColours(theme.hue, mode) : {}), ...theme.custom?.[mode] };
    // A tinted surface goes out when it differs from the default look's.
    const c = colours(theme, mode);
    for (const k of Object.keys(TINT[mode])) if (c[k] !== DEFAULT_SURFACES[mode][k]) set[k] = c[k];
    else delete set[k];
    const body = Object.entries(set).filter(([k, v]) => THEME_KEYS.includes(k) && HEX.test(v)).map(([k, v]) => `--color-${k}:${v};`).join('');
    return body ? `${sel}{${body}}` : '';
  };
  // Dark follows the system unless a page sets data-theme=light. Without the media block a preset's
  // light colours (written on :root) won over the default dark ones, and the app never sets data-theme.
  const dark = block('[data-theme=dark]', 'dark');
  const system = dark ? `@media (prefers-color-scheme:dark){${block(':root:not([data-theme=light])', 'dark')}}` : '';
  return block(':root,[data-theme=light]', 'light') + system + dark;
}

export async function handleTheme(method, request, env, who, deps, readJson) {
  if (method === 'GET') {
    const theme = await readTheme(env.DB, who.desk);
    return json({ ...theme, presets: PRESETS, keys: THEME_KEYS });
  }
  if (method === 'PUT') {
    if (!(who.type === 'agent' || (who.type === 'person' && canSetModels(who.role)))) throw new HttpError(403, 'only an admin or an agent may set the theme');
    const theme = parseTheme(await readJson(request));
    return json(await writeTheme(env.DB, theme, who.id, deps.now().toISOString(), who.desk));
  }
  throw new HttpError(405, 'method not allowed');
}

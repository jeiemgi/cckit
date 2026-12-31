// The desk's icon per theme: DESK_THEME_ICONS is a JSON object from a theme preset id (src/theme.js
// PRESETS) to an https image, or to {url, hue} where hue is the OKLCH hue that image stands for. A desk on
// a preset gets that preset's image; a desk on a slider hue gets the image whose hue is nearest, else its
// preset's. The image shows as the browser tab icon and in the desk switcher, in place of the project
// logo. Unset or unusable, the desk keeps its project favicon and logo.

const https = (u) => (typeof u === 'string' && u.startsWith('https://') && u.length <= 500 ? u : null);

export function themeIcons(env) {
  let raw;
  try { raw = JSON.parse(String(env.DESK_THEME_ICONS || '')); } catch { return []; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.entries(raw)
    .map(([key, v]) => {
      const url = https(typeof v === 'string' ? v : v?.url);
      const hue = typeof v === 'object' && Number.isFinite(v?.hue) ? ((v.hue % 360) + 360) % 360 : null;
      return url && { key, url, hue };
    })
    .filter(Boolean);
}

const gap = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

export function themeIcon(env, theme) {
  const list = themeIcons(env);
  if (!list.length || !theme) return null;
  if (Number.isFinite(theme.hue)) {
    const near = list.filter((i) => i.hue !== null).sort((a, b) => gap(a.hue, theme.hue) - gap(b.hue, theme.hue))[0];
    if (near) return near.url;
  }
  return list.find((i) => i.key === theme.preset)?.url ?? null;
}

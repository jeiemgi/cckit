// What a phone needs to put the desk on its home screen: the web app manifest and the icon. There is no
// service worker: nothing of the desk is cached on the device, so no page or API answer can be served stale.

import { copy } from './lang.js';
import { MAIN } from './desks.js';
import { readTheme } from './theme.js';
import { themeIcon } from './theme-icon.js';

export const ICON_SIZES = [180, 512];
export const MANIFEST_PATH = '/manifest.webmanifest';
export const iconPath = (size) => `/icons/icon-${size}.png`;
// The page background in daisyUI's two themes, for the browser chrome (static/theme.js switches them).
export const THEME_COLORS = { light: '#f6f7f9', dark: '#0d1117' };
const MAX_ICON_BYTES = 1024 * 1024;

const headers = (type, maxAge) => ({
  'content-type': type, 'cache-control': `public, max-age=${maxAge}`, 'x-content-type-options': 'nosniff',
});

function manifest(env) {
  const name = env.APP_NAME || copy.title;
  return {
    id: '/', start_url: '/', scope: '/', display: 'standalone',
    // Installed on a computer, the desk draws its own title bar (app.css) in the theme's colour.
    display_override: ['window-controls-overlay', 'standalone'],
    name, short_name: env.APP_SHORT_NAME || name,
    background_color: THEME_COLORS.light, theme_color: THEME_COLORS.light,
    // One square PNG set in APP_ICON_URL answers for every size.
    icons: ICON_SIZES.map((size) => ({ src: iconPath(size), sizes: `${size}x${size}`, type: 'image/png' })),
  };
}

// The deploy's own icon, fetched by the Worker so it stays on the desk's origin. Null when it is unusable.
// The main desk's theme icon (DESK_THEME_ICONS) comes first, so the installed app matches its colour.
async function ownIcon(env, deps) {
  let url = null;
  try { url = env.DB ? themeIcon(env, await readTheme(env.DB, MAIN)) : null; } catch { url = null; }
  url ||= env.APP_ICON_URL;
  if (!url?.startsWith('https://')) return null;
  try {
    const res = await deps.fetch(url);
    if (!res.ok || !(res.headers.get('content-type') || '').startsWith('image/png')) return null;
    const bytes = await res.arrayBuffer();
    return bytes.byteLength <= MAX_ICON_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

// The answer to a manifest or icon request, or null for any other path. No sign-in: a phone asks without one.
export async function serveInstall(pathname, env, deps) {
  if (pathname === MANIFEST_PATH) {
    return new Response(JSON.stringify(manifest(env)), { headers: headers('application/manifest+json', 300) });
  }
  const size = ICON_SIZES.find((s) => iconPath(s) === pathname);
  if (!size) return null;
  const bytes = (await ownIcon(env, deps)) ?? deps.icons?.[size];
  return bytes ? new Response(bytes, { headers: headers('image/png', 86400) }) : null;
}

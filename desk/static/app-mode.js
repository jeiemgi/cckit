// The app's light/dark mode, set on <html data-theme> before the page paints. The person picks Claro,
// Oscuro or Sistema in Ajustes (kept in localStorage under the key the server-rendered pages use);
// Sistema follows the device and changes with it.
(() => {
  const root = document.documentElement;
  const KEY = 'desk-theme';
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const apply = () => {
    const pick = read();
    root.dataset.theme = pick === 'light' || pick === 'dark' ? pick : media.matches ? 'dark' : 'light';
  };
  // The installed app's title bar takes the page's background, so it follows the theme.
  const bar = () => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta || !document.body) return;
    const bg = getComputedStyle(document.body).backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)') meta.setAttribute('content', bg);
  };
  const paint = () => requestAnimationFrame(() => requestAnimationFrame(bar));
  const applyAll = () => { apply(); paint(); };
  apply();
  window.addEventListener('load', paint);
  media.addEventListener('change', applyAll);
  window.addEventListener('storage', (e) => { if (e.key === KEY) applyAll(); });
  window.addEventListener('desk-mode', applyAll);
})();

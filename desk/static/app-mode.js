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
  apply();
  media.addEventListener('change', apply);
  window.addEventListener('storage', (e) => { if (e.key === KEY) apply(); });
  window.addEventListener('desk-mode', apply);
})();

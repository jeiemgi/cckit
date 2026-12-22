// The light/dark switch. The page follows the system setting until the person picks a mode; the pick is
// kept in localStorage. <html data-theme> (daisyUI's light or dark theme) is set before the page paints, so
// there is no flash.
(() => {
  const root = document.documentElement;
  const KEY = 'desk-theme';
  const stored = () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  };
  const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
  const current = () => root.dataset.theme;
  const picked = () => ['dark', 'light'].includes(stored());
  // The browser's own chrome (status bar, toolbar) takes the same colour as the page.
  const paint = (theme) => {
    root.dataset.theme = theme;
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.content = meta.dataset[theme];
  };
  paint(picked() ? stored() : systemDark() ? 'dark' : 'light');

  const label = (button) => {
    const next = current() === 'dark' ? 'light' : 'dark';
    button.textContent = button.dataset[`l${next === 'dark' ? 'Dark' : 'Light'}`] || next;
    button.setAttribute('aria-label', button.textContent);
  };
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme-toggle');
    if (!button) return;
    button.hidden = false;
    label(button);
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (picked()) return;
      paint(systemDark() ? 'dark' : 'light');
      label(button);
    });
    button.addEventListener('click', () => {
      paint(current() === 'dark' ? 'light' : 'dark');
      try {
        localStorage.setItem(KEY, root.dataset.theme);
      } catch {
        // A browser that blocks storage keeps the pick for this page only.
      }
      label(button);
    });
  });
})();

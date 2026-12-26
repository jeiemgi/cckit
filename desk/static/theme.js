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
  // The switch sits in the account menu and on the settings page, so every one of them follows.
  document.addEventListener('DOMContentLoaded', () => {
    const buttons = [...document.querySelectorAll('[data-theme-toggle]')];
    if (buttons.length === 0) return;
    const labelAll = () => buttons.forEach(label);
    for (const button of buttons) {
      button.hidden = false;
      button.addEventListener('click', () => {
        paint(current() === 'dark' ? 'light' : 'dark');
        try {
          localStorage.setItem(KEY, root.dataset.theme);
        } catch {
          // A browser that blocks storage keeps the pick for this page only.
        }
        labelAll();
      });
    }
    labelAll();
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (picked()) return;
      paint(systemDark() ? 'dark' : 'light');
      labelAll();
    });
  });

  // The desktop menu folds away; the choice is kept like the theme, and set before paint.
  const RAIL = 'desk-rail';
  try {
    if (localStorage.getItem(RAIL) === 'closed') root.dataset.rail = 'closed';
  } catch {}
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.querySelector('[data-rail-toggle]');
    if (!button) return;
    const show = () => {
      const closed = root.dataset.rail === 'closed';
      button.setAttribute('aria-expanded', String(!closed));
      const text = closed ? button.dataset.lShow : button.dataset.lHide;
      button.querySelector('.label').textContent = text;
      button.setAttribute('aria-label', text);
    };
    button.hidden = false;
    show();
    button.addEventListener('click', () => {
      if (root.dataset.rail === 'closed') delete root.dataset.rail;
      else root.dataset.rail = 'closed';
      try {
        localStorage.setItem(RAIL, root.dataset.rail ?? 'open');
      } catch {}
      show();
    });
  });
})();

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

  // A kind's note above the inbox closes once and stays closed; the list of closed ones is set before paint.
  const HINTS = 'desk-hints-closed';
  const closedHints = () => {
    try {
      return (localStorage.getItem(HINTS) || '').split(' ').filter(Boolean);
    } catch {
      return [];
    }
  };
  root.dataset.hintsOff = closedHints().join(' ');
  document.addEventListener('DOMContentLoaded', () => {
    for (const button of document.querySelectorAll('[data-hint-close]')) {
      button.hidden = false;
      button.addEventListener('click', () => {
        const hint = button.closest('[data-hint]');
        const closed = [...new Set([...closedHints(), hint.dataset.hint])];
        try {
          localStorage.setItem(HINTS, closed.join(' '));
        } catch {}
        root.dataset.hintsOff = closed.join(' ');
        hint.remove();
      });
    }
    // The phone bar's menu closes on a tap anywhere else, like a mail app's.
    document.addEventListener('click', (event) => {
      for (const menu of document.querySelectorAll('details.menu[open]')) {
        if (!menu.contains(event.target)) menu.open = false;
      }
    });
  });

  // Where the reader was, kept across pages: the window's scroll for each address (back and forward land
  // where they left), and the list's own scroll (on a wide screen the list beside a card is a page of its
  // own each time, so without this it would jump to the top on every card).
  const SCROLL = 'desk-scroll:';
  const here = () => location.pathname + location.search;
  const paneOf = () => document.querySelector('main.split>.pane');
  const paneKey = (pane) => {
    const live = pane.querySelector('[data-live][hx-get]')?.getAttribute('hx-get') ?? 'list';
    return `${SCROLL}pane:${live.replace(/([?&])current=[^&]*&?/, '$1').replace(/[?&]$/, '')}`;
  };
  const save = () => {
    try {
      sessionStorage.setItem(SCROLL + here(), String(Math.round(window.scrollY)));
      const pane = paneOf();
      if (pane && pane.scrollHeight > pane.clientHeight) sessionStorage.setItem(paneKey(pane), String(Math.round(pane.scrollTop)));
    } catch {}
  };
  addEventListener('pagehide', save);
  document.addEventListener('click', (event) => {
    if (event.target.closest?.('a[href]')) save();
  }, true);
  document.addEventListener('DOMContentLoaded', () => {
    let nav = 'navigate';
    try {
      nav = performance.getEntriesByType('navigation')[0]?.type ?? 'navigate';
    } catch {}
    try {
      const pane = paneOf();
      if (pane) {
        const top = Number(sessionStorage.getItem(paneKey(pane)));
        if (top > 0) pane.scrollTop = top;
        // The open card's row stays in sight.
        pane.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
      }
      if (nav === 'back_forward' || nav === 'reload') {
        const y = Number(sessionStorage.getItem(SCROLL + here()));
        if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
      }
    } catch {}
  });
})();

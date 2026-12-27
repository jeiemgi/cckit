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

  // The note above the inbox closes once and stays closed for every filter (so switching filters never moves
  // the list); the list of closed ones is set before paint.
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
        const closed = [...new Set([...closedHints(), 'all'])];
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
  // The menu and the list are as wide as the person drags them (desktop). Widths are kept in px and set
  // before paint; each divider is a separator: drag it, move it with the arrow keys, double click to reset.
  const WIDTHS = { rail: ['desk-rail-w', '--rail-w', 192, 352], list: ['desk-list-w', '--list-w', 288, 640] };
  for (const [key, prop] of Object.values(WIDTHS)) {
    try {
      const px = Number(localStorage.getItem(key));
      if (px > 0) root.style.setProperty(prop, `${px}px`);
    } catch {}
  }
  document.addEventListener('DOMContentLoaded', () => {
    const split = document.querySelector('main.split');
    if (!split || !window.matchMedia('(min-width: 900px)').matches) return;
    const hosts = { rail: document.querySelector('.signed-in .top'), list: split.querySelector('.pane') };
    for (const [name, [key, prop, min, max]] of Object.entries(WIDTHS)) {
      const host = hosts[name];
      if (!host) continue;
      const handle = document.createElement('div');
      handle.className = 'resizer';
      handle.tabIndex = 0;
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-orientation', 'vertical');
      handle.setAttribute('aria-label', split.dataset[name === 'rail' ? 'lResizeRail' : 'lResizeList'] || name);
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(max));
      const width = () => host.getBoundingClientRect().width;
      const set = (px, keep = true) => {
        const w = Math.round(Math.min(max, Math.max(min, px)));
        root.style.setProperty(prop, `${w}px`);
        handle.setAttribute('aria-valuenow', String(w));
        if (keep) {
          try {
            localStorage.setItem(key, String(w));
          } catch {}
        }
      };
      handle.setAttribute('aria-valuenow', String(Math.round(width())));
      handle.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        handle.classList.add('dragging');
        const start = event.clientX;
        const from = width();
        const move = (e) => set(from + e.clientX - start, false);
        const up = (e) => {
          set(from + e.clientX - start);
          handle.classList.remove('dragging');
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
      });
      handle.addEventListener('keydown', (event) => {
        const step = event.shiftKey ? 64 : 16;
        if (event.key === 'ArrowLeft') set(width() - step);
        else if (event.key === 'ArrowRight') set(width() + step);
        else return;
        event.preventDefault();
      });
      handle.addEventListener('dblclick', () => {
        root.style.removeProperty(prop);
        try {
          localStorage.removeItem(key);
        } catch {}
        handle.setAttribute('aria-valuenow', String(Math.round(width())));
      });
      handle.dataset.resize = name;
      document.body.append(handle);
    }
  });
})();

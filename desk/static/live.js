// The open desk keeps itself current. An element with [data-live] asks the desk again on a timer (hx-trigger)
// and once when the tab comes back; the desk answers 204 while nothing changed. These listeners hold a poll
// while the tab is hidden, and never let one replace something the person is using. (An htmx trigger filter
// would need eval, which the desk turns off.)
(() => {
  const MAX_ROWS = 100;
  const isLive = (el) => Boolean(el && el.hasAttribute && el.hasAttribute('data-live'));
  const rows = (el) => el.querySelectorAll('.row').length;
  // A focused field, or text already typed, anywhere inside what would be replaced.
  const inUse = (el) => {
    const active = document.activeElement;
    if (active && el.contains(active) && active.matches('input, textarea, select')) return true;
    return [...el.querySelectorAll('textarea, input[type=text], input:not([type])')].some((field) => field.value !== '');
  };

  document.addEventListener('htmx:beforeRequest', (e) => {
    const el = e.detail.elt;
    if (!isLive(el)) return;
    // Nor while the element is not on screen: on a phone the list is hidden behind an open card.
    if (document.visibilityState !== 'visible' || el.checkVisibility?.() === false) e.preventDefault();
  });

  // The card list: send the version on screen, and ask for as many rows as are shown so "Load more" rows stay.
  document.addEventListener('htmx:configRequest', (e) => {
    const list = e.detail.elt;
    if (!isLive(list) || !list.dataset.live) return;
    const shown = list.querySelector('[data-version]');
    if (shown) e.detail.headers['X-Desk-Version'] = shown.dataset.version;
    e.detail.parameters.limit = Math.min(MAX_ROWS, Math.max(Number(list.dataset.live), rows(list)));
  });

  document.addEventListener('htmx:beforeSwap', (e) => {
    const { requestConfig, target, xhr } = e.detail;
    if (!isLive(requestConfig.elt)) return;
    // A failed poll says nothing; the next one tries again.
    const failed = xhr.status >= 400;
    const moreLoaded = rows(target) > Number(requestConfig.parameters.limit ?? MAX_ROWS);
    if (failed || moreLoaded || inUse(target)) e.detail.shouldSwap = false;
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    for (const el of document.querySelectorAll('[data-live]')) el.dispatchEvent(new CustomEvent('desk-visible'));
  });
})();

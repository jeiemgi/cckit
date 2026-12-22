// Pull to refresh on the card list. On a touch screen, pulling the list down from the top of the page past
// a threshold reloads it. Text comes from data-l-* attributes on the list ([data-l-pull]); nothing runs without one, and
// with JavaScript off the page works as before (the browser's own reload still works).
(() => {
  const THRESHOLD = 70;
  const MAX = 110;
  document.addEventListener('DOMContentLoaded', () => {
    const list = document.querySelector('[data-l-pull]');
    if (!list || !('ontouchstart' in window)) return;
    const hint = document.createElement('div');
    hint.className = 'pull';
    hint.setAttribute('aria-hidden', 'true');
    list.before(hint);
    let startY = null;
    let pulled = 0;
    const reset = () => {
      startY = null;
      pulled = 0;
      hint.style.height = '0px';
      hint.classList.remove('ready');
    };
    window.addEventListener('touchstart', (e) => {
      startY = window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
    }, { passive: true });
    window.addEventListener('touchmove', (e) => {
      if (startY === null) return;
      pulled = Math.min(MAX, Math.max(0, (e.touches[0].clientY - startY) * 0.5));
      hint.style.height = `${pulled}px`;
      const ready = pulled >= THRESHOLD;
      hint.classList.toggle('ready', ready);
      hint.textContent = ready ? list.dataset.lRelease : list.dataset.lPull;
    }, { passive: true });
    window.addEventListener('touchend', () => {
      if (startY === null) return;
      if (pulled >= THRESHOLD) {
        hint.textContent = list.dataset.lRefreshing;
        window.location.reload();
        return;
      }
      reset();
    });
    window.addEventListener('touchcancel', reset);
  });
})();

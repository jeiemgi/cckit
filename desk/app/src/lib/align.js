// Keeps the persistent bands of neighbouring columns the same height on desktop: the list's head
// (title, lede, filters) and the open card's head end on one line, so their bottom borders meet.
// Each head's natural height is the sum of its rows (measured without the shared minimum, so the
// band can shrink again); the taller one sets --top-h on the shell and both stretch to it.
const WIDE = '(min-width: 64rem)';

function natural(inner) {
  if (!inner) return 0;
  const outer = inner.parentElement;
  const o = getComputedStyle(outer);
  let h = parseFloat(o.paddingTop) + parseFloat(o.paddingBottom) + parseFloat(o.borderTopWidth) + parseFloat(o.borderBottomWidth);
  for (const c of inner.children) {
    const cs = getComputedStyle(c);
    if (cs.display === 'none') continue;
    h += c.getBoundingClientRect().height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
  }
  return Math.ceil(h);
}

export function alignHeads(shell) {
  const mq = window.matchMedia(WIDE);
  const ro = new ResizeObserver(() => schedule());
  let frame = 0;
  let watched = [];

  function measure() {
    frame = 0;
    const list = shell.querySelector('.inbox .list-head > .head-in');
    const card = shell.querySelector('.read .card-head > .hero-in');
    const now = [list, card].filter(Boolean);
    if (now.length !== watched.length || now.some((el, i) => el !== watched[i])) {
      ro.disconnect();
      for (const el of now) for (const c of el.children) ro.observe(c);
      watched = now;
    }
    if (!mq.matches || !list || !card || shell.classList.contains('wide')) {
      shell.style.removeProperty('--top-h');
      return;
    }
    shell.style.setProperty('--top-h', `${Math.max(natural(list), natural(card))}px`);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure);
  }

  const mo = new MutationObserver(schedule);
  mo.observe(shell, { childList: true, subtree: true });
  mq.addEventListener('change', schedule);
  schedule();
  return () => {
    mo.disconnect();
    ro.disconnect();
    mq.removeEventListener('change', schedule);
    if (frame) cancelAnimationFrame(frame);
  };
}

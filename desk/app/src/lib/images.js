// Which of a card's images are one screen at two sizes. An agent sends no such link, so it is read from
// the images: two in a row in the same question, one shaped like a phone and the other wider.
export const ratio = (im) => (im.width > 0 && im.height > 0 ? im.width / im.height : 1);
// Up to 1200 px wide: a phone captured at 3x. Wider and tall is a long desktop page.
const isPhone = (im) => { const tall = 1 / ratio(im); return tall >= 1.3 && tall <= 2.6 && im.width < 1200; };
const isWider = (im, phone) => ratio(im) > 1 || im.width >= phone.width * 1.5;

export function isPair(a, b) {
  if ((a.item_id ?? null) !== (b.item_id ?? null)) return false;
  return (isPhone(b) && isWider(a, b)) || (isPhone(a) && isWider(b, a));
}

// What a frame adds around its image, in px: `v` above and below together, `s` left and right together.
export const FRAMES = { window: { v: 54, s: 20 }, phone: { v: 72, s: 20 }, plain: { v: 16, s: 16 } };
/** The frame an image gets: a phone, a window, or plain for a crop too small to be a screen. */
export const frameOf = (im) => (isPhone(im) ? 'phone' : im.width >= 700 ? 'window' : 'plain');

/** CSS variables that size a group so its framed images end up the same height (see .shots, .lb-group). */
export function groupVars(images) {
  const sum = (f) => images.reduce((n, im) => n + f(im, FRAMES[frameOf(im)]), 0);
  const natural = Math.max(...images.map((im) => (im.height || 640) + FRAMES[frameOf(im)].v));
  return `--sum:${sum(ratio)};--rv:${sum((im, f) => ratio(im) * f.v)}px;--s:${sum((_, f) => f.s)}px;--gaps:${images.length - 1};--natural:${natural}px`;
}
export const imageVars = (im) => `--r:${ratio(im)};--v:${FRAMES[frameOf(im)].v}px;--side:${FRAMES[frameOf(im)].s}px`;

/** The images in order, as groups of one, or of two with the desktop one first. */
export function groupImages(images) {
  const out = [];
  for (let i = 0; i < images.length; i += 1) {
    const [a, b] = [images[i], images[i + 1]];
    if (b && isPair(a, b)) {
      out.push(isPhone(b) && isWider(a, b) ? [a, b] : [b, a]);
      i += 1;
    } else out.push([a]);
  }
  return out;
}

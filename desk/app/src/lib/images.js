// Which of a card's images are one screen at two sizes. An agent sends no such link, so it is read from
// the images: two in a row in the same question, one shaped like a phone and the other wider.
export const ratio = (im) => (im.width > 0 && im.height > 0 ? im.width / im.height : 1);
// Up to 1200 px wide: a phone captured at 3x. Wider and tall is a long desktop page.
export const isPhone = (im) => { const tall = 1 / ratio(im); return tall >= 1.3 && tall <= 2.6 && im.width < 1200; };
const isWider = (im, phone) => ratio(im) > 1 || im.width >= phone.width * 1.5;

export function isPair(a, b) {
  if ((a.item_id ?? null) !== (b.item_id ?? null)) return false;
  return (isPhone(b) && isWider(a, b)) || (isPhone(a) && isWider(b, a));
}

/** CSS variables that size a group of images to one height (see .shots, .lb-group). */
export function groupVars(images) {
  const sum = images.reduce((n, im) => n + ratio(im), 0);
  const natural = Math.max(...images.map((im) => im.height || 640));
  return `--sum:${sum};--gaps:${images.length - 1};--natural:${natural}px`;
}
export const imageVars = (im) => `--r:${ratio(im)}`;

/** The images in order, as groups of one, or of two with the desktop one first. A group of two shows one
 *  image at a time, behind the size switch. */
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

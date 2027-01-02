// Desks in the app: All (`all`) lists every desk's cards, and each card names its desk there.
import { desk } from './store.svelte.js';

export const ALL = 'all';
export const onAll = () => desk.me.desk === ALL;
/** The desk a card belongs to, as the switcher lists it ({id, name, color, …}), or null. */
export const deskOf = (card) => (desk.me.desks ?? []).find((d) => d.id === (card?.desk ?? 'main')) ?? null;
// A desk's own colour, set through the CSSOM: the page's CSP refuses style attributes.
export const tint = (d) => (el) => {
  for (const [k, v] of [['--desk-c', d?.color], ['--desk-t', d?.text], ['--desk-c-dark', d?.color_dark ?? d?.color], ['--desk-t-dark', d?.text_dark ?? d?.text]]) if (v) el.style.setProperty(k, v);
};

// localStorage, or memory where the page may not use it (a card's sandboxed prototype).
const mem = new Map();
const ls = (() => { try { const s = window.localStorage; s.getItem('x'); return s; } catch { return null; } })();
export const persists = !!ls;
export const getItem = (k) => (ls ? ls.getItem(k) : mem.get(k) ?? null);
export const setItem = (k, v) => (ls ? ls.setItem(k, v) : mem.set(k, v));

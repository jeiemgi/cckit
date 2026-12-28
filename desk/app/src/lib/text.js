// The little markdown a card body uses: paragraphs and **bold**. Text is escaped first.
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const md = (s = '') => s.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>')}</p>`).join('');

const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
export function ago(iso) {
  const s = (new Date(iso) - Date.now()) / 1000;
  for (const [u, n] of [['day', 86400], ['hour', 3600], ['minute', 60]]) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return 'ahora';
}
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Where a card was asked from: the text as given, or the host of an https link. */
export function place(c) {
  const from = c.from || '';
  if (/^https:\/\//.test(from)) { try { return `${c.author} · ${new URL(from).host}`; } catch { return c.author; } }
  return from ? `${c.author} · ${from}` : c.author;
}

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

/** A local day as YYYY-MM-DD, `n` days after today. */
export function dayAfter(n, from = new Date()) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** A YYYY-MM-DD day as people read it: "mañana", "el lunes 4 de enero". */
export function dayName(day) {
  if (day === dayAfter(1)) return 'mañana';
  const [y, m, d] = day.split('-').map(Number);
  return `el ${new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(y, m - 1, d))}`;
}

// A note with one more comment on a piece of the card's text: the quoted text on a «> » line, the
// comment under it, after whatever the note already said. An agent reads it as a Markdown quote.
export const withComment = (note, quote, comment) => `${note?.trim() ? `${note.trim()}\n\n` : ''}> «${quote}»\n${comment}`;

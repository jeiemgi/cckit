// The card page's side of prototype notes. The prototype's frame runs the hosted pin script
// (static/proto-pins.js); this script keeps the notes it reports in the answer form's hidden
// `proto_notes` field, lists them under the frame, and sends the form, so a note sends itself like every
// other note. It also opens the frame full screen from the button at the top of the card.
//
// The frame is sandboxed with an opaque origin, so a message is trusted by its window: only one from the
// card's own frame is read. What it carries is the person's own note text, shown with textContent.
(() => {
  const frame = () => document.querySelector('iframe.proto[data-pins]');
  const field = () => document.getElementById('proto-notes-field');
  const list = () => document.getElementById('proto-notes-list');
  const labels = () => {
    const d = frame()?.dataset ?? {};
    return { pin: d.lPin, armed: d.lArmed, note: d.lNote, remove: d.lRemove, done: d.lDone };
  };

  const read = () => {
    try {
      const value = JSON.parse(field()?.value || '[]');
      return Array.isArray(value) ? value.map((n, i) => ({ ...n, id: String(n.id ?? `n${n.n ?? i + 1}`) })) : [];
    } catch {
      return [];
    }
  };

  let timer = null;
  function write(notes) {
    const f = field();
    if (!f) return;
    f.value = notes.length ? JSON.stringify(notes.map(({ id, page, x, y, target, note }) => ({ id, page, x, y, target, note }))) : '';
    render(notes);
    clearTimeout(timer);
    timer = setTimeout(() => f.form?.dispatchEvent(new CustomEvent('desk-send')), 300);
  }

  function tell(page) {
    frame()?.contentWindow?.postMessage({ desk: 'pins', action: 'notes', page, notes: read(), labels: labels() }, '*');
  }

  function render(notes = read()) {
    const ol = list();
    if (!ol) return;
    ol.replaceChildren();
    ol.hidden = notes.length === 0;
    const removeLabel = frame()?.dataset.lRemove ?? 'Remove';
    const pages = new Set(notes.map((n) => n.page));
    for (const note of notes) {
      const li = document.createElement('li');
      const text = document.createElement('span');
      const where = pages.size > 1 ? `${note.page} · ` : '';
      const what = note.target ? `«${note.target}» ` : '';
      text.textContent = `${where}${what}${note.note}`;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-sm btn-ghost';
      button.textContent = removeLabel;
      button.addEventListener('click', () => {
        write(read().filter((n) => n.id !== note.id));
        tell(note.page);
      });
      li.append(text, button);
      ol.append(li);
    }
  }

  window.addEventListener('message', (e) => {
    const data = e.data;
    const f = frame();
    if (!f || e.source !== f.contentWindow || !data || data.desk !== 'pins' || typeof data.page !== 'string') return;
    if (data.action === 'hello') return tell(data.page);
    if (!field()) return;
    if (data.action === 'set' && data.note && typeof data.note === 'object') {
      const n = data.note;
      const note = { id: String(n.id), page: data.page, x: Number(n.x), y: Number(n.y), target: String(n.target ?? '').slice(0, 120), note: String(n.note ?? '').slice(0, 1000) };
      const notes = read();
      const at = notes.findIndex((x) => x.id === note.id);
      // "Done" repeats what the note's own change already sent: nothing new, nothing to send.
      if (at >= 0 && notes[at].note === note.note && notes[at].x === note.x && notes[at].y === note.y) return;
      if (at >= 0) notes[at] = note;
      else notes.push(note);
      write(notes);
    } else if (data.action === 'remove') {
      write(read().filter((x) => x.id !== String(data.id)));
    }
  });

  // Full screen: the frame fills the window, with a button to come back. Without this script the
  // button is a link that opens the prototype in a new tab.
  function setFull(on) {
    const wrap = document.querySelector('.proto-wrap');
    if (!wrap) return false;
    wrap.classList.toggle('proto-full', on);
    document.documentElement.classList.toggle('proto-open-full', on);
    if (on) wrap.querySelector('.proto-close')?.focus();
    return true;
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-proto-expand]') && setFull(true)) e.preventDefault();
    else if (e.target.closest?.('.proto-close')) setFull(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.querySelector('.proto-full')) setFull(false);
  });

  const start = () => render();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  document.addEventListener('htmx:afterSwap', () => {
    render();
    tell('');
  });
})();

// Pins notes on a prototype page. The prototype host serves this file at /_desk/pins.js and adds it to every
// HTML file of a prototype, so an agent writes nothing for it. It runs only inside the card's frame: the card
// page (static/proto-notes.js) keeps the notes and puts them in the answer, which sends itself.
//
// Messages, both ways through postMessage. From here: {desk: 'pins', action: 'hello' | 'set' | 'remove', ...}.
// From the card page: {desk: 'pins', action: 'notes', page, notes, labels}. The frame has an opaque origin, so
// the card page checks the sender's window, not its origin; this script checks that a message came from its
// parent. No HTML strings: text goes in with textContent.
(() => {
  if (window.parent === window) return;
  const PREFIX = /^\/[0-9a-f-]{36}\//;
  const page = location.pathname.replace(PREFIX, '') || 'index.html';
  const MAX_NOTE = 1000;
  let labels = { pin: 'Annotate', armed: 'Click where the note goes', note: 'Note', remove: 'Remove', done: 'Done' };
  let notes = [];
  let armed = false;
  let open = null;

  const make = (tag, css, text) => {
    const node = document.createElement(tag);
    if (css) node.style.cssText = css;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const send = (message) => window.parent.postMessage({ desk: 'pins', page, ...message }, '*');
  const FONT = 'font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;';
  const layer = make('div', 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646;');
  const button = make('button', `${FONT}position:fixed;right:16px;bottom:16px;z-index:2147483647;min-height:40px;padding:0 16px;border:0;border-radius:999px;background:#111827;color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.25);cursor:pointer;`);
  button.type = 'button';
  button.dataset.deskPins = 'toggle';

  const size = () => ({
    w: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0, 1),
    h: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0, 1),
  });
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const targetText = (el) => {
    const text = (el?.closest('button,a,label,h1,h2,h3,h4,li,td,th,p') ?? el)?.textContent ?? '';
    return text.replace(/\s+/g, ' ').trim().slice(0, 120) || el?.tagName?.toLowerCase() || '';
  };

  function setArmed(on) {
    armed = on;
    button.textContent = on ? labels.armed : labels.pin;
    button.setAttribute('aria-pressed', String(on));
    document.documentElement.style.cursor = on ? 'crosshair' : '';
  }

  function closeBox() {
    open?.box.remove();
    open = null;
  }

  function openBox(note, pinEl) {
    closeBox();
    const box = make('div', `${FONT}position:absolute;width:240px;padding:10px;border-radius:10px;background:#fff;color:#111827;box-shadow:0 4px 18px rgba(0,0,0,.25);`);
    box.dataset.deskPins = 'box';
    const { w } = size();
    const left = Math.min(note.x * w + 16, w - 256);
    box.style.left = `${Math.max(8, left)}px`;
    box.style.top = `${note.y * size().h + 16}px`;
    const label = make('label', 'display:block;font-weight:600;margin-bottom:4px;', `${labels.note} ${note.n}`);
    const area = make('textarea', `${FONT}display:block;width:100%;box-sizing:border-box;min-height:72px;padding:6px;border:1px solid #d1d5db;border-radius:6px;resize:vertical;color:#111827;background:#fff;`);
    area.maxLength = MAX_NOTE;
    area.value = note.note ?? '';
    const id = `desk-pin-${note.id}`;
    area.id = id;
    label.htmlFor = id;
    const row = make('div', 'display:flex;gap:8px;justify-content:flex-end;margin-top:8px;');
    const remove = make('button', `${FONT}min-height:36px;padding:0 12px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#b91c1c;cursor:pointer;`, labels.remove);
    const done = make('button', `${FONT}min-height:36px;padding:0 12px;border:0;border-radius:8px;background:#111827;color:#fff;cursor:pointer;`, labels.done);
    remove.type = 'button';
    done.type = 'button';
    const save = () => {
      note.note = area.value.trim();
      if (note.note) send({ action: 'set', note: { id: note.id, x: note.x, y: note.y, target: note.target, note: note.note } });
    };
    area.addEventListener('change', save);
    done.addEventListener('click', () => {
      save();
      if (!note.note) dropNote(note);
      closeBox();
    });
    remove.addEventListener('click', () => {
      dropNote(note);
      closeBox();
    });
    row.append(remove, done);
    box.append(label, area, row);
    layer.append(box);
    open = { box, note, pinEl };
    area.focus();
  }

  function dropNote(note) {
    notes = notes.filter((n) => n !== note);
    send({ action: 'remove', id: note.id });
    draw();
  }

  function draw() {
    for (const pin of layer.querySelectorAll('[data-desk-pins="pin"]')) pin.remove();
    const { w, h } = size();
    notes.forEach((note, i) => {
      note.n = i + 1;
      const pin = make('button', `${FONT}position:absolute;width:28px;height:28px;margin:-14px 0 0 -14px;border:2px solid #fff;border-radius:50%;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;box-shadow:0 1px 6px rgba(0,0,0,.35);`, String(note.n));
      pin.type = 'button';
      pin.dataset.deskPins = 'pin';
      pin.style.left = `${note.x * w}px`;
      pin.style.top = `${note.y * h}px`;
      pin.setAttribute('aria-label', `${labels.note} ${note.n}: ${note.note ?? ''}`);
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        openBox(note, pin);
      });
      layer.append(pin);
    });
  }

  // While armed, the next click anywhere on the page places a pin instead of doing what the page would do.
  document.addEventListener(
    'click',
    (e) => {
      if (!armed || e.target.closest?.('[data-desk-pins]')) return;
      e.preventDefault();
      e.stopPropagation();
      const { w, h } = size();
      const note = {
        id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        x: clamp((e.clientX + window.scrollX) / w),
        y: clamp((e.clientY + window.scrollY) / h),
        target: targetText(e.target),
        note: '',
      };
      notes.push(note);
      setArmed(false);
      draw();
      openBox(note);
    },
    true,
  );
  button.addEventListener('click', () => setArmed(!armed));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (armed) setArmed(false);
    closeBox();
  });
  window.addEventListener('resize', draw);

  window.addEventListener('message', (e) => {
    const data = e.data;
    if (e.source !== window.parent || !data || data.desk !== 'pins' || data.action !== 'notes') return;
    if (data.labels && typeof data.labels === 'object') labels = { ...labels, ...data.labels };
    const mine = Array.isArray(data.notes) ? data.notes.filter((n) => n && n.page === page) : [];
    notes = mine.map((n) => ({ id: String(n.id ?? `${n.n}`), x: Number(n.x) || 0, y: Number(n.y) || 0, target: String(n.target ?? ''), note: String(n.note ?? '') }));
    setArmed(armed);
    if (!open) draw();
  });

  const start = () => {
    document.documentElement.append(layer);
    document.body.append(button);
    setArmed(false);
    send({ action: 'hello' });
  };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();

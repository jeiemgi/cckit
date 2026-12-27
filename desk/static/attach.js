// The answer form's images: picked and pasted ones add up in the one file field, and each can be removed.
// Without this script the field works as a plain file field. The desk checks every file again.

(() => {
  const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const chosen = new WeakMap(); // file input -> the files it holds

  const partsOf = (form) => {
    const box = form?.querySelector('[data-attach]');
    return box ? { box, input: box.querySelector('input[type=file]') } : null;
  };

  const show = ({ box, input }) => {
    const list = box.querySelector('.picked');
    list.textContent = '';
    for (const file of chosen.get(input) ?? []) {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = file.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = box.dataset.lRemove;
      remove.addEventListener('click', () => hold({ box, input }, chosen.get(input).filter((f) => f !== file)));
      item.append(name, remove);
      list.append(item);
    }
  };

  // Makes `files` what the field sends.
  const hold = (parts, files, message = '') => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(file);
    parts.input.files = data.files;
    chosen.set(parts.input, files);
    parts.box.querySelector('[data-attach-status]').textContent = message;
    show(parts);
  };

  const add = (parts, files) => {
    const d = parts.box.dataset;
    const kept = [...(chosen.get(parts.input) ?? [])];
    let message = '';
    for (const file of files) {
      if (!TYPES.includes(file.type)) message = d.lType;
      else if (file.size > Number(d.maxBytes)) message = d.lBig;
      else if (kept.length >= Number(d.max)) message = d.lMany;
      else kept.push(file);
    }
    hold(parts, kept, message);
  };

  document.addEventListener('change', (e) => {
    if (!e.target.matches?.('[data-attach] input[type=file]')) return;
    add(partsOf(e.target.closest('form')), [...e.target.files]);
  });

  document.addEventListener('paste', (e) => {
    if (!e.target.matches?.('textarea')) return;
    const parts = partsOf(e.target.closest('form'));
    const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!parts || images.length === 0) return;
    // Text copied together with a picture still goes into the note.
    if (!e.clipboardData.getData('text/plain')) e.preventDefault();
    add(parts, images);
  });

  // Removing a mark swaps the whole answers section: carry the half-written answer over to the new form.
  let draft = null;
  document.addEventListener('htmx:beforeSwap', (e) => {
    if (!e.detail.requestConfig.elt.matches?.('form.withdraw') || !e.detail.shouldSwap) return;
    const form = document.querySelector('form.answer-form');
    const parts = partsOf(form);
    if (!parts) return;
    draft = {
      note: form.querySelector('textarea').value,
      choice: form.querySelector('input[name=choice]:checked')?.value,
      items: [...form.querySelectorAll('input[name^="item."]:checked')].map((r) => [r.name, r.value]),
      files: chosen.get(parts.input) ?? [],
    };
  });
  document.addEventListener('htmx:afterSwap', () => {
    const form = document.querySelector('form.answer-form');
    const parts = partsOf(form);
    if (!draft || !parts) return;
    form.querySelector('textarea').value = draft.note;
    for (const radio of form.querySelectorAll('input[name=choice]')) radio.checked = radio.value === draft.choice;
    for (const [name, value] of draft.items) {
      for (const radio of form.querySelectorAll('input[type=radio]')) if (radio.name === name && radio.value === value) radio.checked = true;
    }
    hold(parts, draft.files);
    draft = null;
  });

  // Nothing is sent by a change. A section's button sends that section alone: every other field goes as it was
  // last sent (the page renders the last answer, so its values at load are the last sent). "Send all" sends
  // everything as it is on screen.
  const snapshots = new WeakMap();
  const valuesOf = (form) => {
    const out = new Map();
    for (const el of form.elements) {
      if (!el.name || el.type === 'file' || el.type === 'submit' || el.type === 'button') continue;
      if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) {
        if (!out.has(el.name)) out.set(el.name, null);
        continue;
      }
      out.set(el.name, el.value);
    }
    return out;
  };
  const snapshot = (form) => {
    if (!snapshots.has(form)) snapshots.set(form, valuesOf(form));
    return snapshots.get(form);
  };
  const ready = () => {
    for (const form of document.querySelectorAll?.('form.answer-form') ?? []) snapshot(form);
    for (const b of document.querySelectorAll?.('[data-send-section]') ?? []) b.hidden = false;
  };
  ready();
  document.addEventListener('htmx:afterSwap', ready);

  const sectionOf = (el) => el.closest?.('li[data-section]');
  const markDirty = (e) => {
    const form = e.target.closest?.('form.answer-form');
    if (!form) return;
    const row = sectionOf(e.target);
    if (row) {
      row.dataset.dirty = '1';
      const status = row.querySelector('.section-status');
      if (status) status.dataset.unsent = form.dataset.lUnsent ?? '';
    } else form.dataset.dirty = '1';
  };
  document.addEventListener('input', markDirty);
  document.addEventListener('change', markDirty);
  // Leaving the card with something not sent asks first: nothing goes on its own any more.
  globalThis.addEventListener?.('beforeunload', (e) => {
    if (document.querySelector('form.answer-form[data-dirty], form.answer-form li[data-dirty]')) e.preventDefault();
  });

  let sending = null;
  // A section sent with marks redraws the answers section (so the marks are not sent twice): the other rows'
  // unsent choices and notes are put back after the redraw.
  let carry = null;
  document.addEventListener('htmx:afterSwap', () => {
    if (!carry) return;
    const values = carry;
    carry = null;
    const form = document.querySelector('form.answer-form');
    if (!form) return;
    const sent = snapshot(form);
    for (const el of form.elements) {
      if (!el.name || el.name === 'marks' || el.name === 'csrf' || el.name === 'version' || el.type === 'file' || el.type === 'submit' || el.type === 'button' || el.type === 'hidden') continue;
      if (!values.has(el.name)) continue;
      const value = values.get(el.name);
      if (el.type === 'radio' || el.type === 'checkbox') el.checked = value !== null && el.value === value;
      else el.value = value ?? '';
      if ((sent.get(el.name) ?? null) !== (values.get(el.name) ?? null)) {
        const row = sectionOf(el);
        if (row) row.dataset.dirty = '1';
        if (el.tagName === 'TEXTAREA' && el.value) el.closest('details')?.setAttribute('open', '');
      }
    }
  });
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('[data-send-section]');
    if (button) {
      sending = sectionOf(button);
      button.closest('form')?.dispatchEvent(new CustomEvent('desk-send'));
      return;
    }
    if (e.target.closest?.('[data-send-all]')) sending = 'all';
  });
  document.addEventListener('htmx:configRequest', (e) => {
    const form = e.detail.elt;
    if (!form?.matches?.('form.answer-form')) return;
    const data = e.detail.formData ?? e.detail.parameters;
    const sent = snapshot(form);
    const now = valuesOf(form);
    if (sending && sending !== 'all') {
      // One section: its own fields as on screen, everything else as last sent. Marks go as they are on screen,
      // so a mark drawn on a row's image is never dropped; pictures wait for "Send all".
      const own = new Set([...sending.querySelectorAll('[name]')].map((el) => el.name));
      for (const [name, value] of sent) {
        if (own.has(name)) continue;
        data.delete(name);
        if (value !== null) data.set(name, value);
      }
      for (const name of now.keys()) if (!own.has(name) && !sent.has(name)) data.delete(name);
      data.delete('images');
      data.set('marks', now.get('marks') ?? '');
      if (now.get('marks')) carry = now;
      data.delete('send_all');
      for (const name of own) sent.set(name, now.get(name) ?? null);
      delete sending.dataset.dirty;
    } else {
      data.set('send_all', '1');
      snapshots.set(form, now);
      delete form.dataset.dirty;
      for (const row of form.querySelectorAll('li[data-dirty]')) delete row.dataset.dirty;
    }
    sending = null;
  });
})();

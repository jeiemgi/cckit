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
    // A pasted picture fires no change: ask the form to send itself.
    e.target.closest('form')?.dispatchEvent?.(new CustomEvent('desk-send'));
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

  // A final decision (li[data-final]) is sent only by its own button. A change inside it does not send the form,
  // and a send started elsewhere carries the final row as it was last sent, not as it is on screen.
  for (const b of document.querySelectorAll?.('[data-send-decision]') ?? []) b.hidden = false;
  let deciding = null;
  document.addEventListener('change', (e) => {
    if (e.target.closest?.('li[data-final]') && e.target.closest('form.answer-form')) e.stopPropagation();
  }, true);
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('[data-send-decision]');
    if (!button) return;
    deciding = button.closest('li[data-final]');
    button.closest('form')?.dispatchEvent(new CustomEvent('desk-send'));
  });
  document.addEventListener('htmx:configRequest', (e) => {
    const form = e.detail.elt;
    if (!form?.matches?.('form.answer-form')) return;
    const data = e.detail.formData ?? e.detail.parameters;
    for (const row of form.querySelectorAll('li[data-final]')) {
      const id = row.id.replace(/^section-/, '');
      if (row === deciding) {
        row.dataset.sentChoice = data.get(`item.${id}`) ?? '';
        row.dataset.sentNote = data.get(`item_note.${id}`) ?? '';
        continue;
      }
      data.delete(`item.${id}`);
      if (row.dataset.sentChoice) data.set(`item.${id}`, row.dataset.sentChoice);
      data.set(`item_note.${id}`, row.dataset.sentNote ?? '');
    }
    deciding = null;
  });
})();

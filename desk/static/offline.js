// For a phone that loses its connection, and for an app the system can close at any moment: a half-written
// answer (note, choice, item choices and item notes) is kept in localStorage until the desk stores it, and a banner says when there
// is no connection. Attached images and marks on images are not kept. Without this script nothing changes.

(() => {
  const PREFIX = 'desk-draft:';
  const FORM = 'form.answer-form';
  const keyOf = (form) => PREFIX + form.getAttribute('action');
  // A browser that blocks storage simply keeps no draft.
  const storage = (act) => {
    try {
      return act(window.localStorage);
    } catch {
      return null;
    }
  };

  const save = (form) => {
    const note = form.querySelector('textarea[name=note]')?.value ?? '';
    const choice = form.querySelector('input[name=choice]:checked')?.value ?? '';
    const items = Object.fromEntries([...form.querySelectorAll('input[name^="item."]:checked')].map((r) => [r.name, r.value]));
    const notes = Object.fromEntries([...form.querySelectorAll('textarea[name^="item_note."]')].filter((t) => t.value).map((t) => [t.name, t.value]));
    const kept = note || choice || Object.keys(items).length || Object.keys(notes).length;
    storage((s) => (kept ? s.setItem(keyOf(form), JSON.stringify({ note, choice, items, notes })) : s.removeItem(keyOf(form))));
  };

  // Never over something already in the form.
  const restore = () => {
    for (const form of document.querySelectorAll(FORM)) {
      const draft = storage((s) => JSON.parse(s.getItem(keyOf(form))));
      if (!draft) continue;
      const note = form.querySelector('textarea[name=note]');
      if (note && !note.value) note.value = draft.note;
      for (const [name, value] of Object.entries(draft.notes ?? {})) {
        const field = [...form.querySelectorAll('textarea')].find((t) => t.name === name);
        if (!field || field.value) continue;
        field.value = value;
        field.closest('details')?.setAttribute('open', '');
      }
      for (const [name, value] of Object.entries(draft.items ?? {})) {
        const radios = [...form.querySelectorAll('input[type=radio]')].filter((r) => r.name === name);
        if (radios.some((r) => r.checked)) continue;
        for (const radio of radios) radio.checked = radio.value === value;
      }
      if (form.querySelector('input[name=choice]:checked')) continue;
      for (const radio of form.querySelectorAll('input[name=choice]')) radio.checked = radio.value === draft.choice;
    }
  };

  const banner = (offline) => {
    const el = document.getElementById('offline');
    if (el) el.hidden = !offline;
  };

  for (const type of ['input', 'change']) {
    document.addEventListener(type, (e) => {
      const form = e.target.closest?.(FORM);
      if (form) save(form);
    });
  }

  document.addEventListener('htmx:beforeOnLoad', (e) => {
    banner(false);
    const form = e.detail.requestConfig.elt;
    // 200 or 204: stored. A refusal (stale card, expired session) keeps the draft.
    if (form.matches?.(FORM) && (e.detail.xhr.status === 200 || e.detail.xhr.status === 204)) {
      storage((s) => s.removeItem(keyOf(form)));
    }
  });
  document.addEventListener('htmx:sendError', () => banner(true));
  document.addEventListener('htmx:afterSwap', restore);

  document.addEventListener('submit', (e) => {
    if (e.target.getAttribute('action') !== '/logout') return;
    storage((s) => Object.keys(s).filter((k) => k.startsWith(PREFIX)).forEach((k) => s.removeItem(k)));
  });

  // Offline, a link would swap this screen for the browser's error page, so it stays put.
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('a[href]');
    if (!navigator.onLine && link && !link.target && link.origin === window.location.origin) {
      e.preventDefault();
      banner(true);
    }
  });

  window.addEventListener('offline', () => banner(true));
  window.addEventListener('online', () => banner(false));
  document.addEventListener('DOMContentLoaded', () => {
    restore();
    banner(!navigator.onLine);
  });
})();

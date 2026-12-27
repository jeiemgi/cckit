// The step-by-step review of an open card: what is asked first, then one row per screen, then a review of
// every answer before "Send all". Nothing is removed from the page: each step hides the parts of the other
// steps (data-step-off), so without this script the whole card reads top to bottom. Choices and notes are
// kept and sent by attach.js exactly as before; this file only decides what shows.
(() => {
  const OFF = 'data-step-off';
  let step = 0;

  const labelOf = (li) => li.querySelector('.item-label')?.textContent.trim().replace(/^\d+\s*/, '') ?? '';
  const chosenOf = (li) => li.querySelector('.segments input:checked')?.value ?? null;
  const key = (form) => `desk-step:${form.dataset.card}`;

  function setup() {
    const form = document.getElementById('answer-form');
    const answers = document.getElementById('answers');
    if (!form || !answers || !answers.contains(form)) return;
    const sections = [...form.querySelectorAll('li[data-section]')];
    if (sections.length === 0) return;
    const column = answers.parentElement;
    const hero = column.querySelector(':scope > .hero');
    const t = form.dataset;

    // Clear what an earlier setup added (htmx may have swapped the card in place).
    column.querySelectorAll('[data-step-ui]').forEach((el) => el.remove());
    column.querySelectorAll(`[${OFF}]`).forEach((el) => el.removeAttribute(OFF));

    // The parts of each kind of step.
    const intro = [...column.children].filter((el) => el !== hero && el !== answers && el.id !== 'feedback' && !el.hasAttribute('data-live'));
    const beforeForm = [];
    for (const el of answers.children) {
      if (el === form) break;
      beforeForm.push(el);
    }
    const list = form.querySelector('ul.sections');
    const reviewParts = [...form.children].filter((el) => el !== list && el.id !== 'feedback' && !(el.tagName === 'INPUT' && el.type === 'hidden') && !el.matches('p.meta:first-child'));
    const sendAll = form.querySelector('.send-all');
    const more = answers.querySelector(':scope > details.card-more');
    const total = sections.length + 2;

    // What is asked: the questions in order, under the card's text.
    const questions = document.createElement('div');
    questions.setAttribute('data-step-ui', '');
    questions.innerHTML = `<h2></h2><ol class="step-list"></ol>`;
    questions.querySelector('h2').textContent = t.lQuestions;
    for (const li of sections) {
      const item = document.createElement('li');
      item.textContent = labelOf(li);
      questions.querySelector('ol').append(item);
    }
    answers.insertBefore(questions, answers.firstChild);

    // The review: each row's answer, with a way back to it.
    const review = document.createElement('div');
    review.setAttribute('data-step-ui', '');
    review.innerHTML = `<h2></h2><ul class="step-review"></ul>`;
    review.querySelector('h2').textContent = t.lReview;
    form.insertBefore(review, list.nextSibling);

    // Progress at the top, Back and Next at the bottom.
    const progress = document.createElement('nav');
    progress.className = 'steps-progress';
    progress.setAttribute('data-step-ui', '');
    progress.setAttribute('aria-label', t.lSteps);
    const names = [t.lIntro, ...sections.map(labelOf), t.lReview];
    names.forEach((name, n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.go = String(n);
      b.setAttribute('aria-label', t.lOf.replace('{n}', n + 1).replace('{m}', total).replace('{label}', name));
      progress.append(b);
    });
    const count = document.createElement('p');
    count.className = 'step-count';
    count.setAttribute('data-step-ui', '');
    count.setAttribute('aria-live', 'polite');
    (hero ?? column).append(progress, count);

    const bar = document.createElement('div');
    bar.className = 'steps-bar';
    bar.setAttribute('data-step-ui', '');
    bar.innerHTML = '<div class="steps-in"><button type="button" class="btn" data-step-back></button><button type="button" class="btn btn-primary" data-step-next></button></div>';
    bar.querySelector('[data-step-back]').textContent = t.lBack;
    column.append(bar);

    column.classList.add('stepped');

    function show(n, { scroll = true } = {}) {
      step = Math.max(0, Math.min(total - 1, n));
      sessionStorage.setItem(key(form), String(step));
      const isIntro = step === 0;
      const isReview = step === total - 1;
      const toggle = (el, on) => (on ? el.removeAttribute(OFF) : el.setAttribute(OFF, ''));
      intro.forEach((el) => toggle(el, isIntro));
      beforeForm.forEach((el) => toggle(el, isIntro));
      toggle(questions, isIntro);
      sections.forEach((li, i) => toggle(li, step === i + 1));
      reviewParts.forEach((el) => toggle(el, isReview));
      toggle(review, isReview);
      if (more) toggle(more, isReview);
      if (sendAll) toggle(sendAll, isReview);
      toggle(bar, !isReview);
      // On the review "Send all" is the action; Back sits in the list's place at the top.
      if (isReview) {
        const ul = review.querySelector('ul');
        ul.replaceChildren(...sections.map((li, i) => {
          const row = document.createElement('li');
          row.innerHTML = '<div class="q"><b></b><span></span></div><button type="button" class="btn btn-sm"></button>';
          row.querySelector('b').textContent = labelOf(li);
          row.querySelector('span').textContent = chosenOf(li) ?? t.lNone;
          const change = row.querySelector('button');
          change.textContent = t.lChange;
          change.dataset.go = String(i + 1);
          return row;
        }));
      }
      bar.querySelector('[data-step-back]').hidden = isIntro;
      const next = bar.querySelector('[data-step-next]');
      next.textContent = isIntro ? t.lStart : t.lNext;
      progress.querySelectorAll('button').forEach((b, i) => {
        b.classList.toggle('done', i < step);
        if (i === step) b.setAttribute('aria-current', 'step');
        else b.removeAttribute('aria-current');
      });
      count.textContent = t.lOf.replace('{n}', step + 1).replace('{m}', total).replace('{label}', names[step]);
      if (scroll) window.scrollTo({ top: 0, behavior: 'instant' });
    }

    column.onclick = (event) => {
      const go = event.target.closest('[data-go]');
      if (go && column.contains(go)) return show(Number(go.dataset.go));
      if (event.target.closest('[data-step-next]')) return show(step + 1);
      if (event.target.closest('[data-step-back]')) return show(step - 1);
    };

    const kept = Number(sessionStorage.getItem(key(form)));
    show(Number.isInteger(kept) ? kept : 0, { scroll: false });
  }

  document.addEventListener('DOMContentLoaded', setup);
  // A card swapped in by htmx (another card, or this one redrawn after an answer) sets up again.
  document.addEventListener('htmx:afterSettle', (event) => {
    const target = event.detail?.target;
    if (target && (target.id === 'answers' || target.classList?.contains('detail') || target.querySelector?.('#answer-form'))) setup();
  });
})();

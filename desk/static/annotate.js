// Draws points and boxes on the images of a card. No dependencies, no build, no HTML strings: every piece of
// text goes in with textContent. Without this script the answer form still saves; it just carries no marks.
//
// Each <figure data-annotate="<hidden field id>"> gets a Point and a Box tool, a note field per mark, and
// keeps the hidden field's value in step with the marks on every change.

import { MAX_MARKS, MAX_NOTE, boxFrom, isBigEnough, moveMark, serializeMarks, toFraction } from './annotate-core.js';

const states = new WeakMap();
const drawings = new Set();

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const fill = (template, n) => String(template ?? '').replace('{n}', String(n));
const pct = (v) => `${(v * 100).toFixed(3)}%`;

function sync(fieldId) {
  const field = document.getElementById(fieldId);
  if (!field) return;
  const all = [];
  for (const figure of document.querySelectorAll('figure[data-annotate]')) {
    if (figure.dataset.annotate !== fieldId) continue;
    const state = states.get(figure);
    if (state) for (const m of state.marks) all.push({ ...m, imageId: figure.dataset.imageId });
  }
  field.value = serializeMarks(all);
}

function setup(figure) {
  const d = figure.dataset;
  const stage = figure.querySelector('.stage');
  const layer = figure.querySelector('.layer');
  if (!stage || !layer || !document.getElementById(d.annotate)) return;
  figure.dataset.ready = 'true';

  const state = { marks: [], tool: null, selected: null, drawing: null };
  states.set(figure, state);

  const tools = make('div', 'tools');
  const buttons = {};
  for (const kind of ['point', 'box']) {
    const button = make('button', '', d[kind === 'point' ? 'lPoint' : 'lBox']);
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      state.tool = state.tool === kind ? null : kind;
      for (const [k, b] of Object.entries(buttons)) b.setAttribute('aria-pressed', String(state.tool === k));
      stage.classList.toggle('armed', state.tool !== null);
    });
    buttons[kind] = button;
    tools.append(button);
  }
  const hint = make('p', 'meta', d.lHint);
  const notes = make('ol', 'notes');
  figure.insertBefore(hint, stage);
  figure.insertBefore(tools, stage);
  figure.append(notes);

  const rect = () => layer.getBoundingClientRect();
  const changed = () => sync(d.annotate);

  const place = (mark) => {
    mark.el.style.left = pct(mark.x);
    mark.el.style.top = pct(mark.y);
    if (mark.kind === 'box') {
      mark.el.style.width = pct(mark.w);
      mark.el.style.height = pct(mark.h);
    }
  };

  const select = (mark) => {
    state.selected = mark;
    for (const m of state.marks) m.el.classList.toggle('selected', m === mark);
  };

  const renumber = () => {
    state.marks.forEach((m, i) => {
      const n = i + 1;
      m.el.textContent = String(n);
      m.el.setAttribute('aria-label', `${fill(d.lLabel, n)}. ${d.lMove}`);
      m.input.setAttribute('aria-label', fill(d.lNote, n));
      m.removeButton.textContent = fill(d.lRemove, n);
    });
  };

  const remove = (mark) => {
    const at = state.marks.indexOf(mark);
    if (at < 0) return;
    state.marks.splice(at, 1);
    mark.el.remove();
    mark.item.remove();
    if (state.selected === mark) state.selected = null;
    renumber();
    changed();
    const next = state.marks[Math.min(at, state.marks.length - 1)];
    if (next) next.el.focus();
    else buttons.point.focus();
  };

  const startDrag = (mark, event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    select(mark);
    mark.el.focus();
    mark.el.setPointerCapture(event.pointerId);
    const from = toFraction(event.clientX, event.clientY, rect());
    const origin = { ...mark };
    const move = (e) => {
      const now = toFraction(e.clientX, e.clientY, rect());
      Object.assign(mark, moveMark(origin, now.x - from.x, now.y - from.y));
      place(mark);
    };
    const end = () => {
      mark.el.removeEventListener('pointermove', move);
      mark.el.removeEventListener('pointerup', end);
      mark.el.removeEventListener('pointercancel', end);
      changed();
    };
    mark.el.addEventListener('pointermove', move);
    mark.el.addEventListener('pointerup', end);
    mark.el.addEventListener('pointercancel', end);
  };

  const add = (spec) => {
    if (state.marks.length >= MAX_MARKS) return;
    const mark = { ...spec, note: '' };
    mark.el = make('div', `mark ${mark.kind}`);
    mark.el.tabIndex = 0;
    mark.el.setAttribute('role', 'group');
    mark.item = make('li');
    mark.input = make('input');
    mark.input.type = 'text';
    mark.input.maxLength = MAX_NOTE;
    mark.input.placeholder = d.lPlaceholder;
    mark.removeButton = make('button');
    mark.removeButton.type = 'button';
    mark.removeButton.className = 'remove';
    mark.item.append(mark.input, mark.removeButton);
    state.marks.push(mark);
    layer.append(mark.el);
    notes.append(mark.item);
    place(mark);

    mark.el.addEventListener('pointerdown', (e) => startDrag(mark, e));
    mark.el.addEventListener('focus', () => select(mark));
    mark.el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.05 : 0.01;
      const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        remove(mark);
      } else if (Object.hasOwn(arrows, e.key)) {
        e.preventDefault();
        Object.assign(mark, moveMark(mark, ...arrows[e.key]));
        place(mark);
        changed();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        mark.input.focus();
      }
    });
    mark.input.addEventListener('input', () => {
      mark.note = mark.input.value;
      changed();
    });
    mark.input.addEventListener('focus', () => select(mark));
    mark.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.preventDefault(); // Enter in a note must not send the answer
    });
    mark.removeButton.addEventListener('click', () => remove(mark));
    renumber();
    select(mark);
    changed();
    return mark;
  };

  const cancelDrawing = () => {
    if (!state.drawing) return;
    state.drawing.draft?.remove();
    drawings.delete(cancelDrawing);
    state.drawing = null;
  };

  layer.addEventListener('pointerdown', (e) => {
    if (!state.tool || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    layer.setPointerCapture(e.pointerId);
    const start = toFraction(e.clientX, e.clientY, rect());
    const draft = state.tool === 'box' ? make('div', 'mark box draft') : null;
    if (draft) layer.append(draft);
    state.drawing = { tool: state.tool, start, draft };
    drawings.add(cancelDrawing);
  });
  layer.addEventListener('pointermove', (e) => {
    const drawing = state.drawing;
    if (!drawing?.draft) return;
    const box = boxFrom(drawing.start, toFraction(e.clientX, e.clientY, rect()));
    Object.assign(drawing.draft.style, { left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h) });
  });
  layer.addEventListener('pointerup', (e) => {
    const drawing = state.drawing;
    if (!drawing) return;
    const end = toFraction(e.clientX, e.clientY, rect());
    cancelDrawing();
    if (drawing.tool === 'point') {
      add({ kind: 'point', x: drawing.start.x, y: drawing.start.y });
    } else {
      const box = boxFrom(drawing.start, end);
      if (isBigEnough(box)) add({ kind: 'box', ...box });
    }
  });
  layer.addEventListener('pointercancel', cancelDrawing);
}

export function init(root = document) {
  for (const figure of root.querySelectorAll('figure[data-annotate]:not([data-ready])')) setup(figure);
}

if (typeof document !== 'undefined') {
  // Escape drops a box that is still being drawn.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') for (const cancel of [...drawings]) cancel();
  });
  // The answer form sends itself on a change. A mark's note is written in its figure, which can sit outside the
  // form: when that note is done (change), ask the form to send, so the mark goes with its note.
  document.addEventListener('change', (e) => {
    const figure = e.target.closest?.('figure[data-annotate]');
    if (!figure) return;
    const field = document.getElementById(figure.dataset.annotate);
    const form = field?.form;
    if (form && !form.contains(e.target)) form.dispatchEvent(new CustomEvent('desk-send'));
  });
  // The answers section is swapped after a save; the new figures need their tools.
  document.addEventListener('htmx:afterSwap', () => init());
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init());
  else init();
}


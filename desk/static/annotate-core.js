// The arithmetic behind the annotate script, kept free of the DOM so Node can test it.
// A mark is {kind: 'point' | 'box', x, y, w?, h?, note, imageId}; x, y, w, h are fractions of the image.

export const MAX_MARKS = 50;
export const MAX_NOTE = 1000;
// A drag smaller than this (1% of the image on a side) is a slip of the finger, not a box.
export const MIN_BOX = 0.01;

export const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

// A pointer position on screen as fractions of the image's on-screen rectangle, kept inside the image.
export function toFraction(clientX, clientY, rect) {
  if (!(rect.width > 0) || !(rect.height > 0)) return { x: 0, y: 0 };
  return { x: clamp01((clientX - rect.left) / rect.width), y: clamp01((clientY - rect.top) / rect.height) };
}

// The box between two corner positions, whichever way the person dragged.
export function boxFrom(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export const isBigEnough = (box, min = MIN_BOX) => box.w >= min && box.h >= min;

// The mark moved by (dx, dy), held inside the image: a box keeps its size and stops at the edge.
export function moveMark(mark, dx, dy) {
  const w = mark.kind === 'box' ? mark.w : 0;
  const h = mark.kind === 'box' ? mark.h : 0;
  const x = Math.min(1 - w, Math.max(0, mark.x + dx));
  const y = Math.min(1 - h, Math.max(0, mark.y + dy));
  return { ...mark, x, y };
}

const round = (v) => Math.round(v * 1e6) / 1e6;

// The value of the hidden `marks` field: JSON the desk accepts, or '' when there is nothing to send.
export function serializeMarks(marks) {
  const list = marks.slice(0, MAX_MARKS).map((m) => {
    const out = { image_id: m.imageId, kind: m.kind, x: round(clamp01(m.x)), y: round(clamp01(m.y)) };
    if (m.kind === 'box') {
      out.w = round(Math.min(m.w, 1 - out.x));
      out.h = round(Math.min(m.h, 1 - out.y));
    }
    out.note = String(m.note ?? '').trim().slice(0, MAX_NOTE);
    return out;
  });
  return list.length ? JSON.stringify(list) : '';
}

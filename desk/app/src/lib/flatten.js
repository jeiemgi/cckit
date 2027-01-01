// Draws a person's marks and notes into a copy of an image they attached, so the image that is sent
// says by itself what they pointed at: numbered points and boxes on the picture (the shapes the desk
// draws on a card's own images, src/marks.js) and, under it, each mark's note and the note for the
// whole image. The answer an agent reads keeps its format: an attached image.
const MAX_BYTES = 5 * 1024 * 1024; // the desk's limit for one image
const RED = '#e00000';

/** Text in lines no wider than `width`, keeping the person's own line breaks; a word too long is cut. */
export function wrapLines(text, width, measure) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (let word of para.split(/\s+/).filter(Boolean)) {
      while (measure(word) > width && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && measure(word.slice(0, n)) > width) n -= 1;
        if (line) { out.push(line); line = ''; }
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next) > width) { out.push(line); line = word; } else line = next;
    }
    out.push(line);
  }
  return out;
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no se pudo dibujar la imagen'))), type, quality));

// PNG while it fits the desk's limit; else JPEG, smaller each time until it fits.
async function encode(canvas) {
  let blob = await toBlob(canvas, 'image/png');
  let from = canvas;
  for (let i = 0; blob.size > MAX_BYTES && i < 6; i += 1) {
    if (i > 0) {
      const small = document.createElement('canvas');
      small.width = Math.round(from.width * 0.8);
      small.height = Math.round(from.height * 0.8);
      small.getContext('2d').drawImage(from, 0, 0, small.width, small.height);
      from = small;
    }
    blob = await toBlob(from, 'image/jpeg', 0.9);
  }
  return blob;
}

/** A copy of `source` (a File) with `marks` ([{kind, x, y, w, h, note}], fractions of the image) and `note` drawn in. */
export async function flatten(source, marks, note) {
  const image = await createImageBitmap(source);
  const W = image.width, H = image.height;
  const r = Math.max(10, Math.round(Math.min(W, H) * 0.02));
  const size = Math.max(16, Math.round(W * 0.018));
  const pad = size;
  const font = `${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const canvas = document.createElement('canvas');
  let g = canvas.getContext('2d');
  g.font = font;
  const measure = (t) => g.measureText(t).width;
  const lines = [
    ...marks.flatMap((m, i) => (m.note ? wrapLines(`${i + 1}. ${m.note}`, W - 2 * pad, measure) : [])),
    ...(note ? wrapLines(`Nota: ${note}`, W - 2 * pad, measure) : []),
  ];
  const lineHeight = Math.round(size * 1.45);
  const legend = lines.length ? lines.length * lineHeight + 2 * pad : 0;
  canvas.width = W;
  canvas.height = H + legend; // sizing the canvas resets its state
  g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H + legend);
  g.drawImage(image, 0, 0);
  image.close?.();

  const number = (n, x, y) => {
    g.font = `700 ${Math.round(r * 1.3)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = Math.max(2, r / 4);
    g.strokeStyle = '#ffffff';
    g.strokeText(String(n), x, y);
    g.fillStyle = RED;
    g.fillText(String(n), x, y);
  };
  marks.forEach((m, i) => {
    g.lineWidth = Math.max(2, r / 5);
    g.strokeStyle = RED;
    g.fillStyle = RED;
    if (m.kind === 'box') {
      const [x, y, w, h] = [m.x * W, m.y * H, m.w * W, m.h * H];
      g.globalAlpha = 0.12; g.fillRect(x, y, w, h);
      g.globalAlpha = 1; g.strokeRect(x, y, w, h);
      number(i + 1, x + r, y + r);
    } else {
      const [x, y] = [m.x * W, m.y * H];
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      g.globalAlpha = 0.25; g.fill();
      g.globalAlpha = 1; g.stroke();
      number(i + 1, x, y);
    }
  });
  if (legend) {
    g.font = font;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillStyle = '#18181b';
    lines.forEach((line, i) => g.fillText(line, pad, H + pad + i * lineHeight));
  }
  const blob = await encode(canvas);
  const base = (source.name || 'imagen').replace(/\.[a-z0-9]+$/i, '');
  return new File([blob], `${base}-marcada.${blob.type === 'image/png' ? 'png' : 'jpg'}`, { type: blob.type });
}

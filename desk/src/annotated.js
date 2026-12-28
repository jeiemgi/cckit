// Rows a person answered by marking or noting one of their images, without choosing an option
// (the maintainer, 2026-12-28: "anotar imagenes deberia contar como respuesta"). Such a row counts as
// answered, so it stops asking, but it is feedback, never an approval: an agent reads it as a note
// and finds no choice for it.

/** image id -> the row it belongs to. An image that names no row belongs to the only row, if one. */
export function imageRows(images, itemIds) {
  const out = new Map();
  for (const im of images ?? []) {
    const row = im.item_id && itemIds.includes(im.item_id) ? im.item_id : itemIds.length === 1 ? itemIds[0] : null;
    if (row) out.set(im.id, row);
  }
  return out;
}

/** The row ids an answer put a mark (not taken back) or an image note on, in row order. */
export function annotatedRows({ marks = [], imageNotes = {} }, rows, itemIds) {
  const hit = new Set();
  for (const m of marks) if (rows.has(m.image_id)) hit.add(rows.get(m.image_id));
  for (const [id, note] of Object.entries(imageNotes ?? {})) if (note && rows.has(id)) hit.add(rows.get(id));
  return itemIds.filter((id) => hit.has(id));
}

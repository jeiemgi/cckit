// Which answers an agent has read. A thread waits for an answer with a background command that ends
// after two hours; an answer given after that reaches nobody unless something asks for it. These
// reads let the desk list the answers no agent has read yet (GET /api/answers/unread).

// Records that an agent read every answer of the card it was shown. First read wins.
export async function markRead(db, cardId, who, now) {
  if (who?.type !== 'agent') return;
  await db
    .prepare(
      `INSERT OR IGNORE INTO answer_reads (answer_id, read_at, read_by)
         SELECT id, ?2, ?3 FROM answers WHERE card_id = ?1`,
    )
    .bind(cardId, now, who.name)
    .run();
}

export async function readsByCard(db, cardId) {
  const { results } = await db
    .prepare(
      `SELECT r.answer_id, r.read_at FROM answer_reads r JOIN answers a ON a.id = r.answer_id WHERE a.card_id = ?`,
    )
    .bind(cardId)
    .all();
  return new Map(results.map((r) => [r.answer_id, r.read_at]));
}

// GET /api/answers/unread: answers no agent has read, oldest first, with where the card came from.
// Reading this list marks nothing.
export async function listUnread(db, origin, desk = 'main') {
  const { results } = await db
    .prepare(
      `SELECT a.id AS answer_id, a.created_at AS answered_at, c.id AS card_id, c.title, c.status,
              c.requested_from, c.origin, c.author
         FROM answers a
         JOIN cards c ON c.id = a.card_id
         LEFT JOIN answer_reads r ON r.answer_id = a.id
        WHERE r.answer_id IS NULL AND c.desk_id = ?
        ORDER BY a.created_at, a.rowid
        LIMIT 200`,
    )
    .bind(desk)
    .all();
  return { answers: results.map((r) => ({ ...r, url: `${origin}/cards/${r.card_id}` })) };
}

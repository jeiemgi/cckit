-- When an agent first read each answer (GET /api/cards/:id or the wait route with an agent token).
-- answers are append-only, so the read lives beside them. Answers given before this table existed
-- count as read: they were relayed by hand when the table was added.
CREATE TABLE answer_reads (
  answer_id TEXT PRIMARY KEY REFERENCES answers (id),
  read_at TEXT NOT NULL,
  read_by TEXT NOT NULL
);

INSERT INTO answer_reads (answer_id, read_at, read_by)
  SELECT id, created_at, 'before-reads' FROM answers;

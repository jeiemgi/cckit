-- Images on cards, and the marks an answer puts on them.

ALTER TABLE cards ADD COLUMN keep_as_example INTEGER NOT NULL DEFAULT 0;

-- The bytes live in R2 under r2_key; this row says what they are. The cron deletes the object and the
-- row after 90 days unless the card is kept as a judge example.
CREATE TABLE images (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards (id),
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE INDEX images_card ON images (card_id, created_at);
CREATE INDEX images_created ON images (created_at);

-- Append-only, like answers. image_id has no foreign key on purpose: the marks outlive an expired image.
-- x, y, w, h are fractions of the image width and height; w and h are NULL for a point.
CREATE TABLE answer_marks (
  answer_id TEXT NOT NULL REFERENCES answers (id),
  image_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('point', 'box')),
  x REAL NOT NULL,
  y REAL NOT NULL,
  w REAL,
  h REAL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (answer_id, image_id, n)
);

CREATE TRIGGER answer_marks_no_update BEFORE UPDATE ON answer_marks
BEGIN
  SELECT RAISE(ABORT, 'answer marks are append-only: update refused');
END;

CREATE TRIGGER answer_marks_no_delete BEFORE DELETE ON answer_marks
BEGIN
  SELECT RAISE(ABORT, 'answer marks are append-only: delete refused');
END;

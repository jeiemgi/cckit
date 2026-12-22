-- Images a person attaches to an answer. The bytes live in R2 under answers/<answer_id>/<n>.<ext>; the row
-- says what they are. Append-only like answers, and the 90-day image expiry does not touch them.
CREATE TABLE answer_images (
  answer_id TEXT NOT NULL REFERENCES answers (id),
  n INTEGER NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (answer_id, n)
);

CREATE TRIGGER answer_images_no_update BEFORE UPDATE ON answer_images
BEGIN
  SELECT RAISE(ABORT, 'answer images are append-only: update refused');
END;

CREATE TRIGGER answer_images_no_delete BEFORE DELETE ON answer_images
BEGIN
  SELECT RAISE(ABORT, 'answer images are append-only: delete refused');
END;

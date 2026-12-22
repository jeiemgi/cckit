-- A mark the person who placed it took back after sending. answer_marks stays append-only; a withdrawn mark
-- is hidden from the card page, the API and the marked image, and this row records who withdrew it and when.
CREATE TABLE withdrawn_marks (
  answer_id    TEXT NOT NULL REFERENCES answers(id),
  image_id     TEXT NOT NULL,
  n            INTEGER NOT NULL,
  withdrawn_by TEXT NOT NULL,
  withdrawn_at TEXT NOT NULL,
  PRIMARY KEY (answer_id, image_id, n)
);

CREATE TRIGGER withdrawn_marks_no_update BEFORE UPDATE ON withdrawn_marks
BEGIN
  SELECT RAISE(ABORT, 'withdrawn marks are append-only: update refused');
END;

CREATE TRIGGER withdrawn_marks_no_delete BEFORE DELETE ON withdrawn_marks
BEGIN
  SELECT RAISE(ABORT, 'withdrawn marks are append-only: delete refused');
END;

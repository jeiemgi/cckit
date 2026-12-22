-- Editing a card: the version a card is at, what the earlier versions said, and the version each answer read.
-- 0006 is taken by another branch.
ALTER TABLE cards ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

-- One row for every version before the current one: the content of that version, then the note, author and
-- time of the edit that replaced it.
CREATE TABLE card_versions (
  card_id TEXT NOT NULL REFERENCES cards (id),
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL,
  options_json TEXT NOT NULL,
  links_json TEXT NOT NULL,
  note TEXT NOT NULL,
  edited_by TEXT NOT NULL,
  edited_at TEXT NOT NULL,
  PRIMARY KEY (card_id, version)
);

-- NULL on answers stored before this migration.
ALTER TABLE answers ADD COLUMN card_version INTEGER;

-- An edit can land between reading a card and storing the answer to it. The insert then aborts, and with it
-- the whole answer batch.
CREATE TRIGGER answers_current_version BEFORE INSERT ON answers
WHEN NEW.card_version IS NOT NULL AND NEW.card_version <> (SELECT version FROM cards WHERE id = NEW.card_id)
BEGIN
  SELECT RAISE(ABORT, 'card changed');
END;

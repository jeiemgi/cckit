-- A person puts a card off until a day: it leaves their Pendientes and comes back by itself that day.
-- Append-only, like answers: the newest row per card and person wins, and a row with no date brings the
-- card back early. A postponement is not an answer and the agent never reads it as one.
CREATE TABLE card_postponements (
  card_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  until TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX card_postponements_card ON card_postponements (card_id, person_id);

CREATE TRIGGER card_postponements_no_update BEFORE UPDATE ON card_postponements
BEGIN
  SELECT RAISE(ABORT, 'postponements are append-only: update refused');
END;

CREATE TRIGGER card_postponements_no_delete BEFORE DELETE ON card_postponements
BEGIN
  SELECT RAISE(ABORT, 'postponements are append-only: delete refused');
END;

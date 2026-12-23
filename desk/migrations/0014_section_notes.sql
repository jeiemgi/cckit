-- A long card is answered section by section: a note per item, and what the person saved so far.
-- {item_id: note} for the items the person wrote a note on.
ALTER TABLE answers ADD COLUMN item_notes_json TEXT NOT NULL DEFAULT '{}';

-- What a person saved on a card before sending: one row per card and person, replaced on each save and
-- deleted when the answer is stored. It is not an answer: no agent sees it and no notice is sent.
CREATE TABLE answer_progress (
  card_id TEXT NOT NULL REFERENCES cards(id),
  person_id TEXT NOT NULL,
  choice TEXT,
  choices_json TEXT NOT NULL DEFAULT '{}',
  item_notes_json TEXT NOT NULL DEFAULT '{}',
  note TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (card_id, person_id)
);

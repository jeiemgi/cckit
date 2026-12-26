-- Notes a person pins on a card's prototype (see src/proto-notes.js). Each answer carries the whole
-- current list, like its other notes: a later answer replaces it.
ALTER TABLE answers ADD COLUMN proto_notes_json TEXT;

-- Answering from a chat: a chat app signed in with a person's account (0010_oauth.sql) drafts an answer;
-- the person confirms it on the desk with their own session, and only then is it an answer.
-- The role the person had when they approved the app, so the app can list the cards they may answer.
-- The page still checks the session's own role when the person confirms.
ALTER TABLE oauth_codes ADD COLUMN person_role TEXT;
ALTER TABLE oauth_grants ADD COLUMN person_role TEXT;

-- The chat app that drafted an answer the person confirmed; null for an answer given on the desk.
ALTER TABLE answers ADD COLUMN drafted_by TEXT;

CREATE TABLE answer_drafts (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id),
  grant_id TEXT NOT NULL,
  drafted_by TEXT NOT NULL,
  person_id TEXT NOT NULL,
  card_version INTEGER NOT NULL DEFAULT 1, -- the version of the card the app read; a later edit voids the draft
  choice TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  confirmed_at TEXT,
  discarded_at TEXT,
  answer_id TEXT
);
CREATE INDEX answer_drafts_card ON answer_drafts (card_id, created_at);

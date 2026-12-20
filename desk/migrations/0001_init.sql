-- Review desk schema. Times are ISO 8601 UTC strings; ids are UUIDs.

CREATE TABLE laps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  created_by TEXT NOT NULL
);

CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('plan_draft', 'judge_label', 'trace_note', 'kit_change')),
  title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '[]',
  links_json TEXT NOT NULL DEFAULT '[]',
  lap_id TEXT REFERENCES laps (id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'closed')),
  callback_url TEXT,
  created_by_kind TEXT NOT NULL CHECK (created_by_kind IN ('agent', 'person')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_at TEXT,
  closed_by TEXT
);

CREATE INDEX cards_status_kind ON cards (status, kind);

-- Append-only: the two triggers below leave no update or delete path.
CREATE TABLE answers (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards (id),
  choice TEXT,
  note TEXT,
  marks_json TEXT,
  answered_by TEXT NOT NULL,
  answered_by_role TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX answers_card ON answers (card_id, created_at);

CREATE TRIGGER answers_no_update BEFORE UPDATE ON answers
BEGIN
  SELECT RAISE(ABORT, 'answers are append-only: update refused');
END;

CREATE TRIGGER answers_no_delete BEFORE DELETE ON answers
BEGIN
  SELECT RAISE(ABORT, 'answers are append-only: delete refused');
END;

CREATE TABLE notices (
  id TEXT PRIMARY KEY,
  answer_id TEXT NOT NULL REFERENCES answers (id),
  card_id TEXT NOT NULL REFERENCES cards (id),
  url TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_status INTEGER,
  last_error TEXT,
  next_attempt_at TEXT,
  delivered_at TEXT
);

CREATE INDEX notices_due ON notices (delivered_at, next_attempt_at);

CREATE TABLE agent_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_sha256 TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

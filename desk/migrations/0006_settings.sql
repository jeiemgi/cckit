-- Settings a person sets on the desk and agents read. One row per key; every change is also kept in
-- settings_history, which is append-only, so who set which value when is never lost.
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

CREATE TABLE settings_history (
  key        TEXT NOT NULL,
  value_json TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  changed_by TEXT NOT NULL
);

CREATE TRIGGER settings_history_no_update BEFORE UPDATE ON settings_history
BEGIN
  SELECT RAISE(ABORT, 'settings history is append-only: update refused');
END;

CREATE TRIGGER settings_history_no_delete BEFORE DELETE ON settings_history
BEGIN
  SELECT RAISE(ABORT, 'settings history is append-only: delete refused');
END;

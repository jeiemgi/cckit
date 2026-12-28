-- Desks: one deployment serves several organizations. The list of desks is the deployment's DESKS var;
-- `main` always exists and holds every card and agent token made before this migration, so existing
-- tokens and links keep working. Nothing here removes or rewrites a row: it only adds columns and a table.
ALTER TABLE cards ADD COLUMN desk_id TEXT NOT NULL DEFAULT 'main';
CREATE INDEX cards_desk ON cards (desk_id, status, created_at);

-- An agent token acts on its own desk only.
ALTER TABLE agent_tokens ADD COLUMN desk_id TEXT NOT NULL DEFAULT 'main';

-- Who may use a desk besides superadmins (every desk) and everyone with a role (`main`).
CREATE TABLE desk_members (
  desk_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  added_at TEXT NOT NULL,
  added_by TEXT NOT NULL,
  PRIMARY KEY (desk_id, person_id)
);

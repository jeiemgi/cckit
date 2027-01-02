-- More desks for an agent token: a token acts on its own desk (agent_tokens.desk_id) and, when it
-- names one in the X-Desk header, on any desk listed here for it. Lets one shared token post to a
-- client's own desk without a second secret. Only adds a table.
CREATE TABLE agent_token_desks (
  token_id TEXT NOT NULL,
  desk_id TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (token_id, desk_id)
);

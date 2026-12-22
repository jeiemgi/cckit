-- MCP sign-in (OAuth 2.1 with PKCE). A client registers itself; a person with a desk role approves it once;
-- the client then holds an access token that acts as an agent named after the client, never as the person.
-- Only SHA-256 hashes of codes and tokens are stored.
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_codes (
  code_sha256 TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id),
  person_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

-- One row per approval. Refreshing rotates both hashes in place, so an old refresh token stops working.
CREATE TABLE oauth_grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id),
  person_id TEXT NOT NULL,
  access_sha256 TEXT NOT NULL UNIQUE,
  access_expires_at TEXT NOT NULL,
  refresh_sha256 TEXT NOT NULL UNIQUE,
  refresh_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX oauth_grants_person ON oauth_grants (person_id, created_at);

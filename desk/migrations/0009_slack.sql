-- Answering cards from Slack (see README, Slack). Only on a desk with SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET;
-- the tables stay empty otherwise.

-- Whether an agent is blocked until the card is answered (set at create, or when an agent waits on it), and
-- whether the asker marked the decision as one that cannot be undone. Slack shows an irreversible card only
-- as a link to the desk.
ALTER TABLE cards ADD COLUMN blocking INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN irreversible INTEGER NOT NULL DEFAULT 0;

-- Where an answer was given: 'desk' (the page or the API) or 'slack', and the Slack user who gave it.
ALTER TABLE answers ADD COLUMN answered_via TEXT NOT NULL DEFAULT 'desk';
ALTER TABLE answers ADD COLUMN slack_user_id TEXT;

-- A Slack user linked to a desk person. role is the person's role at their last desk sign-in; refreshed_at is
-- when that was. A link not refreshed for 30 days answers nothing until the person signs in again.
CREATE TABLE slack_links (
  slack_user_id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  role TEXT NOT NULL,
  linked_at TEXT NOT NULL,
  refreshed_at TEXT NOT NULL
);

CREATE INDEX slack_links_person ON slack_links (person_id);

-- One-time link tokens sent to a Slack user by direct message. Only the SHA-256 of a token is stored.
CREATE TABLE slack_link_tokens (
  token_sha256 TEXT PRIMARY KEY,
  slack_user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

-- The invitation to link, sent once to each Slack user in SLACK_INVITE_USER_IDS.
CREATE TABLE slack_invites (
  slack_user_id TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL
);

-- One Slack message per card and recipient. state is what the message last showed; a message whose state
-- differs from the card's is updated in place, never sent again.
CREATE TABLE slack_messages (
  card_id TEXT NOT NULL REFERENCES cards (id),
  slack_user_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  ts TEXT NOT NULL,
  state TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (card_id, slack_user_id)
);

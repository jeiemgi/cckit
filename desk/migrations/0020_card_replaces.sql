-- A newer proposal names the card it replaces (`replaces`); the older card is closed and points at it
-- (`replaced_by`), so one topic has one live card.
ALTER TABLE cards ADD COLUMN replaces TEXT;
ALTER TABLE cards ADD COLUMN replaced_by TEXT;

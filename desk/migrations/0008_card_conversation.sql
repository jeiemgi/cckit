-- The conversation a card came from (a chat thread, a coding session), as the asking agent names it. The desk
-- groups cards by conversation_id and shows conversation_title; it reads neither for anything else.
ALTER TABLE cards ADD COLUMN conversation_id TEXT;
ALTER TABLE cards ADD COLUMN conversation_title TEXT;
CREATE INDEX cards_conversation ON cards (conversation_id, created_at);

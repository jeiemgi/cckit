-- An image may belong to one row (item) of its card: the card page draws it in that row's section, between
-- the row's text and its choice. NULL: the image belongs to the whole card.
ALTER TABLE images ADD COLUMN item_id TEXT;

-- What an agent calls itself on a card, kept for display only. cards.author is now set by the desk
-- from the token's name and the model, so it reads the same on every card of one token. Only adds a column.
ALTER TABLE cards ADD COLUMN author_note TEXT;

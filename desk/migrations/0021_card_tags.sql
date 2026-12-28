-- Short labels on a card (JSON list of strings): the agent sets them when it creates the card, the
-- person adds or removes them. Their colours live in settings under `tag_colors`.
ALTER TABLE cards ADD COLUMN tags_json TEXT;

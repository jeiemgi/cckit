-- A card can ask one choice per item. The items belong to the card's content, so each replaced version keeps
-- its own; the choices belong to the answer.
ALTER TABLE cards ADD COLUMN items_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE cards ADD COLUMN items_required INTEGER NOT NULL DEFAULT 0;
ALTER TABLE card_versions ADD COLUMN items_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE card_versions ADD COLUMN items_required INTEGER NOT NULL DEFAULT 0;
-- {item_id: option} for the items the person chose.
ALTER TABLE answers ADD COLUMN choices_json TEXT NOT NULL DEFAULT '{}';

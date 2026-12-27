-- What an agent says about each of a card's options: {label: {detail, pros, cons}}. Rows keep theirs in
-- items_json (item.option_details). NULL when no option has any.
ALTER TABLE cards ADD COLUMN option_details_json TEXT;
ALTER TABLE card_versions ADD COLUMN option_details_json TEXT;

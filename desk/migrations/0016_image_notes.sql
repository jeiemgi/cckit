-- A note on one image of the card, written beside that image: {image_id: note} for the images the person
-- wrote a note on. On the answer, and on the progress a person saves before sending.
ALTER TABLE answers ADD COLUMN image_notes_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE answer_progress ADD COLUMN image_notes_json TEXT NOT NULL DEFAULT '{}';

-- Who asked, with which model, and where the request was made. All three are what the creator says.
ALTER TABLE cards ADD COLUMN model TEXT;
ALTER TABLE cards ADD COLUMN requested_from TEXT;
ALTER TABLE cards ADD COLUMN author TEXT;

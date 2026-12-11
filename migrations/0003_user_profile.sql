-- Google profile fields for the signed-in header (name and picture).
-- Existing rows keep NULL until the next sign-in stores them.
ALTER TABLE users ADD COLUMN name TEXT;
ALTER TABLE users ADD COLUMN picture TEXT;

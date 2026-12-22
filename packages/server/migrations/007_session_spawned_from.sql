-- The session this one is a spinoff of (started for one task of that session)
ALTER TABLE sessions ADD COLUMN spawned_from TEXT;

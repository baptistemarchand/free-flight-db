-- SHA-256 of the flight's fixes (time, position, altitudes: see trackKey in src/lib/flight-id.ts).
-- This is what refuses re-uploads, now that `id` is random and says nothing about the
-- content. UNIQUE so that two racing uploads of one flight can't both win.
--
-- NULL for the flights uploaded before this migration, until workers/migrate-ids has
-- handled them. SQLite treats NULLs as distinct, so the index allows any number of them.
ALTER TABLE flights ADD COLUMN track_hash TEXT;
CREATE UNIQUE INDEX idx_flights_track_hash ON flights(track_hash);

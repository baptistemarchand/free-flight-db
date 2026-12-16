-- The downloadable zip of the whole database: one row, written by scripts/dump.ts once the
-- zip is on R2. No row means that nothing has been published yet, and the site shows no link.
CREATE TABLE IF NOT EXISTS dump (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  key                 TEXT NOT NULL,     -- R2 key, e.g. dumps/open-igc-database-2026-12-16.zip
  created_at          INTEGER NOT NULL,  -- epoch seconds, when its flights were read from D1
  flight_count        INTEGER NOT NULL,
  size_bytes          INTEGER NOT NULL,  -- of the zip
  uncompressed_bytes  INTEGER NOT NULL   -- of the flights once back to .igc
);

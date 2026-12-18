-- "Passes through" on /browse: the 1 km grid squares each track crosses (src/lib/grid.ts).
-- A search names one square, so it is a single seek on the primary key: no blur at the edge,
-- and the cost is the number of flights that cross that square.
--
-- WITHOUT ROWID with (cell, flight_id) as the key: one B-tree, so one stored row and one
-- billed write per square. No foreign key to flights: ON DELETE CASCADE would need a second
-- index on flight_id, which doubles the table's size and writes. Squares of a deleted flight
-- are invisible anyway, since a search joins flights; a removal request deletes them by their
-- key (`backfill-cells.ts --forget`), before the file goes.
--
-- Written by workers/processor and scripts/backfill-cells.ts only, from the fixes of the
-- stored file, which never changes. Changing the grid (size or formula) means rebuilding
-- the table.
CREATE TABLE IF NOT EXISTS flight_cells (
  cell INTEGER NOT NULL,
  flight_id TEXT NOT NULL,
  PRIMARY KEY (cell, flight_id)
) WITHOUT ROWID;

-- How many squares the flight has in flight_cells, NULL until they are written. It is how the
-- backfill finds the flights still missing theirs, since there is no index on flight_id.
-- Not in FLIGHT_COLUMNS, so the API doesn't expose it.
ALTER TABLE flights ADD COLUMN cell_count INTEGER;

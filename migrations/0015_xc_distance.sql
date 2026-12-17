-- Distance (km) and type of the route that gives the XContest score, from the same
-- igc-xc-score solve as score_xcontest (migration 0008): points = km × the route's
-- multiplier, minus a closing penalty. For a triangle the distance was its perimeter;
-- 0017 takes the closing gap off, as XContest does.
-- Same lifecycle as the scores: NULL until workers/processor has handled the flight,
-- and for suspicious flights. Existing rows are filled by scripts/backfill-xc-score.ts.
--
-- route_xcontest holds our own codes (ROUTE_CODES in scripts/lib/xcscore.ts), never the
-- library's display names, so a rename upstream can't change stored values. NULL with a
-- distance of 0 means no flight was detected in the track.
ALTER TABLE flights ADD COLUMN distance_xcontest REAL;
ALTER TABLE flights ADD COLUMN route_xcontest TEXT;

-- Same (col, id) shape as 0004 and 0008: /browse sorts by distance stop at the LIMIT,
-- /stats finds the longest one with a seek, and the backfill's `IS NULL` target set is a
-- range on it.
CREATE INDEX idx_flights_distance_xcontest_id ON flights(distance_xcontest, id);

-- Longest XContest distance for /stats, an id joined at read time like the other records.
ALTER TABLE stats ADD COLUMN best_distance_id TEXT;

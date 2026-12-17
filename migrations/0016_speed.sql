-- Average speed (km/h) over the whole flight: the XContest route distance (0015) divided by the
-- flight duration, climbs included. Stored rather than derived only so that /browse can sort by it
-- with an index: an ORDER BY on the expression would scan and sort the whole table.
--
-- Same lifecycle as distance_xcontest, which it follows: NULL until workers/processor has handled
-- the flight, and for suspicious flights. Written by SQL from the two columns (processor and
-- scripts/backfill-xc-score.ts), never computed client-side, so a client can't claim a value.
ALTER TABLE flights ADD COLUMN speed_xcontest REAL;

-- Both inputs are already in D1, so existing rows need no re-read of the files. A distance of 0
-- (no flight detected) gives 0.
UPDATE flights
   SET speed_xcontest = ROUND(distance_xcontest / (duration_s / 3600.0), 2)
 WHERE distance_xcontest IS NOT NULL AND duration_s > 0;

-- Same (col, id) shape as 0004, 0008 and 0015.
CREATE INDEX idx_flights_speed_xcontest_id ON flights(speed_xcontest, id);

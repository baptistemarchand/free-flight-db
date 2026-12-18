-- Area filter on /browse: flights that take off, or land, within a radius of a point.
--
-- The positions are already stored (0001); only an index was missing, without which every
-- area search scanned the table twice (the filtered COUNT, then the page). SQLite can range-seek
-- the first column only, so a search reads the whole latitude band of the circle, every
-- longitude included, and checks the longitude from the index entry before touching the row.
-- Estimated on a sample of the local corpus: ~15-35k entries for 5-25 km around Annecy, the
-- densest area. A per-point grid cell or an R*Tree would read less, but neither is worth it at
-- that volume (and D1 doesn't document R*Tree).
--
-- searchFlights names these indexes with INDEXED BY: given `ORDER BY flight_date LIMIT 50`,
-- the planner may otherwise walk the date index until 50 flights fall in the circle, which
-- reads the whole table for an area with few flights.
CREATE INDEX IF NOT EXISTS idx_flights_takeoff_pos ON flights(takeoff_lat, takeoff_lon);
CREATE INDEX IF NOT EXISTS idx_flights_landing_pos ON flights(landing_lat, landing_lon);

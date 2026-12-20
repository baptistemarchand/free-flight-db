-- Set to 1 by workers/processor whenever it settles a flight, which changes what /stats
-- counts. Its hourly cron recomputes the `stats` row (scripts/compute-stats.sql) only when
-- the flag is set, then clears it: a quiet hour costs one row read instead of a full
-- recompute. Starts at 1 so the first run after deploy fills the row.
INSERT OR IGNORE INTO meta (key, value) VALUES ('stats_dirty', 1);

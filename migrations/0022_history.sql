-- One row per visitor action, listed on the hidden /history page. Written by the app only
-- (src/lib/upload.ts, the flight page's report action), never by a trigger: the bulk
-- imports write to D1 without running app code and are not visitor actions.
--
-- `data` is JSON whose shape depends on `action_type`: `{"flight_id":"…"}` for both types
-- so far. Nothing about the visitor (no IP, no header) goes in it.
--
-- `created_at` is exact epoch seconds and /history shows it as is: unlike every other page,
-- it is not cut to the day by `coarsenTimes`.
CREATE TABLE IF NOT EXISTS history (
  created_at   INTEGER NOT NULL,
  action_type  TEXT NOT NULL CHECK (action_type IN ('FLIGHT_UPLOAD', 'FLIGHT_REPORT')),
  data         TEXT NOT NULL CHECK (json_valid(data))
);

-- /history reads the newest rows only: a range seek, never a scan of the whole log.
CREATE INDEX IF NOT EXISTS idx_history_created_at ON history(created_at);

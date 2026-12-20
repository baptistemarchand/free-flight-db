-- Two more action types for /history, both written by the account pages:
--   FLIGHT_DELETE   {"count": n}: an owner deleted n of their flights. Never their ids: a
--                   deleted flight's rows are removed from this log, and ids deleted the same
--                   second would show that those flights, maybe anonymous, share a pilot.
--   ACCOUNT_DELETE  {}: an account was deleted. Nothing about it either.
-- SQLite can't change a CHECK in place, hence the copy. rowid is kept: /history breaks ties
-- on it.
--
-- Also indexes the flight id inside `data`, so that deleting a flight's rows is a seek, not a
-- scan of the whole log. A query must spell the expression exactly as below to use it.
CREATE TABLE history_new (
  created_at   INTEGER NOT NULL,
  action_type  TEXT NOT NULL
    CHECK (action_type IN ('FLIGHT_UPLOAD', 'FLIGHT_REPORT', 'FLIGHT_DELETE', 'ACCOUNT_DELETE')),
  data         TEXT NOT NULL CHECK (json_valid(data))
);
INSERT INTO history_new (rowid, created_at, action_type, data)
  SELECT rowid, created_at, action_type, data FROM history;
DROP TABLE history;
ALTER TABLE history_new RENAME TO history;

CREATE INDEX idx_history_created_at ON history(created_at);
CREATE INDEX idx_history_flight ON history(json_extract(data, '$.flight_id'));

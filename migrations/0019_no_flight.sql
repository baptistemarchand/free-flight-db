-- Flag NO_FLIGHT (256, src/lib/suspicious.ts) the tracks in which the scorer detected no
-- flight. Until now they were stored as clean with every score at 0 and no route, which
-- put ground recordings (a logger switched on and off at takeoff) in /browse and /stats.
-- From now on workers/processor and scripts/backfill-xc-score.ts set the bit and leave
-- the scores NULL, like any other suspicious flight.
--
-- The old no-flight result was exactly a 0 score and no route. A detected flight could only
-- match it if the solver found no route at all; on prod all 8 matching rows (2026-12-18)
-- were ground recordings of a few minutes.
-- Range seek on idx_flights_score_xcontest_id (migration 0008).
UPDATE flights
   SET suspicious = COALESCE(suspicious, 0) | 256,
       score_xcontest = NULL, score_ffvl = NULL, distance_xcontest = NULL, route_xcontest = NULL,
       speed_xcontest = NULL
 WHERE score_xcontest = 0 AND route_xcontest IS NULL;

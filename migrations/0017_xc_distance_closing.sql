-- distance_xcontest held a triangle's perimeter (0015), while XContest shows the
-- perimeter minus the closing gap. A badly closed triangle came out 40 km longer than
-- on XContest. workers/processor and the backfill now store XContest's value.
--
-- Existing rows need no re-read of the files. The solver computes
-- score = ROUND((perimeter - gap) * multiplier, 2), with both terms rounded to 0.01 km,
-- so score / multiplier is within 0.005 km of that distance and rounds back to it
-- exactly. Open distances have no gap: they are left alone. Multipliers are igc-xc-score's
-- XContest rules, keyed on our route codes (scripts/lib/xcscore.ts).
UPDATE flights
   SET distance_xcontest = ROUND(score_xcontest / CASE route_xcontest
         WHEN 'free_triangle' THEN 1.2
         WHEN 'fai_triangle' THEN 1.4
         WHEN 'closed_free_triangle' THEN 1.4
         WHEN 'closed_fai_triangle' THEN 1.6
       END, 2)
 WHERE route_xcontest IN ('free_triangle', 'fai_triangle', 'closed_free_triangle', 'closed_fai_triangle')
   AND score_xcontest IS NOT NULL;

-- Same formula as 0016, the processor and the backfill.
UPDATE flights
   SET speed_xcontest = ROUND(distance_xcontest / (duration_s / 3600.0), 2)
 WHERE route_xcontest IN ('free_triangle', 'fai_triangle', 'closed_free_triangle', 'closed_fai_triangle')
   AND distance_xcontest IS NOT NULL AND duration_s > 0;

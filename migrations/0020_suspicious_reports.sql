-- How many times visitors pressed "Report as suspicious" on the flight page. NULL until the
-- first report, so the column costs nothing for the other flights. Unauthenticated and not
-- deduplicated: a hint for /sus, not a vote, and it changes nothing about the flight.
ALTER TABLE flights ADD COLUMN suspicious_report_count INTEGER;

-- Lets /sus read the reported rows without a full scan.
CREATE INDEX idx_flights_suspicious_reports ON flights(suspicious_report_count) WHERE suspicious_report_count IS NOT NULL;

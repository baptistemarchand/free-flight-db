/** Format a duration in seconds as e.g. "2h 14m" or "47m". */
export function formatDuration(s: number): string {
  // Rounded before the split: rounding the remainder alone gives "1h 60m".
  const total = Math.round(s / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, '0')}m` : `${m}m`;
}

/** Format a lat/lon pair as e.g. "46.5210, 6.6320". */
export function formatCoord(lat: number, lon: number): string {
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

/** Format a local hour of day (0-23) as e.g. "14h"; "—" when not recorded. */
export function formatHour(h: number | null): string {
  return h == null ? '—' : `${h}h`;
}

/** Format epoch seconds as a UTC date, e.g. "2026-07-09". */
export function formatEpochDate(epoch: number): string {
  return new Date(epoch * 1000).toISOString().slice(0, 10);
}

/** Human-readable file size, e.g. "412 KB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

/** Format an XC route distance in km, e.g. "42.7 km"; `unscored` when not computed. */
export function formatDistance(km: number | null, unscored = '—'): string {
  return km == null ? unscored : `${km.toFixed(1)} km`;
}

/**
 * Average speed over the whole flight, e.g. "27.4 km/h": the route distance over the full flight
 * time (climbs included), not the speed along the route. `unscored` while it's NULL.
 */
export function formatSpeed(kmh: number | null, unscored = '—'): string {
  return kmh == null ? unscored : `${kmh.toFixed(1)} km/h`;
}

/** Format an XC score in points, e.g. "113.61 pts"; `unscored` when the backfill hasn't run on it yet. */
export function formatScore(score: number | null, unscored = '—'): string {
  return score == null ? unscored : `${score.toFixed(2)} pts`;
}

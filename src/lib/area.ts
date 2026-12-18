/** Area filter on /browse: flights that take off, or land, within a radius of a point. Shared by
 *  the page's load, its form and searchFlights. */

export const AREA_MODES = ['takeoff', 'landing'] as const;
export type AreaMode = (typeof AREA_MODES)[number];

export interface AreaFilter {
  mode: AreaMode;
  lat: number;
  lon: number;
  radiusKm: number;
}

export const DEFAULT_RADIUS_KM = 5;
// An area search reads the whole latitude band of its circle (migration 0018), so the radius
// bounds what one search costs: ~35k index entries at 25 km around Annecy, the densest area.
// 50 km is wide enough for any takeoff region.
export const MIN_RADIUS_KM = 0.1;
export const MAX_RADIUS_KM = 50;

/** A finite number from a query param, or null when absent or blank (Number('') is 0). */
function num(q: URLSearchParams, key: string): number | null {
  const s = q.get(key)?.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** The area filter from a /browse URL, coerced like the page's other params: a missing or
 *  out-of-range point drops the filter rather than failing the page, the radius is clamped. */
export function parseArea(q: URLSearchParams): AreaFilter | undefined {
  const mode = q.get('area');
  if (!AREA_MODES.includes(mode as AreaMode)) return undefined;
  const lat = num(q, 'lat');
  const lon = num(q, 'lon');
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
  const r = num(q, 'r') ?? DEFAULT_RADIUS_KM;
  return { mode: mode as AreaMode, lat, lon, radiusKm: Math.min(Math.max(r, MIN_RADIUS_KM), MAX_RADIUS_KM) };
}

/** The URL params of an area filter, the inverse of parseArea. */
export function areaParams(a: AreaFilter): Record<string, string> {
  return { area: a.mode, lat: a.lat.toFixed(5), lon: a.lon.toFixed(5), r: String(a.radiusKm) };
}

/**
 * Route types of the XContest rules, as stored in `flights.route_xcontest` (migration
 * 0015). Codes are ours, not the solver's variant names, so an upstream rename can't
 * change persisted values: map new names onto these rather than renaming a code.
 *
 * Kept apart from scripts/lib/xcscore.ts so that src/ can label routes without
 * importing the solver (see CLAUDE.md).
 */
export const XC_ROUTES = {
  free_flight: 'Free flight',
  free_triangle: 'Free triangle',
  fai_triangle: 'FAI triangle',
  closed_free_triangle: 'Closed free triangle',
  closed_fai_triangle: 'Closed FAI triangle',
} as const;

export type XcRoute = keyof typeof XC_ROUTES;

export function isXcRoute(s: unknown): s is XcRoute {
  return typeof s === 'string' && Object.hasOwn(XC_ROUTES, s);
}

/** A stored route code as a label; `—` when there is none. */
export function formatRoute(route: string | null): string {
  return isXcRoute(route) ? XC_ROUTES[route] : '—';
}

/**
 * Background and text classes for a route badge, by family: FAI triangles blue, flat
 * triangles green, open distance orange. Spelled out in full so Tailwind sees them.
 */
const ROUTE_CLASSES: Record<XcRoute, string> = {
  fai_triangle: 'bg-blue-100 text-blue-800',
  closed_fai_triangle: 'bg-blue-100 text-blue-800',
  free_triangle: 'bg-green-100 text-green-800',
  closed_free_triangle: 'bg-green-100 text-green-800',
  free_flight: 'bg-orange-100 text-orange-800',
};

/** Classes for a stored route code; empty when there is none. */
export function routeClass(route: string | null): string {
  return isXcRoute(route) ? ROUTE_CLASSES[route] : '';
}

/**
 * Points of the XContest route, as stored in `flights.route_xcontest_points` (migration
 * 0021): entry, turnpoints, exit, in flight order. On a circuit the legs run between the
 * turnpoints and close on the first one; entry and exit only mark where the task starts
 * and ends, and the gap between them is the closing distance.
 */
export interface RoutePoints {
  circuit: boolean;
  points: [lat: number, lon: number][];
}

/** ~1 m: more digits are noise for a map and bytes in every row. */
const COORD_DIGITS = 5;

const validPoint = (p: unknown): p is [number, number] =>
  Array.isArray(p) &&
  p.length === 2 &&
  Number.isFinite(p[0]) &&
  Number.isFinite(p[1]) &&
  Math.abs(p[0]) <= 90 &&
  Math.abs(p[1]) <= 180;

/**
 * The stored JSON. Its only characters are digits, signs, dots and JSON punctuation
 * around two fixed keys, so the backfill can inline it as a SQL literal. Returns null for
 * a route with fewer than two points or a coordinate out of range.
 */
export function encodeRoutePoints(r: RoutePoints): string | null {
  if (r.points.length < 2 || !r.points.every(validPoint)) return null;
  const points = r.points.map(([lat, lon]) => [+lat.toFixed(COORD_DIGITS), +lon.toFixed(COORD_DIGITS)]);
  return JSON.stringify({ circuit: r.circuit, points });
}

/** The stored column, or null when it is NULL or not the expected shape. */
export function parseRoutePoints(s: string | null): RoutePoints | null {
  if (!s) return null;
  try {
    const v = JSON.parse(s) as unknown;
    if (typeof v !== 'object' || v === null) return null;
    const { circuit, points } = v as Record<string, unknown>;
    if (typeof circuit !== 'boolean' || !Array.isArray(points) || points.length < 2 || !points.every(validPoint))
      return null;
    return { circuit, points };
  } catch {
    return null;
  }
}

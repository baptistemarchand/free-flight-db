/**
 * Route types of the XContest rules, as stored in `flights.route_xcontest` (migration
 * 0015). Codes are ours, not igc-xc-score's display names, so an upstream rename can't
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

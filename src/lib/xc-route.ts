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

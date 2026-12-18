/**
 * XContest / FFVL scoring with rustigc (its WebAssembly build), for workers/processor and
 * the offline backfill.
 *
 * The solver is a branch-and-bound search: ~20 ms for the median flight, ~2.5 s for the
 * slowest of a 5,000-file corpus sample. That is still too heavy for the app's Worker and
 * the upload page, so nothing under src/ imports this (see CLAUDE.md).
 *
 * The module must be instantiated once with `initXcScore` before the first score: the
 * Worker passes the WebAssembly.Module that wrangler compiles from the .wasm import, Node
 * passes the file's bytes. There is no budget: the solver runs to completion.
 */
import { initSync, Log, Ruleset } from 'rustigc-wasm';
import type { XcRoute } from '../../src/lib/xc-route.ts';

/** The processed XC columns of a flight. */
export interface XcScores {
  score_xcontest: number;
  score_ffvl: number;
  /**
   * Km of the route that gives score_xcontest, as XContest shows it: for a triangle, the
   * perimeter minus the closing gap, so that points = km × the route's multiplier.
   */
  distance_xcontest: number;
  /** That route's type; null when no flight was detected, or for a name ROUTE_CODES lacks. */
  route_xcontest: XcRoute | null;
}

/**
 * rustigc's `xcontest` variant names → our stored codes. Matched on the name because the
 * shape alone doesn't tell an open triangle from a closed one.
 */
const ROUTE_CODES: Record<string, XcRoute> = {
  'free flight': 'free_flight',
  'free triangle': 'free_triangle',
  'fai triangle': 'fai_triangle',
  'closed free triangle': 'closed_free_triangle',
  'closed fai triangle': 'closed_fai_triangle',
};

/**
 * rustigc's `cfd` preset (0.2.0) without its 15-point minimum: a short flight gets its
 * score rather than none, which /browse can sort on. Compare with the preset when
 * upgrading the package.
 */
const CFD_NO_MINIMUM = {
  name: 'cfd',
  rules: [
    {
      shape: { type: 'polyline', points: 5 },
      variants: [{ name: 'distance 3 points', multiplier: 1.0 }],
    },
    {
      shape: { type: 'circuit', turnpoints: 3, min_side: 0, max_side: 1000 },
      variants: [
        { name: 'triangle plat', multiplier: 1.2, closing: { type: 'distance', distance_m: 3000.0, penalized: false } },
        { name: 'triangle plat', multiplier: 1.2, closing: { type: 'ratio', ratio: 0.05, penalized: true } },
      ],
    },
    {
      shape: { type: 'circuit', turnpoints: 3, min_side: 280, max_side: 1000 },
      variants: [
        { name: 'triangle fai', multiplier: 1.4, closing: { type: 'distance', distance_m: 3000.0, penalized: false } },
        { name: 'triangle fai', multiplier: 1.4, closing: { type: 'ratio', ratio: 0.05, penalized: true } },
      ],
    },
  ],
};

let rules: { xcontest: Ruleset; ffvl: Ruleset } | null = null;

/** Instantiate the WebAssembly module. Idempotent. */
export function initXcScore(module: WebAssembly.Module | BufferSource): void {
  if (rules) return;
  initSync({ module });
  rules = { xcontest: Ruleset.preset('xcontest'), ffvl: Ruleset.from_json(JSON.stringify(CFD_NO_MINIMUM)) };
}

export interface XcScoreResult {
  scores: XcScores;
  elapsedMs: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const NO_FLIGHT: XcScores = { score_xcontest: 0, score_ffvl: 0, distance_xcontest: 0, route_xcontest: null };

/**
 * Score one IGC file under both rule sets. Returns null when rustigc can't read it.
 *
 * The window runs from the first detected takeoff to the last landing, not over the
 * longest detected flight alone: rustigc's detection sometimes cuts one real flight in
 * two or three, and scoring one piece loses most of the route. A track with no
 * detected flight scores 0 rather than failing, so it counts as done instead of being
 * retried on every run.
 */
export function scoreIgc(bytes: Uint8Array): XcScoreResult | null {
  if (!rules) throw new Error('initXcScore() must run before scoreIgc()');
  const start = Date.now();
  let log: Log;
  try {
    log = new Log(bytes);
  } catch {
    return null;
  }
  try {
    const flights = log.flights();
    if (flights.length === 0) return { scores: NO_FLIGHT, elapsedMs: Date.now() - start };
    const window = { start: flights[0].start, stop: flights[flights.length - 1].stop };
    const xc = log.score(rules.xcontest, window);
    const ffvl = log.score(rules.ffvl, window);
    const scores: XcScores = {
      score_xcontest: round2(Math.max(0, xc?.score ?? 0)),
      score_ffvl: round2(Math.max(0, ffvl?.score ?? 0)),
      // distance_km already has the closing gap taken off, as XContest shows it.
      distance_xcontest: round2(Math.max(0, xc?.distance_km ?? 0)),
      route_xcontest: xc && Object.hasOwn(ROUTE_CODES, xc.description) ? ROUTE_CODES[xc.description] : null,
    };
    return { scores, elapsedMs: Date.now() - start };
  } finally {
    log.free();
  }
}

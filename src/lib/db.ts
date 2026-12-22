import type { D1Database } from '@cloudflare/workers-types';
import type { AreaFilter, CircleMode } from './area';
import { cellOf } from './grid';
import type { FlightMetadata } from './igc';

/** A full flight row as stored in D1. */
export interface Flight extends FlightMetadata {
  id: string;
  size_bytes: number;
  uploaded_at: number;
  /** Bitmask from src/lib/suspicious.ts, NULL when nothing is suspicious or not processed yet. */
  suspicious: number | null;
  /** XC scores in points, NULL until the flight is processed (or when it is suspicious). */
  score_xcontest: number | null;
  score_ffvl: number | null;
  /** Km of the route behind score_xcontest (a triangle's perimeter minus its closing gap, as XContest shows it), same NULLs as the scores. */
  distance_xcontest: number | null;
  /** That route's type, an `XcRoute` code (src/lib/xc-route.ts). NULL like the scores, and
   *  for a route name the scorer's ROUTE_CODES lacks. */
  route_xcontest: string | null;
  /** Km/h: distance_xcontest over duration_s (migration 0016), same NULLs as the scores. */
  speed_xcontest: number | null;
  /** Epoch seconds when workers/processor handled the flight, NULL until then. */
  processed_at: number | null;
  /** `glider_aliases` row of the normalized glider_type (migration 0010), NULL until
   *  processed or when glider_type names no glider. */
  glider_alias_id: number | null;
  /** SHA-256 of `trackKey` (src/lib/flight-id.ts), what refuses re-uploads. NULL only for
   *  flights that predate migration 0013 and haven't gone through workers/migrate-ids. */
  track_hash: string | null;
}

/** Columns only the processor writes. An upload never sets them. */
type ProcessedColumns =
  | 'suspicious'
  | 'score_xcontest'
  | 'score_ffvl'
  | 'distance_xcontest'
  | 'route_xcontest'
  | 'speed_xcontest'
  | 'processed_at'
  | 'glider_alias_id';

/**
 * The curated glider a flight resolves to, both NULL when its alias isn't mapped (yet):
 * show `glider_type` then. Joined in by the read queries, never stored on the flight.
 */
export interface GliderName {
  glider_brand: string | null;
  glider_model: string | null;
}

/** Joins the curated glider name, as `GliderName`, onto `flights f`. Two primary-key
 *  lookups per row. */
export const GLIDER_JOIN = `LEFT JOIN glider_aliases ga ON ga.id = f.glider_alias_id
  LEFT JOIN gliders g ON g.id = ga.glider_id`;
export const GLIDER_COLUMNS = 'g.brand AS glider_brand, g.model AS glider_model';

/** A flight as an upload produces it. */
export type NewFlight = Omit<Flight, ProcessedColumns | 'track_hash'> & { track_hash: string };

/**
 * Insert a new flight, unprocessed. Returns false, writing nothing, when the flight is
 * already stored (`track_hash`) or the random id is taken (`id`): the caller tells them
 * apart with `findByTrackHash`. `ON CONFLICT DO NOTHING` makes the refusal hold even when
 * two uploads of the same file race past the caller's own check.
 *
 * The processed columns are left to their NULL defaults: `processed_at IS NULL` is what
 * makes workers/processor pick the flight up.
 *
 * `userId` links the flight to the account that uploaded it. It is part of this INSERT,
 * not a later UPDATE: a refused insert (an id taken by another flight) must link nothing.
 */
export async function insertFlight(db: D1Database, f: NewFlight, userId: string | null): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT INTO flights
         (id, flight_date, pilot_name, takeoff_lat, takeoff_lon, landing_lat, landing_lon,
          duration_s, max_altitude, point_count, glider_type, size_bytes, uploaded_at,
          takeoff_hour, takeoff_tz, track_hash, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .bind(
      f.id,
      f.flight_date,
      f.pilot_name,
      f.takeoff_lat,
      f.takeoff_lon,
      f.landing_lat,
      f.landing_lon,
      f.duration_s,
      f.max_altitude,
      f.point_count,
      f.glider_type,
      f.size_bytes,
      f.uploaded_at,
      f.takeoff_hour,
      f.takeoff_tz,
      f.track_hash,
      userId,
    )
    .run();
  // `> 0`, not `=== 1`: D1 counts the row the flight_count trigger (migration 0004)
  // writes too, so a successful insert reports 2. A conflict fires no trigger: 0.
  return res.meta.changes > 0;
}

/** Id of the stored flight with this track, or null. */
export async function findByTrackHash(db: D1Database, trackHash: string): Promise<string | null> {
  return db.prepare('SELECT id FROM flights WHERE track_hash = ?').bind(trackHash).first<string>('id');
}

/** Undo `insertFlight` when the file could not be stored, so no row points at nothing. */
export async function deleteFlight(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM flights WHERE id = ?').bind(id).run();
}

const DAY_S = 86400;

/**
 * Cut the upload and processing times to the day, for every row that leaves the server.
 * One pilot's files are uploaded seconds apart, so exact times would group the flights of
 * an anonymous pilot. D1 keeps the exact ones, which the processor's sweep needs.
 */
export function coarsenTimes<T extends Partial<Pick<Flight, 'uploaded_at' | 'processed_at'>>>(f: T): T {
  const out = { ...f };
  if (out.uploaded_at != null) out.uploaded_at -= out.uploaded_at % DAY_S;
  if (out.processed_at != null) out.processed_at -= out.processed_at % DAY_S;
  return out;
}

/**
 * Route points of the XContest score (migration 0021), JSON for `parseRoutePoints`. Like
 * `suspicious_report_count`, not in `Flight` / `FLIGHT_COLUMNS`: the API doesn't expose it.
 */
export interface FlightRoutePoints {
  route_xcontest_points: string | null;
}

export async function getFlight(db: D1Database, id: string): Promise<(Flight & GliderName & FlightRoutePoints) | null> {
  const row = await db
    .prepare(
      `SELECT ${FLIGHT_SELECT}, f.route_xcontest_points, ${GLIDER_COLUMNS} FROM flights f ${GLIDER_JOIN} WHERE f.id = ?`,
    )
    .bind(id)
    .first<Flight & GliderName & FlightRoutePoints>();
  return row && coarsenTimes(row);
}

/**
 * Total number of flights, read from the `meta` counter maintained by the triggers in
 * migration 0004 — one row read instead of one per flight.
 *
 * This is the single most important cost decision in this file. `SELECT COUNT(*) FROM
 * flights` looks free but isn't: SQLite has no stored row count, so it scans a covering
 * index end to end and D1 bills every entry. Measured on prod at 186,626 rows, that is
 * 186,626 rows_read *per request*, against a 5M/day free-tier limit — roughly 13 page
 * views a day. Never reintroduce a bare COUNT(*) on an unfiltered `flights`; a filtered
 * one (see `searchFlights`) is unavoidable and only runs when a filter is actually set.
 *
 * Throws rather than falling back to a real COUNT(*) if the row is missing: the only
 * way that happens is an unapplied migration, and a loud failure is much better than
 * silently restoring the exact cost this exists to remove.
 */
export async function getFlightCount(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'flight_count'").first<{ value: number }>();
  if (!row)
    throw new Error('meta.flight_count missing — apply migration 0004 (npx wrangler d1 migrations apply open-igc-db)');
  return row.value;
}

/** A row of the hidden /sus page. */
export type SuspiciousFlight = Pick<
  Flight,
  'id' | 'flight_date' | 'pilot_name' | 'glider_type' | 'duration_s' | 'max_altitude' | 'suspicious'
> & {
  /** Visitor reports (migration 0020), NULL when none. Kept out of `Flight`, so out of the API. */
  suspicious_report_count: number | null;
};

/**
 * Every flagged or reported flight, newest first. Each half of the UNION is the predicate
 * of a partial index (0006, 0020), so this reads only those rows: an `OR` could fall back
 * to a full scan.
 */
export async function getSuspiciousFlights(db: D1Database): Promise<SuspiciousFlight[]> {
  const cols =
    'id, flight_date, pilot_name, glider_type, duration_s, max_altitude, suspicious, suspicious_report_count';
  const { results } = await db
    .prepare(
      `SELECT ${cols} FROM flights WHERE suspicious IS NOT NULL
       UNION
       SELECT ${cols} FROM flights WHERE suspicious_report_count IS NOT NULL
       ORDER BY flight_date DESC, id DESC`,
    )
    .all<SuspiciousFlight>();
  return results;
}

/** Count one visitor report against a flight. False when the id doesn't exist. */
export async function reportSuspicious(db: D1Database, id: string): Promise<boolean> {
  const res = await db
    .prepare('UPDATE flights SET suspicious_report_count = COALESCE(suspicious_report_count, 0) + 1 WHERE id = ?')
    .bind(id)
    .run();
  return res.meta.changes > 0;
}

/** Visitor actions logged in `history` (migration 0022), the values its CHECK allows. */
export type ActionType = 'FLIGHT_UPLOAD' | 'FLIGHT_REPORT' | 'FLIGHT_DELETE' | 'ACCOUNT_DELETE';

/** The JSON stored in `history.data`, per action type. */
export interface ActionData {
  FLIGHT_UPLOAD: { flight_id: string };
  FLIGHT_REPORT: { flight_id: string };
  /** How many flights an owner deleted. Never their ids (migration 0026). */
  FLIGHT_DELETE: { count: number };
  ACCOUNT_DELETE: Record<string, never>;
}

export type HistoryEntry = {
  [T in ActionType]: { created_at: number; action_type: T; data: ActionData[T] };
}[ActionType];

/**
 * Append one action to `history`. Never throws: the log is for watching the site, so a
 * failed write must not fail the upload or the report it describes.
 */
export async function logAction<T extends ActionType>(
  db: D1Database,
  type: T,
  data: ActionData[T],
  createdAt = Math.floor(Date.now() / 1000),
): Promise<void> {
  try {
    await db
      .prepare('INSERT INTO history (created_at, action_type, data) VALUES (?, ?, ?)')
      .bind(createdAt, type, JSON.stringify(data))
      .run();
  } catch (e) {
    console.error(`Could not log ${type}`, e);
  }
}

/** Rows /history shows: enough to see recent activity, few enough to stay cheap. */
export const HISTORY_LIMIT = 500;

/**
 * The newest actions, newest first, exact times: unlike flight rows, these don't go
 * through `coarsenTimes`. Reads `HISTORY_LIMIT` rows off `idx_history_created_at`.
 */
export async function getHistory(db: D1Database): Promise<HistoryEntry[]> {
  const { results } = await db
    .prepare('SELECT created_at, action_type, data FROM history ORDER BY created_at DESC, rowid DESC LIMIT ?')
    .bind(HISTORY_LIMIT)
    .all<{ created_at: number; action_type: ActionType; data: string }>();
  return results.map((r) => ({ ...r, data: JSON.parse(r.data) }) as HistoryEntry);
}

export interface Stats {
  computedAt: number;
  flightCount: number;
  longest: Flight | null;
  highest: Flight | null;
  bestXcontest: Flight | null;
  bestFfvl: Flight | null;
  /** Longest XContest route distance. */
  bestDistance: Flight | null;
  /** Ascending by year; `year` is the 4-digit prefix of `flight_date`. */
  perYear: { year: string; count: number }[];
  /** The 15 gliders with the best median score among those with ≥ 50 scored flights,
   *  in no particular order. */
  perGlider: GliderScore[];
  /** Ascending by year: each year's best XContest score and the flight holding it. */
  bestPerYear: { year: string; score: number; id: string }[];
}

export interface GliderScore {
  slug: string;
  brand: string;
  model: string;
  /** Scored flights (processed, not suspicious) the median is over. */
  flights: number;
  /** Median XContest score, in points. */
  median: number;
}

/**
 * Site statistics from the single precomputed `stats` row (migration 0005), refreshed by
 * hand with scripts/compute-stats.sql. Cost is one row plus five primary-key lookups.
 *
 * Throws when the row is missing rather than computing on the fly: the per-year counts
 * need a full index scan, which is exactly what the snapshot exists to avoid.
 */
export async function getStats(db: D1Database): Promise<Stats> {
  const row = await db
    .prepare(
      `SELECT computed_at, flight_count, longest_id, highest_id, best_xcontest_id, best_ffvl_id, best_distance_id,
         per_year, per_glider, best_per_year
       FROM stats WHERE id = 1`,
    )
    .first<{
      computed_at: number;
      flight_count: number;
      longest_id: string | null;
      highest_id: string | null;
      best_xcontest_id: string | null;
      best_ffvl_id: string | null;
      best_distance_id: string | null;
      per_year: string;
      per_glider: string;
      best_per_year: string;
    }>();
  if (!row)
    throw new Error('stats row missing — apply migration 0005, then run scripts/compute-stats.sql (see CLAUDE.md)');

  const byId = (id: string | null) => (id ? getFlight(db, id) : null);
  const [longest, highest, bestXcontest, bestFfvl, bestDistance] = await Promise.all([
    byId(row.longest_id),
    byId(row.highest_id),
    byId(row.best_xcontest_id),
    byId(row.best_ffvl_id),
    byId(row.best_distance_id),
  ]);

  const perYear = (JSON.parse(row.per_year) as { year: string; count: number }[]).sort((a, b) =>
    a.year.localeCompare(b.year),
  );

  return {
    computedAt: row.computed_at,
    flightCount: row.flight_count,
    longest,
    highest,
    bestXcontest,
    bestFfvl,
    bestDistance,
    perYear,
    perGlider: JSON.parse(row.per_glider) as GliderScore[],
    bestPerYear: (JSON.parse(row.best_per_year) as Stats['bestPerYear']).sort((a, b) => a.year.localeCompare(b.year)),
  };
}

/** The downloadable zip of the whole database (migration 0014, scripts/dump.ts). */
export interface Dump {
  key: string;
  created_at: number;
  flight_count: number;
  size_bytes: number;
  uncompressed_bytes: number;
}

/** Null when no zip has been published yet. */
export async function getDump(db: D1Database): Promise<Dump | null> {
  return db
    .prepare('SELECT key, created_at, flight_count, size_bytes, uncompressed_bytes FROM dump WHERE id = 1')
    .first<Dump>();
}

/**
 * Real D1 columns, in schema order.
 *
 * Doubles as the whitelist backing the API's `fields` param: the only strings ever
 * interpolated into `getFlightsPage`'s SELECT list come from here, never from a
 * request — same argument as `SORT_COLUMNS` below. `satisfies` plus the
 * `_AllColumnsListed` check keep it in sync with `Flight`, so adding a column to the
 * interface fails the typecheck until it's listed here too.
 */
export const FLIGHT_COLUMNS = [
  'id',
  'flight_date',
  'pilot_name',
  'takeoff_lat',
  'takeoff_lon',
  'landing_lat',
  'landing_lon',
  'duration_s',
  'max_altitude',
  'point_count',
  'glider_type',
  'size_bytes',
  'uploaded_at',
  // Added by migration 0003. ALTER TABLE ADD COLUMN appends physically, so these belong
  // last to keep this list in real schema order — not grouped with takeoff_lat/lon.
  'takeoff_hour',
  'takeoff_tz',
  // Added by migration 0006.
  'suspicious',
  // Added by migration 0008.
  'score_xcontest',
  'score_ffvl',
  // Added by migration 0009.
  'processed_at',
  // Added by migration 0010.
  'glider_alias_id',
  // Added by migration 0013.
  'track_hash',
  // Added by migration 0015.
  'distance_xcontest',
  'route_xcontest',
  // Added by migration 0016.
  'speed_xcontest',
] as const satisfies readonly (keyof Flight)[];

export type FlightColumn = (typeof FLIGHT_COLUMNS)[number];

/** Compile-time assertion: `Assert<false>` violates the constraint and is a type error. */
type Assert<T extends true> = T;
type _AllColumnsListed = Assert<Exclude<keyof Flight, FlightColumn> extends never ? true : false>;

/**
 * Every `Flight` column of `flights f`, for the queries joined with the glider tables.
 * Never `f.*` or `SELECT *` on flights: the table also holds columns that must not leave
 * the server, `user_id` above all (migration 0025), and these rows go to the browser.
 */
const FLIGHT_SELECT = FLIGHT_COLUMNS.map((c) => `f.${c}`).join(', ');

export interface FlightsPage {
  /** Only the columns the caller asked for are present — see `getFlightsPage`. */
  flights: Partial<Flight>[];
  total: number;
  limit: number;
  offset: number;
}

/** Bulk-API page size: intentionally separate from searchFlights's 100-max (sized for
 *  the /browse UI) — this is a different clamp for a different consumer, don't unify. */
export const MAX_FLIGHTS_PAGE_SIZE = 1000;
export const DEFAULT_FLIGHTS_PAGE_SIZE = MAX_FLIGHTS_PAGE_SIZE;

/**
 * Return one page of flights, newest first, for the public JSON API.
 *
 * Expects `limit` and `offset` already validated and in range — callers parse them
 * with `intParam` from `$lib/params`, which rejects malformed or out-of-range input
 * with a 400 before it reaches here, so this just echoes them back with the rows.
 *
 * `columns` is projected into the SELECT list rather than `SELECT *`: the API defaults
 * to returning a download URL only, so most requests read one column instead of
 * fifteen. Interpolating the names is safe because they can only come from
 * `FLIGHT_COLUMNS` (`FlightColumn` has no other inhabitants), never from a request.
 *
 * The order is `flight_date DESC, id DESC` — the tiebreaker deliberately matches the
 * date's direction so `idx_flights_date_id` satisfies the ORDER BY outright. With the
 * previous `id ASC` SQLite still had to partial-sort each run of same-date rows; that
 * is cheap at normal cardinality but unbounded when one date covers many rows. `id` is
 * random, so which way it points is meaningless.
 *
 * This does change the public API's tiebreak: same-date flights come back in a
 * different order than before. Still newest-first, still a total and stable order —
 * but a caller paging with `offset` across the change sees the shuffle. Acceptable
 * because offset pagination over a live table was never snapshot-consistent anyway
 * (see the `next` note above), and it keeps browse and the API ordering identical.
 */
export async function getFlightsPage(
  db: D1Database,
  limit: number,
  offset: number,
  columns: readonly FlightColumn[],
): Promise<FlightsPage> {
  if (columns.length === 0) throw new Error('getFlightsPage: columns must not be empty');

  const total = await getFlightCount(db);

  const { results } = await db
    .prepare(`SELECT ${columns.join(', ')} FROM flights ORDER BY flight_date DESC, id DESC LIMIT ? OFFSET ?`)
    .bind(limit, offset)
    .all<Partial<Flight>>();

  return { flights: (results ?? []).map(coarsenTimes), total, limit, offset };
}

/** Whitelisted sort keys → column, guarding against injection via the sort param. */
const SORT_COLUMNS = {
  date: 'flight_date',
  duration: 'duration_s',
  altitude: 'max_altitude',
  xcontest: 'score_xcontest',
  ffvl: 'score_ffvl',
  distance: 'distance_xcontest',
  speed: 'speed_xcontest',
} as const;
export type SortKey = keyof typeof SORT_COLUMNS;

/** Which point of the flight an area filter tests, and the index that serves it (0018).
 *  Whitelisted like SORT_COLUMNS: these names are interpolated into the SQL. */
const AREA_COLUMNS = {
  takeoff: { lat: 'takeoff_lat', lon: 'takeoff_lon', index: 'idx_flights_takeoff_pos' },
  landing: { lat: 'landing_lat', lon: 'landing_lon', index: 'idx_flights_landing_pos' },
} as const satisfies Record<CircleMode, { lat: string; lon: string; index: string }>;

/** Metres per degree of latitude, on a sphere of the mean Earth radius. */
const M_PER_DEG = 111_195;

export interface SearchParams {
  pilot?: string;
  glider?: string;
  from?: string; // ISO date
  to?: string; // ISO date
  area?: AreaFilter;
  sort?: SortKey;
  dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface SearchResult {
  flights: (Flight & GliderName)[];
  total: number;
}

/**
 * Search + sort + paginate flights for /browse. All filters optional and combinable.
 * Only processed, non-suspicious flights are listed. Suspicious ones (glitchy tracks,
 * see src/lib/suspicious.ts) would top the duration, altitude and score sorts, and
 * unprocessed ones haven't been checked for that yet. Both stay reachable by URL, and
 * the public API still lists them.
 */
export async function searchFlights(db: D1Database, p: SearchParams): Promise<SearchResult> {
  const where: string[] = [];
  const args: unknown[] = [];

  if (p.pilot?.trim()) {
    where.push('pilot_name LIKE ?');
    args.push(`%${p.pilot.trim()}%`);
  }
  if (p.glider?.trim()) {
    where.push('glider_type LIKE ?');
    args.push(`%${p.glider.trim()}%`);
  }
  if (p.from) {
    where.push('flight_date >= ?');
    args.push(p.from);
  }
  if (p.to) {
    where.push('flight_date <= ?');
    args.push(p.to);
  }

  // The caller bounds the radius (see browse/+page.server.ts), so the box stays small. The box
  // lets the index skip what lies outside it; the distance check then trims the corners. The
  // distance is equirectangular, cos(lat) taken once at the centre: under a 50 km radius its
  // error is a few metres, and it needs no trigonometry in SQL. The antimeridian isn't handled:
  // a circle that crosses it loses the part on the other side.
  let fromSql = 'flights f';
  if (p.area?.mode === 'through') {
    // One grid square, one seek on flight_cells' primary key (migration 0023). CROSS JOIN pins
    // the join order, as INDEXED BY does for the circles: SQLite never reorders it, so the
    // squares come first and each flight is then read by its primary key. The other order
    // would walk flights hunting for rows in the square.
    where.push('c.cell = ?');
    args.push(cellOf(p.area.lat, p.area.lon));
    fromSql = 'flight_cells c CROSS JOIN flights f ON f.id = c.flight_id';
  } else if (p.area) {
    const { lat, lon, radiusKm } = p.area;
    const col = AREA_COLUMNS[p.area.mode];
    const radiusM = radiusKm * 1000;
    const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
    const dLat = radiusM / M_PER_DEG;
    const dLon = kx > 0 ? radiusM / kx : 180;
    where.push(
      `${col.lat} BETWEEN ? AND ?`,
      `${col.lon} BETWEEN ? AND ?`,
      `((${col.lat} - ?) * ${M_PER_DEG}) * ((${col.lat} - ?) * ${M_PER_DEG}) +
       ((${col.lon} - ?) * ?) * ((${col.lon} - ?) * ?) <= ?`,
    );
    args.push(
      lat - dLat,
      lat + dLat,
      Math.max(lon - dLon, -180),
      Math.min(lon + dLon, 180),
      lat,
      lat,
      lon,
      kx,
      lon,
      kx,
      radiusM * radiusM,
    );
    fromSql = `flights f INDEXED BY ${col.index}`;
  }

  const filtered = where.length > 0;
  const whereSql = `WHERE ${['processed_at IS NOT NULL', 'suspicious IS NULL', ...where].join(' AND ')}`;
  const sortCol = SORT_COLUMNS[p.sort ?? 'date'];
  const dir = p.dir === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(Math.max(p.limit ?? 50, 1), 100);
  const offset = Math.max(p.offset ?? 0, 0);

  // Only pay for a full COUNT when a filter narrows the set. Unfiltered, the answer is
  // the cached counter (see getFlightCount for why the bare COUNT(*) had to go) minus
  // the flagged and the unprocessed flights, each counted off its own small partial
  // index (migrations 0006 and 0009). The two sets don't overlap: an unprocessed flight
  // has no flags yet.
  let total: number;
  if (!filtered) {
    const [all, flagged, pending] = await Promise.all([
      getFlightCount(db),
      db.prepare('SELECT COUNT(*) AS n FROM flights WHERE suspicious IS NOT NULL').first<{ n: number }>(),
      db.prepare('SELECT COUNT(*) AS n FROM flights WHERE processed_at IS NULL').first<{ n: number }>(),
    ]);
    total = all - (flagged?.n ?? 0) - (pending?.n ?? 0);
  } else {
    const totalRow = await db
      .prepare(`SELECT COUNT(*) AS n FROM ${fromSql} ${whereSql}`)
      .bind(...args)
      .first<{ n: number }>();
    total = totalRow?.n ?? 0;
  }

  // `id ${dir}`, not `id ASC`: the tiebreaker points the same way as the sort column so
  // the (col, id) index satisfies the whole ORDER BY with no sorter at all. Mixed
  // directions are not the disaster they look like — SQLite partial-sorts only each run
  // of equal `col` values and still exits at the LIMIT — but that run is unbounded, and
  // `ORDER BY max_altitude ASC` leads with every NULL row as a single run. `id` is a
  // random, so its direction is arbitrary; all that matters is a total, stable
  // order. See migration 0004 for the measurements.
  //
  // `f.id`, qualified: the glider join brings two more `id` columns.
  const { results } = await db
    .prepare(
      `SELECT ${FLIGHT_SELECT}, ${GLIDER_COLUMNS} FROM ${fromSql} ${GLIDER_JOIN} ${whereSql}
       ORDER BY ${sortCol} ${dir}, f.id ${dir}
       LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit, offset)
    .all<Flight & GliderName>();

  return { flights: (results ?? []).map(coarsenTimes), total };
}

// Accounts (migrations 0025 and 0027). The password and session logic is in src/lib/auth.ts.

export interface User {
  id: string;
  created_at: number;
  /** NULL, like the hash, for an account from before migration 0027. */
  email: string | null;
  password_hash: string | null;
}

export async function getUser(db: D1Database, id: string): Promise<User | null> {
  return db.prepare('SELECT id, created_at, email, password_hash FROM users WHERE id = ?').bind(id).first<User>();
}

export async function getUserByEmail(db: D1Database, email: string): Promise<User | null> {
  return db.prepare('SELECT id, created_at, email, password_hash FROM users WHERE email = ?').bind(email).first<User>();
}

/** Delete an account: its sessions and links go with it, its flights stay online, unlinked. */
export async function deleteUser(db: D1Database, id: string): Promise<void> {
  await db.batch([
    // Password links name an address, not an account: no foreign key removes them.
    db.prepare('DELETE FROM email_tokens WHERE email = (SELECT email FROM users WHERE id = ?)').bind(id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
}

/** Set a password and close every session: whoever knew the old one is signed out. */
export async function setPassword(db: D1Database, userId: string, passwordHash: string): Promise<void> {
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(passwordHash, userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM email_tokens WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM email_tokens WHERE email = (SELECT email FROM users WHERE id = ?)').bind(userId),
  ]);
}

/** False when the address already has an account. */
export async function createUser(
  db: D1Database,
  u: { id: string; email: string; passwordHash: string },
  now: number,
): Promise<boolean> {
  const res = await db
    .prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(u.id, u.email, u.passwordHash, now)
    .run();
  return res.meta.changes > 0;
}

/** False when the address already has an account. */
export async function setUserEmail(db: D1Database, userId: string, email: string): Promise<boolean> {
  const res = await db.prepare('UPDATE OR IGNORE users SET email = ? WHERE id = ?').bind(email, userId).run();
  return res.meta.changes > 0;
}

export interface EmailToken {
  email: string;
  user_id: string | null;
}

type EmailTokenKind = 'password' | 'email';

/** Store the token of an emailed link, sweeping the expired ones. */
export async function createEmailToken(
  db: D1Database,
  t: { tokenHash: string; kind: EmailTokenKind; email: string; userId: string | null },
  now: number,
  expiresAt: number,
): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM email_tokens WHERE expires_at <= ?').bind(now),
    db
      .prepare('INSERT INTO email_tokens (token_hash, kind, email, user_id, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(t.tokenHash, t.kind, t.email, t.userId, expiresAt),
  ]);
}

/** Look at a token without using it up: mail scanners open links before people do. */
export async function findEmailToken(
  db: D1Database,
  tokenHash: string,
  kind: EmailTokenKind,
  now: number,
): Promise<EmailToken | null> {
  return db
    .prepare('SELECT email, user_id FROM email_tokens WHERE token_hash = ? AND kind = ? AND expires_at > ?')
    .bind(tokenHash, kind, now)
    .first<EmailToken>();
}

/** Consume a token: the DELETE is what makes it single-use, even under two concurrent posts. */
export async function takeEmailToken(
  db: D1Database,
  tokenHash: string,
  kind: EmailTokenKind,
  now: number,
): Promise<EmailToken | null> {
  return db
    .prepare('DELETE FROM email_tokens WHERE token_hash = ? AND kind = ? AND expires_at > ? RETURNING email, user_id')
    .bind(tokenHash, kind, now)
    .first<EmailToken>();
}

/** Count one attempt and return the total in the current window, sweeping the ended ones. */
export async function hitRateLimit(db: D1Database, key: string, windowS: number, now: number): Promise<number> {
  const [, hit] = await db.batch<{ count: number }>([
    db.prepare('DELETE FROM rate_limits WHERE expires_at <= ?').bind(now),
    db
      .prepare(
        `INSERT INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)
         ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`,
      )
      .bind(key, now + windowS),
  ]);
  return hit.results[0].count;
}

/** Open a session, sweeping the account's expired ones. */
export async function createSession(
  db: D1Database,
  tokenHash: string,
  userId: string,
  now: number,
  expiresAt: number,
): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(userId, now),
    db
      .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(tokenHash, userId, expiresAt),
  ]);
}

/** Account of an unexpired session, or null. */
export async function getSessionUser(db: D1Database, tokenHash: string, now: number): Promise<string | null> {
  return db
    .prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(tokenHash, now)
    .first<string>('user_id');
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

/** A row of the account page's flight list. */
export type UserFlight = Pick<
  Flight,
  | 'id'
  | 'flight_date'
  | 'pilot_name'
  | 'glider_type'
  | 'duration_s'
  | 'distance_xcontest'
  | 'suspicious'
  | 'processed_at'
> &
  GliderName;

/** The flights an account uploaded, newest first, unprocessed and suspicious ones included. */
export async function getUserFlights(db: D1Database, userId: string): Promise<UserFlight[]> {
  // The partial index (user_id, flight_date, id) serves both the WHERE and the ORDER BY.
  const { results } = await db
    .prepare(
      `SELECT f.id, f.flight_date, f.pilot_name, f.glider_type, f.duration_s, f.distance_xcontest,
         f.suspicious, f.processed_at, ${GLIDER_COLUMNS}
       FROM flights f ${GLIDER_JOIN}
       WHERE f.user_id = ?
       ORDER BY f.flight_date DESC, f.id DESC`,
    )
    .bind(userId)
    .all<UserFlight>();
  return results;
}

export async function isFlightOwner(db: D1Database, id: string, userId: string): Promise<boolean> {
  const row = await db.prepare('SELECT 1 FROM flights WHERE id = ? AND user_id = ?').bind(id, userId).first();
  return row != null;
}

export interface OwnedFlight {
  id: string;
  /** Squares stored in flight_cells, NULL when none were written (migration 0023). */
  cell_count: number | null;
}

/**
 * Up to `limit` flights among `ids` that the account owns, or among all its flights when
 * `ids` is null. The list goes in as one JSON parameter: D1 caps bound parameters far below
 * a pilot's flight count.
 */
export async function ownedFlights(
  db: D1Database,
  userId: string,
  ids: string[] | null,
  limit: number,
): Promise<OwnedFlight[]> {
  const stmt =
    ids === null
      ? db.prepare('SELECT id, cell_count FROM flights WHERE user_id = ? LIMIT ?').bind(userId, limit)
      : db
          .prepare(
            'SELECT id, cell_count FROM flights WHERE user_id = ? AND id IN (SELECT value FROM json_each(?)) LIMIT ?',
          )
          .bind(userId, JSON.stringify(ids), limit);
  const { results } = await stmt.all<OwnedFlight>();
  return results;
}

/**
 * Delete the squares of flights, given as `[id, cells]`, the cells found from each file.
 * `flight_id = ? AND cell IN (…)` seeks each (cell, flight_id) key: flight_cells has no
 * index on flight_id. `cell_count` goes back to NULL with them, so that if the deletion
 * stops before the row goes, the cells backfill writes them again.
 */
export async function deleteFlightCells(db: D1Database, flights: [string, number[]][]): Promise<void> {
  if (flights.length === 0) return;
  await db.batch(
    flights.flatMap(([id, cells]) => [
      db
        .prepare('DELETE FROM flight_cells WHERE flight_id = ?1 AND cell IN (SELECT value FROM json_each(?2))')
        .bind(id, JSON.stringify(cells)),
      db.prepare('UPDATE flights SET cell_count = NULL WHERE id = ?').bind(id),
    ]),
  );
}

/**
 * Delete owned rows by id, with their `history` rows. `ids` come from `ownedFlights`: the
 * history DELETE doesn't check the owner. The caller has already deleted their squares and
 * files. The history rows go through `idx_history_flight` (migration 0026),
 * whose expression the WHERE spells exactly.
 */
export async function deleteOwnedFlights(db: D1Database, userId: string, ids: string[]): Promise<void> {
  const list = JSON.stringify(ids);
  await db.batch([
    db.prepare('DELETE FROM flights WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))').bind(userId, list),
    db
      .prepare("DELETE FROM history WHERE json_extract(data, '$.flight_id') IN (SELECT value FROM json_each(?))")
      .bind(list),
  ]);
}

export interface Glider {
  id: number;
  brand: string;
  model: string;
}

/** Every curated glider, for the glider picker. */
export async function getGliders(db: D1Database): Promise<Glider[]> {
  const { results } = await db.prepare('SELECT id, brand, model FROM gliders ORDER BY brand, model').all<Glider>();
  return results;
}

/**
 * Link an owned, processed flight to a curated glider. `glider_type` stays what the file
 * says: like every link, this one goes through an alias, the one of the glider's first
 * key, created if no flight had used it yet. A later sync of data/gliders.csv re-resolves
 * that alias like the others, so the flight follows curation changes.
 *
 * Processed flights only, because workers/processor sets `glider_alias_id` from the file
 * and would undo the choice.
 */
export async function setFlightGlider(db: D1Database, id: string, userId: string, gliderId: number): Promise<boolean> {
  const firstKey = 'FROM glider_keys k WHERE k.glider_id = ?1 ORDER BY k.brand_key, k.model_key LIMIT 1';
  const results = await db.batch([
    // `WHERE true`: without a WHERE, SQLite would parse ON CONFLICT as a join constraint.
    db
      .prepare(
        `INSERT INTO glider_aliases (brand_key, model_key, glider_id)
         SELECT * FROM (SELECT k.brand_key, k.model_key, k.glider_id ${firstKey}) WHERE true
         ON CONFLICT (brand_key, model_key) DO NOTHING`,
      )
      .bind(gliderId),
    db
      .prepare(
        `UPDATE flights SET glider_alias_id = (
           SELECT ga.id FROM glider_aliases ga
           JOIN (SELECT k.brand_key, k.model_key ${firstKey}) fk
             ON ga.brand_key = fk.brand_key AND ga.model_key = fk.model_key)
         WHERE id = ?2 AND user_id = ?3 AND processed_at IS NOT NULL
           AND EXISTS (SELECT 1 FROM glider_keys WHERE glider_id = ?1)`,
      )
      .bind(gliderId, id, userId),
  ]);
  return results[1].meta.changes > 0;
}

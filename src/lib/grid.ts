/**
 * The 1 km grid behind "passes through" on /browse (migration 0023). The processor and
 * scripts/backfill-cells.ts store the squares a track's fixes fall in, and a search names
 * the one square that contains the picked point, so the square searched is exactly a stored
 * one.
 *
 * Rows are CELL_KM tall; each row's columns are widened by 1/cos of the row's middle
 * latitude, so a square is about CELL_KM wide at any latitude. Squares near the poles and
 * across the antimeridian are not treated specially.
 *
 * The stored rows depend on every constant and on the formula: changing either means
 * rebuilding flight_cells (empty it, set cell_count to NULL, re-run the backfill).
 */

export const CELL_KM = 1;

/** Km per degree of latitude, on a sphere of the mean Earth radius (M_PER_DEG in db.ts). */
const KM_PER_DEG = 111.195;

// Rows span ±90° and columns ±180° at the equator. The offsets make every id a non-negative
// integer below 2^31, which SQLite stores in 4 bytes.
const ROW_OFFSET = Math.ceil((90 * KM_PER_DEG) / CELL_KM) + 1;
const COL_OFFSET = Math.ceil((180 * KM_PER_DEG) / CELL_KM) + 1;
const WIDTH = 2 * COL_OFFSET;

/** Km per degree of longitude along a row, taken at its middle latitude. */
function kmPerDegLon(row: number): number {
  const middleLat = ((row + 0.5) * CELL_KM) / KM_PER_DEG;
  return KM_PER_DEG * Math.cos((middleLat * Math.PI) / 180);
}

/** Id of the square that contains a point. The caller checks the coordinates are in range. */
export function cellOf(lat: number, lon: number): number {
  const row = Math.floor((lat * KM_PER_DEG) / CELL_KM);
  const col = Math.floor((lon * kmPerDegLon(row)) / CELL_KM);
  return (row + ROW_OFFSET) * WIDTH + (col + COL_OFFSET);
}

/** South-west and north-east corners of a square, as `[lat, lon]`, for drawing it. */
export function cellBounds(cell: number): [[number, number], [number, number]] {
  const row = Math.floor(cell / WIDTH) - ROW_OFFSET;
  const col = (cell % WIDTH) - COL_OFFSET;
  const k = kmPerDegLon(row);
  return [
    [(row * CELL_KM) / KM_PER_DEG, (col * CELL_KM) / k],
    [((row + 1) * CELL_KM) / KM_PER_DEG, ((col + 1) * CELL_KM) / k],
  ];
}

/**
 * The squares a track's fixes fall in, sorted, each once. Fixes only, not the segments
 * between them: with fixes a second or a few apart, painting the segments adds about 0.1 %
 * of squares (measured on a corpus sample), and a GPS glitch would paint a line across the
 * map. Out-of-range fixes are skipped.
 */
export function trackCells(fixes: readonly { latitude: number; longitude: number }[]): number[] {
  const cells = new Set<number>();
  for (const f of fixes) {
    if (!(Math.abs(f.latitude) <= 90 && Math.abs(f.longitude) <= 180)) continue;
    cells.add(cellOf(f.latitude, f.longitude));
  }
  return [...cells].sort((a, b) => a - b);
}

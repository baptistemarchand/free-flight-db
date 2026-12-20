import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import IGCParser from 'igc-parser';
import { deleteFlightCells, deleteOwnedFlights, logAction, ownedFlights } from '$lib/db';
import { trackCells } from '$lib/grid';
import { gunzipCapped, isGzip } from '$lib/gzip';
import { trackFixes } from '$lib/suspicious';
import { MAX_FILE_BYTES } from '$lib/upload';

/**
 * Flights one request deletes at most. Each one with squares costs a file read and a parse,
 * so "delete all" goes in rounds: the account page asks again while `more` is true.
 */
export const DELETE_BATCH = 50;

/**
 * Delete flights of an account, everywhere an email removal would (docs/gdpr.md): their
 * squares in flight_cells, their files in R2, their rows and their history rows. `ids`, or
 * all its flights when null, `DELETE_BATCH` at most. Logs one FLIGHT_DELETE with the count.
 *
 * The order matters:
 * - Squares first, because only the file says which they are (the parse is the processor's).
 * - Files before rows: a failure in between leaves a row the owner still sees and can delete
 *   again, rather than a public file that no row lists. A retry finds no file and no squares.
 *
 * The zips of all flights already online keep these flights until the next rebuild
 * (scripts/dump.ts), as /privacy says.
 */
export async function deleteUserFlights(
  env: { DB: D1Database; BUCKET: R2Bucket },
  userId: string,
  ids: string[] | null,
): Promise<{ deleted: number; more: boolean }> {
  const found = await ownedFlights(env.DB, userId, ids, DELETE_BATCH + 1);
  const batch = found.slice(0, DELETE_BATCH);
  if (batch.length === 0) return { deleted: 0, more: false };

  const cells: [string, number[]][] = [];
  for (const f of batch) {
    if (f.cell_count == null) continue;
    const squares = await fileCells(env.BUCKET, f.id);
    if (squares) cells.push([f.id, squares]);
  }
  await deleteFlightCells(env.DB, cells);

  const flightIds = batch.map((f) => f.id);
  await env.BUCKET.delete(flightIds.map((id) => `${id}.igc`));
  await deleteOwnedFlights(env.DB, userId, flightIds);
  await logAction(env.DB, 'FLIGHT_DELETE', { count: batch.length });
  return { deleted: batch.length, more: found.length > DELETE_BATCH };
}

/** The squares the processor stored for a file, the same parse (see workers/processor). Null when it can't be read. */
async function fileCells(bucket: R2Bucket, id: string): Promise<number[] | null> {
  const obj = await bucket.get(`${id}.igc`);
  if (!obj) return null;
  const raw = await obj.arrayBuffer();
  try {
    const buf = isGzip(raw) ? await gunzipCapped(raw, MAX_FILE_BYTES) : raw;
    if (!buf) return null;
    return trackCells(trackFixes(IGCParser.parse(new TextDecoder().decode(buf), { lenient: true })));
  } catch (e) {
    console.error(`${id}: could not find its squares`, e);
    return null;
  }
}

import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { deleteOwnedFlights, ownedFlightIds } from '$lib/db';

/** R2 deletes at most this many keys per call. */
const R2_DELETE_BATCH = 1000;

/**
 * Delete flights of an account: `ids`, or all of them when null. Returns how many.
 *
 * Files first, then rows: a failure in between leaves a row without its file, which the
 * owner still sees and can delete again, rather than a public file that no row lists.
 * Only the ids read at the start are deleted, so a flight uploaded meanwhile keeps both.
 *
 * The zips of all flights already online keep these flights until the next rebuild
 * (scripts/dump.ts), as /privacy says.
 */
export async function deleteUserFlights(
  env: { DB: D1Database; BUCKET: R2Bucket },
  userId: string,
  ids: string[] | null,
): Promise<number> {
  const owned = await ownedFlightIds(env.DB, userId, ids);
  for (let i = 0; i < owned.length; i += R2_DELETE_BATCH) {
    const chunk = owned.slice(i, i + R2_DELETE_BATCH);
    await env.BUCKET.delete(chunk.map((id) => `${id}.igc`));
    await deleteOwnedFlights(env.DB, userId, chunk);
  }
  return owned.length;
}

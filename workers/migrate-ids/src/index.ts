/**
 * One-off migration to random ids (see src/lib/flight-id.ts), run by a cron every minute
 * until it logs "done". A Worker rather than a script, because renaming ~187k R2 objects
 * through the account API, paced at ~3.8 req/s, would take more than a day.
 *
 * Each flight without a `track_hash` is copied to a new R2 key, then its row switches to
 * the new id and gets its `track_hash`. Files listed as "Anonymous" are put through
 * `anonymizeIgc` on the way: the ones stored before it existed still hold the serial
 * number, comments and signature. When two rows have the same track, the one uploaded
 * first wins and the other is deleted, even if it already has a new id: until a flight is
 * migrated, the app can't recognize a re-upload of it and accepts the copy.
 *
 * Old objects are deleted only at the end, once no row is left to migrate, so the site
 * keeps working throughout and an interrupted run just resumes. Old URLs then stop
 * working, with no redirect: for an anonymous flight, the old id was computed from data
 * that is no longer published, and a redirect would let anyone check a guess against it.
 *
 * A file that is missing or unreadable is logged and left alone, and it blocks the final
 * deletion: fix or delete that row by hand, the next run carries on.
 *
 * To run it:
 *   1. npx wrangler d1 migrations apply open-igc-db --remote
 *   2. deploy the app, then npm run processor:deploy (both accept old and new ids)
 *   3. npx wrangler deploy -c workers/migrate-ids/wrangler.toml
 *   4. npx wrangler tail open-igc-migrate-ids, until it logs "done"
 *   5. npm run stats:remote (the /stats snapshot holds flight ids)
 *   6. npx wrangler delete -c workers/migrate-ids/wrangler.toml
 */
import { anonymizeIgc } from '../../../src/lib/anonymize.ts';
import { newFlightId, trackKey } from '../../../src/lib/flight-id.ts';
import { gunzipCapped, gzip, isGzip } from '../../../src/lib/gzip.ts';

interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
}

/** Same cap as MAX_FILE_BYTES in src/lib/upload.ts. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const PAGE = 100;
/** A Worker can wait on at most 6 connections at once. */
const CONCURRENCY = 6;
/** A cron that fires every minute gets 30 s of CPU. CPU time can't exceed wall time, so
 *  stopping on the clock before that means a run is never killed halfway. */
const RUN_MS = 25_000;
const OLD_KEY = /^([0-9a-f]{64})\.igc$/;
const DONE_KEY = 'ids_migrated';

interface Row {
  rid: number;
  id: string;
  pilot_name: string | null;
  uploaded_at: number;
}

interface Copied {
  old: string;
  id: string;
  uploaded_at: number;
  track_hash: string;
  /** Set only when the file was rewritten. */
  size_bytes: number | null;
}

const key = (id: string) => `${id}.igc`;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Store under a new id, never over an existing object: 40-bit ids can collide. */
async function putUnderNewId(env: Env, gz: ArrayBuffer): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newFlightId();
    const stored = await env.BUCKET.put(key(id), gz, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'text/plain; charset=utf-8', contentEncoding: 'gzip' },
    });
    if (stored) return id;
  }
  throw new Error('could not find a free id');
}

async function copyFlight(env: Env, row: Row): Promise<Copied> {
  const obj = await env.BUCKET.get(key(row.id));
  if (!obj) throw new Error('missing from R2');
  const raw = await obj.arrayBuffer();
  const plain = isGzip(raw) ? await gunzipCapped(raw, MAX_FILE_BYTES) : raw;
  if (!plain) throw new Error('inflates to more than 5 MB');
  const text = new TextDecoder().decode(plain);
  const fixes = trackKey(text);
  if (!fixes) throw new Error('no fixes');

  let gz = plain === raw ? await gzip(raw) : raw;
  let size_bytes: number | null = null;
  if (row.pilot_name === 'Anonymous') {
    const clean = new TextEncoder().encode(anonymizeIgc(text)).buffer as ArrayBuffer;
    size_bytes = clean.byteLength;
    gz = await gzip(clean);
  }
  return {
    old: row.id,
    id: await putUnderNewId(env, gz),
    uploaded_at: row.uploaded_at,
    track_hash: await sha256Hex(fixes),
    size_bytes,
  };
}

/** Returns how many rows failed. */
async function migratePage(env: Env, rows: Row[], tally: { moved: number; duplicates: number }): Promise<number> {
  const copied: (Copied | undefined)[] = new Array(rows.length);
  let failed = 0;
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < rows.length) {
        const i = next++;
        try {
          copied[i] = await copyFlight(env, rows[i]);
        } catch (e) {
          failed++;
          console.error(`${rows[i].id}: ${(e as Error).message}`);
        }
      }
    }),
  );

  const done = copied.filter((c) => c !== undefined);
  if (done.length === 0) return failed;
  const results = await env.DB.batch<{ id: string }>(
    done.flatMap((c) => [
      env.DB.prepare('DELETE FROM flights WHERE track_hash = ?1 AND uploaded_at > ?2 RETURNING id').bind(
        c.track_hash,
        c.uploaded_at,
      ),
      // OR IGNORE skips the row when its track is already stored, instead of failing the batch.
      env.DB.prepare(
        'UPDATE OR IGNORE flights SET id = ?1, track_hash = ?2, size_bytes = COALESCE(?3, size_bytes) WHERE id = ?4',
      ).bind(c.id, c.track_hash, c.size_bytes, c.old),
      env.DB.prepare('DELETE FROM flights WHERE id = ?1 AND EXISTS (SELECT 1 FROM flights WHERE track_hash = ?2)').bind(
        c.old,
        c.track_hash,
      ),
    ]),
  );
  const unused: string[] = [];
  done.forEach((c, i) => {
    for (const { id } of results[3 * i].results) {
      unused.push(key(id));
      tally.duplicates++;
      console.log(`${id}: later upload of ${c.id}, deleted`);
    }
    if (results[3 * i + 1].meta.changes > 0) tally.moved++;
    else {
      unused.push(key(c.id));
      if (results[3 * i + 2].meta.changes > 0) {
        tally.duplicates++;
        console.log(`${c.old}: duplicate, deleted`);
      }
    }
  });
  if (unused.length > 0) await env.BUCKET.delete(unused);
  return failed;
}

/** Delete every object still named after an old id. Only called when no row has one. */
async function deleteOldObjects(env: Env): Promise<number> {
  let deleted = 0;
  let cursor: string | undefined;
  do {
    const page = await env.BUCKET.list({ cursor });
    const old = page.objects.map((o) => o.key).filter((k) => OLD_KEY.test(k));
    if (old.length > 0) await env.BUCKET.delete(old);
    deleted += old.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return deleted;
}

export default {
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    if (await env.DB.prepare('SELECT 1 FROM meta WHERE key = ?').bind(DONE_KEY).first()) {
      console.log('Already done: this Worker can be deleted.');
      return;
    }

    const start = Date.now();
    const tally = { moved: 0, duplicates: 0 };
    let failed = 0;
    // Paging on rowid walks the NULL entries of idx_flights_track_hash in order, so a page
    // reads only its own rows, and rows that fail aren't picked up again in this run.
    for (let after = 0; Date.now() - start < RUN_MS;) {
      const { results: rows } = await env.DB.prepare(
        'SELECT rowid AS rid, id, pilot_name, uploaded_at FROM flights WHERE track_hash IS NULL AND rowid > ? ORDER BY rowid LIMIT ?',
      )
        .bind(after, PAGE)
        .all<Row>();
      if (rows.length === 0) break;
      failed += await migratePage(env, rows, tally);
      after = rows[rows.length - 1].rid;
    }
    console.log(`${tally.moved} moved, ${tally.duplicates} duplicates deleted, ${failed} failed`);

    // Checked in the table, not inferred from the loop: an old id left in any row means
    // its file is still needed.
    const left = await env.DB.prepare(
      'SELECT id FROM flights WHERE track_hash IS NULL OR length(id) = 64 LIMIT 1',
    ).first<string>('id');
    if (left) return;
    const deleted = await deleteOldObjects(env);
    await env.DB.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, 1)').bind(DONE_KEY).run();
    console.log(`done: ${deleted} old files deleted. Now refresh the stats and delete this Worker.`);
  },
} satisfies ExportedHandler<Env>;

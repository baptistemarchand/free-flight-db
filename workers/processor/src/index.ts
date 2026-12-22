/**
 * Processor Worker: consumes the flight-processing queue that every upload feeds
 * (src/lib/upload.ts). For each flight it reads the stored file, computes the full
 * `suspicious` bitmask and, for clean flights, the XC scores, route distance and route points, links the glider (migration
 * 0010), stores the grid squares the track crosses (migration 0023), then sets `processed_at`.
 * Until then the flight is hidden from /browse and left out of /stats.
 *
 * `processed_at IS NULL` is the source of truth, not the queue: a send can fail after
 * the upload succeeded, and messages that exhaust their retries go to a dead-letter
 * queue nobody reads. The cron sweep re-enqueues whatever is still unprocessed.
 *
 * It also sends the app's emails (`Mailer`), which Pages has no binding for.
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import IGCParser from 'igc-parser';
import { FLIGHT_ID_RE } from '../../../src/lib/flight-id.ts';
import { gliderKey, resolveGliderSql } from '../../../src/lib/glider.ts';
import { trackCells } from '../../../src/lib/grid.ts';
import { gunzipCapped, isGzip } from '../../../src/lib/gzip.ts';
import { SUSPICIOUS, suspiciousFlags, trackFixes, trackFlags } from '../../../src/lib/suspicious.ts';
import { initXcScore, scoreIgc } from '../../../scripts/lib/xcscore.ts';
import xcScoreWasm from 'rustigc-wasm/rustigc_wasm_bg.wasm';
import computeStatsSql from '../../../scripts/compute-stats.sql';

initXcScore(xcScoreWasm);

interface ProcessMessage {
  id: string;
}

interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  FLIGHT_QUEUE: Queue<ProcessMessage>;
  EMAIL: SendEmail;
}

/** Same cap as MAX_FILE_BYTES in src/lib/upload.ts: the inflated file never exceeds it. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Deliveries after which a flight is no longer scored. The solver has no budget, so a
 * track that hits cpu_ms is killed with its invocation and the message comes back: on
 * this attempt it gets UNPROCESSABLE and a processed_at instead, otherwise the retries
 * and then the cron would send it back forever. Below max_retries + 1 (wrangler.toml),
 * so the last delivery is the one that settles it. The slowest of a 5,000-file corpus
 * sample took 2.5 s locally, so a real kill is not expected.
 */
const MAX_SCORE_ATTEMPTS = 3;

/** Uploads younger than this are left to their own message, so the sweep doesn't double them. */
const SWEEP_MIN_AGE_S = 600;
const SWEEP_LIMIT = 1000;
/** Queue.sendBatch accepts at most 100 messages. */
const SEND_BATCH = 100;

/** Must match the second entry of `crons` in wrangler.toml; the other one is the sweep. */
const STATS_CRON = '5 * * * *';
/** UTC hour of the run that recomputes even when no flight was settled. */
const FORCED_STATS_HOUR = 3;

interface Outcome {
  suspicious: number | null;
  score_xcontest: number | null;
  score_ffvl: number | null;
  distance_xcontest: number | null;
  route_xcontest: string | null;
  route_xcontest_points: string | null;
  /** Grid squares of the fixes (src/lib/grid.ts), null when the file can't be read. Kept for
   *  flagged flights too: they depend on the file alone, and the search hides flagged flights. */
  cells: number[] | null;
}

const NOT_SCORED = {
  score_xcontest: null,
  score_ffvl: null,
  distance_xcontest: null,
  route_xcontest: null,
  route_xcontest_points: null,
};
const UNPROCESSABLE: Outcome = { suspicious: SUSPICIOUS.UNPROCESSABLE, ...NOT_SCORED, cells: null };

/**
 * Glitch checks, then scores for clean flights only: a glitchy track gives a
 * meaningless score. Pure CPU, so any throw here is the file's fault (or a solver bug)
 * and would fail again on retry: it maps to UNPROCESSABLE instead of a retry loop.
 */
function analyze(
  id: string,
  bytes: Uint8Array,
  row: { duration_s: number; max_altitude: number | null },
  attempt: number,
): Outcome {
  try {
    const parsed = IGCParser.parse(new TextDecoder().decode(bytes), { lenient: true });
    const fixes = trackFixes(parsed);
    const cells = trackCells(fixes);
    const suspicious = suspiciousFlags({ ...row, suspicious: trackFlags(fixes) });
    if (suspicious != null) return { suspicious, ...NOT_SCORED, cells };
    if (attempt > MAX_SCORE_ATTEMPTS) {
      console.error(`${id}: not scored, attempt ${attempt} (earlier ones likely hit cpu_ms)`);
      return { ...UNPROCESSABLE, cells };
    }
    const res = scoreIgc(bytes);
    if (!res) return { ...UNPROCESSABLE, cells };
    if (!res.scores) return { suspicious: SUSPICIOUS.NO_FLIGHT, ...NOT_SCORED, cells };
    return { suspicious: null, ...res.scores, cells };
  } catch (e) {
    console.error(`${id}: could not analyze`, e);
    return UNPROCESSABLE;
  }
}

/** I/O errors (D1, R2) propagate, so the caller retries the message. */
async function processFlight(env: Env, id: string, attempt: number): Promise<void> {
  const row = await env.DB.prepare('SELECT duration_s, max_altitude, glider_type FROM flights WHERE id = ?')
    .bind(id)
    .first<{ duration_s: number; max_altitude: number | null; glider_type: string | null }>();
  if (!row) return; // deleted since it was queued

  let outcome: Outcome;
  const obj = await env.BUCKET.get(`${id}.igc`);
  if (!obj) {
    console.error(`${id}: missing from R2`);
    outcome = UNPROCESSABLE;
  } else {
    // The binding returns the stored bytes as-is, and R2 holds gzip only.
    const raw = await obj.arrayBuffer();
    const buf = isGzip(raw) ? await gunzipCapped(raw, MAX_FILE_BYTES).catch(() => null) : raw;
    outcome = buf ? analyze(id, new Uint8Array(buf), row, attempt) : UNPROCESSABLE;
  }

  // The glider link comes from metadata, not the file, so even an unprocessable flight
  // gets one. A new alias resolves against the curated keys as it is created; a later
  // sync of data/gliders.csv re-resolves every alias.
  const key = gliderKey(row.glider_type);
  const brand = key?.brand_key ?? '';
  const model = key?.model_key ?? '';
  await env.DB.batch([
    ...(key
      ? [
          env.DB.prepare(
            `INSERT INTO glider_aliases (brand_key, model_key, glider_id)
             VALUES (?1, ?2, ${resolveGliderSql('?1', '?2')})
             ON CONFLICT (brand_key, model_key) DO NOTHING`,
          ).bind(brand, model),
        ]
      : []),
    // json_each takes the squares as one parameter, so a track's count never meets the bound
    // parameter limit. OR IGNORE: a redelivered message writes the same rows again.
    ...(outcome.cells?.length
      ? [
          env.DB.prepare(
            'INSERT OR IGNORE INTO flight_cells (cell, flight_id) SELECT value, ?1 FROM json_each(?2)',
          ).bind(id, JSON.stringify(outcome.cells)),
        ]
      : []),
    env.DB.prepare(
      `UPDATE flights SET suspicious = ?1, score_xcontest = ?2, score_ffvl = ?3, processed_at = ?4,
         glider_alias_id = (SELECT id FROM glider_aliases WHERE brand_key = ?5 AND model_key = ?6),
         distance_xcontest = ?8, route_xcontest = ?9, route_xcontest_points = ?10, cell_count = ?11,
         speed_xcontest = CASE WHEN ?8 IS NULL OR duration_s <= 0 THEN NULL
                               ELSE ROUND(?8 / (duration_s / 3600.0), 2) END
       WHERE id = ?7`,
    ).bind(
      outcome.suspicious,
      outcome.score_xcontest,
      outcome.score_ffvl,
      Math.floor(Date.now() / 1000),
      brand,
      model,
      id,
      outcome.distance_xcontest,
      outcome.route_xcontest,
      outcome.route_xcontest_points,
      outcome.cells?.length ?? null,
    ),
    // Every settled flight changes /stats, if only its count. `AND value = 0` writes the
    // row once per refresh, not once per flight.
    env.DB.prepare("UPDATE meta SET value = 1 WHERE key = 'stats_dirty' AND value = 0"),
  ]);
}

/**
 * Called by the app through its MAILER service binding (src/lib/mail.ts). A named entry
 * point, never a `fetch` handler: that one would be public, and an open mail relay.
 */
export class Mailer extends WorkerEntrypoint<Env> {
  async send(message: { to: string; subject: string; text: string }): Promise<void> {
    await this.env.EMAIL.send({
      from: { email: 'noreply@free-flight-db.org', name: 'Free Flight Database' },
      ...message,
    });
  }
}

export default {
  /**
   * One message at a time (max_batch_size = 1), so a CPU-limit kill only retries that
   * flight and the attempt count below is that flight's own.
   */
  async queue(batch: MessageBatch<ProcessMessage>, env: Env): Promise<void> {
    const seen = new Set<string>();
    for (const msg of batch.messages) {
      const id = msg.body?.id;
      if (typeof id !== 'string' || !FLIGHT_ID_RE.test(id) || seen.has(id)) {
        msg.ack();
        continue;
      }
      seen.add(id);
      try {
        await processFlight(env, id, msg.attempts);
        msg.ack();
      } catch (e) {
        console.error(`${id}: processing failed, will retry`, e);
        msg.retry();
      }
    }
  },

  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    if (event.cron === STATS_CRON)
      await refreshStats(env, new Date(event.scheduledTime).getUTCHours() === FORCED_STATS_HOUR);
    else await sweep(env);
  },
} satisfies ExportedHandler<Env, ProcessMessage>;

/** Re-enqueue unprocessed flights: failed sends, dead-lettered messages, bulk imports. */
async function sweep(env: Env): Promise<void> {
  const cutoff = Math.floor(Date.now() / 1000) - SWEEP_MIN_AGE_S;
  // A range on the partial index from migration 0009: reads only unprocessed rows.
  const { results } = await env.DB.prepare(
    'SELECT id FROM flights WHERE processed_at IS NULL AND uploaded_at < ? ORDER BY uploaded_at LIMIT ?',
  )
    .bind(cutoff, SWEEP_LIMIT)
    .all<{ id: string }>();
  for (let i = 0; i < results.length; i += SEND_BATCH) {
    await env.FLIGHT_QUEUE.sendBatch(results.slice(i, i + SEND_BATCH).map((r) => ({ body: { id: r.id } })));
  }
  if (results.length > 0) console.log(`Re-enqueued ${results.length} unprocessed flight(s).`);
}

/**
 * Recompute the `stats` row when a flight was settled since the last run, or once a day
 * whatever the flag says: backfills, glider syncs and migrations change stats without
 * going through processFlight. The flag is cleared before computing, so a flight settled
 * during the recompute sets it again for the next run.
 */
async function refreshStats(env: Env, force: boolean): Promise<void> {
  const flag = await env.DB.prepare("SELECT value FROM meta WHERE key = 'stats_dirty'").first<{ value: number }>();
  // Same policy as getFlightCount: a missing row means an unapplied migration, and
  // recomputing every hour regardless would hide it.
  if (!flag) throw new Error('meta.stats_dirty is missing: apply migration 0024');
  if (flag.value === 0 && !force) return;
  await env.DB.prepare("UPDATE meta SET value = 0 WHERE key = 'stats_dirty'").run();
  try {
    await env.DB.prepare(computeStatsSql).run();
  } catch (e) {
    await env.DB.prepare("UPDATE meta SET value = 1 WHERE key = 'stats_dirty'").run();
    throw e;
  }
  console.log(`Stats recomputed${flag.value === 0 ? ' (daily run)' : ''}.`);
}

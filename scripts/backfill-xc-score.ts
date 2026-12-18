/**
 * Fill `score_xcontest` / `score_ffvl` (migration 0008), `distance_xcontest` /
 * `route_xcontest` (migration 0015) and `route_xcontest_points` (migration 0021) with rustigc, for corpus-wide (re)scoring.
 * New uploads get them from workers/processor; this is for existing rows and rule changes.
 *
 * Same shape as backfill-suspicious.ts / backfill-takeoff-time.ts, which explain the
 * choices in detail (local corpus over R2, track_hash recomputed from the same gunzip, many rows
 * folded into one validated `WITH v(...) AS (VALUES ...) UPDATE ... FROM v`). What differs:
 *
 *  - The target set is read first, and only target files are solved. Hashing the whole
 *    corpus is minutes; solving it is ~1.5 h of CPU (~30 ms per flight on average, a
 *    few seconds for the slowest), so a periodic run must not re-solve flights that
 *    already have a score.
 *    `WHERE distance_xcontest IS NULL` with keyset paging on `id` is a range seek on
 *    `idx_flights_distance_xcontest_id`: it reads only the unscored rows. The four
 *    columns are always written together, so one of them is enough to find the gap; the
 *    distance is the one to use because rows scored before migration 0015 have a score
 *    but no distance.
 *  - Suspicious flights (`suspicious IS NOT NULL`) are never scored: their glitches
 *    (teleporting fixes, clock jumps) make the score meaningless, and they are excluded
 *    from /stats anyway. Each run first clears the scores of flagged flights, since a
 *    flag can arrive after the score (a new rule, then `backfill-suspicious.ts`); so
 *    run that one first. If a flag is later cleared, the next run scores the flight.
 *  - Results are written as they come, not at the end: a first full pass runs for many minutes,
 *    and a crash must not lose what was already solved. Resume is just re-running.
 *  - A track with no detected flight is flagged NO_FLIGHT (src/lib/suspicious.ts) and
 *    keeps NULL scores, as the processor does. It is then suspicious, so no later run
 *    targets it again, even after a scorer upgrade: clear the bit by hand for that.
 *  - `--missing-points` targets the scored flights that have no route points instead: the
 *    rows scored before migration 0021. It reads every non-suspicious row once (there is no
 *    index on the column), so it is for that one pass, not for periodic runs. Resume is
 *    re-running, like the default mode.
 *  - `<dir>` is optional. Without it every target is fetched from R2, which is what a
 *    periodic run wants (the new flights are not in the local corpus anyway).
 *
 * Run `npm run stats:remote` afterwards: /stats only changes when the snapshot does.
 *
 * Usage:
 *   npx tsx scripts/backfill-xc-score.ts [<dir>] [--recursive] [--workers=N]
 *       [--concurrency=8] [--max-files=N] [--rescore | --missing-points] [--dry-run]
 *
 * Auth (env or a gitignored scripts/import.env):
 *   CLOUDFLARE_API_TOKEN   token with D1:Edit + Workers R2 Storage:Read
 *   CLOUDFLARE_ACCOUNT_ID  your account id
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { FLIGHT_ID_RE } from '../src/lib/flight-id.ts';
import { SUSPICIOUS } from '../src/lib/suspicious.ts';
import { isXcRoute, parseRoutePoints, type XcRoute } from '../src/lib/xc-route.ts';
import { D1_DATABASE_ID, R2_BUCKET, loadEnvFile, d1Query, d1Exec, r2Get, runPool, type Creds } from './lib/cf-api.ts';
import { findIgcFiles, trackHash } from './lib/local-igc.ts';
import { initXcScore, scoreIgc, type XcScoreResult } from './lib/xcscore.ts';

initXcScore(readFileSync(createRequire(import.meta.url).resolve('rustigc-wasm/rustigc_wasm_bg.wasm')));

const D1_PAGE_SIZE = 10_000;
/** ~250 bytes of SQL per row with the route points, so 250 rows stay under D1's 100 KB statement limit. */
const CHUNK_ROWS = 250;
const MAX_CONSECUTIVE_FAILURES = 3;
/** Solving is slow, so workers report often enough for progress and incremental writes. */
const WORKER_FLUSH_MS = 5_000;

/** The scores are all null when no flight was detected (NO_FLIGHT). */
interface Scored {
  id: string;
  x: number | null;
  f: number | null;
  /** Km of the XContest route. */
  d: number | null;
  r: XcRoute | null;
  /** Route points, as `encodeRoutePoints` stores them. */
  p: string | null;
  ms: number;
  source: string;
}

function toScored(id: string, res: XcScoreResult, source: string): Scored {
  if (!res.scores) return { id, x: null, f: null, d: null, r: null, p: null, ms: res.elapsedMs, source };
  const { score_xcontest: x, score_ffvl: f, distance_xcontest: d, route_xcontest: r } = res.scores;
  return { id, x, f, d, r, p: res.scores.route_xcontest_points, ms: res.elapsedMs, source };
}

// --- Worker: hash a shard of the local corpus, solve the target files ---------------
interface WorkerInput {
  paths: string[];
  /** track_hash → id of the flights to score. */
  targets: Map<string, string>;
}
interface WorkerReport {
  rows: Scored[];
  scanned: number;
  failed: string[];
}

function runWorker(): void {
  const { paths, targets } = workerData as WorkerInput;
  const port = parentPort!;
  let report: WorkerReport = { rows: [], scanned: 0, failed: [] };
  let lastFlush = Date.now();
  const flush = () => {
    port.postMessage(report);
    report = { rows: [], scanned: 0, failed: [] };
    lastFlush = Date.now();
  };

  for (const path of paths) {
    try {
      const bytes = gunzipSync(readFileSync(path));
      const track = trackHash(new TextDecoder().decode(bytes));
      const id = targets.get(track);
      // A duplicate file of the same track would be solved twice; dropping it here
      // keeps that to one per worker.
      if (id !== undefined) {
        targets.delete(track);
        const res = scoreIgc(bytes);
        if (res) report.rows.push(toScored(id, res, path));
        else report.failed.push(path);
      }
    } catch (e) {
      report.failed.push(`${path}: ${(e as Error).message}`);
    }
    report.scanned++;
    if (Date.now() - lastFlush >= WORKER_FLUSH_MS) flush();
  }
  flush();
}

// --- CLI --------------------------------------------------------------------------
interface Args {
  dir: string | null;
  recursive: boolean;
  workers: number;
  concurrency: number;
  maxFiles: number | null;
  rescore: boolean;
  missingPoints: boolean;
  dryRun: boolean;
}

const usage = () =>
  'Usage: npx tsx scripts/backfill-xc-score.ts [<dir>] [--recursive] [--workers=N]\n' +
  '       [--concurrency=8] [--max-files=N] [--rescore | --missing-points] [--dry-run]';

function fail(msg: string): never {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const args: Omit<Args, 'dir'> = {
    recursive: false,
    workers: Math.max(1, availableParallelism() - 1),
    concurrency: 8,
    maxFiles: null,
    rescore: false,
    missingPoints: false,
    dryRun: false,
  };
  for (const a of argv) {
    if (a === '--recursive') args.recursive = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--rescore') args.rescore = true;
    else if (a === '--missing-points') args.missingPoints = true;
    else if (a.startsWith('--workers=')) args.workers = Math.max(1, Number(a.slice(10)) || 1);
    else if (a.startsWith('--concurrency=')) args.concurrency = Math.max(1, Number(a.slice(14)) || 8);
    else if (a.startsWith('--max-files=')) args.maxFiles = Math.max(0, Number(a.slice(12)) || 0);
    else if (a.startsWith('--')) fail(`Unknown flag: ${a}\n${usage()}`);
    else positional.push(a);
  }
  if (positional.length > 1) fail('Expected at most one <dir> argument.\n' + usage());
  if (args.rescore && args.missingPoints) fail('--rescore and --missing-points exclude each other.');
  return { dir: positional[0] ?? null, ...args };
}

// --- Target set ---------------------------------------------------------------------
/** Keyset paging, not OFFSET: OFFSET re-walks every skipped row on each page. */
/** id → track_hash. */
type TargetMode = 'unscored' | 'rescore' | 'missing-points';

const TARGET_WHERE: Record<TargetMode, string> = {
  unscored: 'distance_xcontest IS NULL AND ',
  rescore: '',
  'missing-points': 'distance_xcontest IS NOT NULL AND route_xcontest_points IS NULL AND ',
};

async function fetchTargets(creds: Creds, mode: TargetMode): Promise<Map<string, string | null>> {
  const targets = new Map<string, string | null>();
  const where = `suspicious IS NULL AND ${TARGET_WHERE[mode]}id > ?`;
  for (let after = ''; ;) {
    const page = await d1Query<{ id: string; track_hash: string | null }>(
      creds,
      D1_DATABASE_ID,
      `SELECT id, track_hash FROM flights WHERE ${where} ORDER BY id LIMIT ?`,
      [after, D1_PAGE_SIZE],
    );
    for (const r of page) targets.set(r.id, r.track_hash);
    if (page.length < D1_PAGE_SIZE) return targets;
    after = page[page.length - 1].id;
  }
}

// --- Flagged flights ----------------------------------------------------------------
/**
 * `suspicious IS NOT NULL` is the predicate of the partial index from migration 0006,
 * so this reads only the few hundred flagged rows, not the table. The four columns are
 * written together, so a flagged row with a distance also has a score.
 */
const FLAGGED_SCORED = 'suspicious IS NOT NULL AND score_xcontest IS NOT NULL';

async function clearFlaggedScores(creds: Creds, dryRun: boolean): Promise<void> {
  if (dryRun) {
    const [row] = await d1Query<{ n: number }>(
      creds,
      D1_DATABASE_ID,
      `SELECT COUNT(*) AS n FROM flights WHERE ${FLAGGED_SCORED}`,
    );
    console.log(`Would clear the scores of ${row?.n ?? 0} flagged flight(s).`);
    return;
  }
  const meta = await d1Exec(
    creds,
    D1_DATABASE_ID,
    `UPDATE flights SET score_xcontest = NULL, score_ffvl = NULL, distance_xcontest = NULL, route_xcontest = NULL,
            route_xcontest_points = NULL, speed_xcontest = NULL
     WHERE ${FLAGGED_SCORED}`,
  );
  console.log(`Cleared the scores of ${meta.changes ?? 0} flagged flight(s).`);
}

// --- Writes -------------------------------------------------------------------------
/** No league scores or route km in the thousands; anything outside this is a bug, not a flight. */
const validScore = (n: number | null): n is number => n !== null && Number.isFinite(n) && n >= 0 && n < 100_000;
const isNoFlight = (r: Scored) => r.x === null && r.f === null && r.d === null && r.r === null && r.p === null;
/**
 * Route points are inlined as a SQL literal: they must parse to the expected shape and
 * hold no character beyond what `encodeRoutePoints` writes (no quote among them).
 */
const validPoints = (p: string | null) =>
  p === null || (/^[-0-9.,[\]{}":a-z]+$/.test(p) && parseRoutePoints(p) !== null);
const sqlNum = (n: number | null) => (n === null ? 'NULL' : n.toFixed(2));

function chunkSql(rows: Scored[]): string {
  // Every inlined value is validated before it gets here (see `Writer.add`): the id
  // against FLIGHT_ID_RE, the numbers as finite values printed by toFixed (or all four
  // NULL for a no-flight row), the route against the XC_ROUTES codes, the points by
  // `validPoints`.
  const tuples = rows
    .map(
      (r) =>
        `('${r.id}',${sqlNum(r.x)},${sqlNum(r.f)},${sqlNum(r.d)},${r.r ? `'${r.r}'` : 'NULL'},${r.p ? `'${r.p}'` : 'NULL'})`,
    )
    .join(',');
  return (
    `WITH v(id, x, f, d, r, p) AS (VALUES ${tuples})\n` +
    'UPDATE flights SET score_xcontest = v.x, score_ffvl = v.f, distance_xcontest = v.d, route_xcontest = v.r,\n' +
    '  route_xcontest_points = v.p,\n' +
    `  suspicious = CASE WHEN v.x IS NULL THEN COALESCE(flights.suspicious, 0) | ${SUSPICIOUS.NO_FLIGHT}\n` +
    '                    ELSE flights.suspicious END,\n' +
    '  speed_xcontest = CASE WHEN v.d IS NULL OR flights.duration_s <= 0 THEN NULL\n' +
    '                        ELSE ROUND(v.d / (flights.duration_s / 3600.0), 2) END\n' +
    'FROM v WHERE flights.id = v.id'
  );
}

/** Buffers rows and writes them in chunks, one request at a time, as they arrive. */
class Writer {
  private pending: Scored[] = [];
  private chain: Promise<void> = Promise.resolve();
  private consecutiveFailures = 0;
  written = 0;
  rejected = 0;
  aborted = false;

  constructor(
    private creds: Creds,
    private dryRun: boolean,
  ) {}

  add(r: Scored): void {
    if (
      !FLIGHT_ID_RE.test(r.id) ||
      (!isNoFlight(r) &&
        (!validScore(r.x) ||
          !validScore(r.f) ||
          !validScore(r.d) ||
          (r.r !== null && !isXcRoute(r.r)) ||
          !validPoints(r.p)))
    ) {
      console.error(`  ✗ ${r.id}: invalid score ${r.x} / ${r.f} / ${r.d} km / ${r.r} / ${r.p}, skipped`);
      this.rejected++;
      return;
    }
    this.pending.push(r);
    if (this.pending.length >= CHUNK_ROWS) this.send(this.pending.splice(0, CHUNK_ROWS));
  }

  private send(chunk: Scored[]): void {
    if (this.dryRun) {
      if (this.written === 0) console.log(`Chunk shape:\n\n${chunkSql(chunk.slice(0, 3))}\n`);
      this.written += chunk.length;
      return;
    }
    this.chain = this.chain.then(async () => {
      if (this.aborted) return;
      try {
        const meta = await d1Exec(this.creds, D1_DATABASE_ID, chunkSql(chunk));
        this.written += meta.changes ?? chunk.length;
        this.consecutiveFailures = 0;
      } catch (e) {
        console.error(`  ✗ write of ${chunk.length} row(s) failed: ${(e as Error).message}`);
        if (++this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          console.error(`Aborting after ${MAX_CONSECUTIVE_FAILURES} consecutive failures; re-run to resume.`);
          this.aborted = true;
        }
      }
    });
  }

  async flush(): Promise<void> {
    if (this.pending.length > 0) this.send(this.pending.splice(0));
    await this.chain;
  }
}

// --- Report -------------------------------------------------------------------------
class Tally {
  solved = 0;
  noFlight = 0;
  totalMs = 0;
  slowest: Scored[] = [];

  add(r: Scored): void {
    this.solved++;
    if (isNoFlight(r)) this.noFlight++;
    this.totalMs += r.ms;
    this.slowest.push(r);
    this.slowest.sort((a, b) => b.ms - a.ms);
    this.slowest.length = Math.min(this.slowest.length, 5);
  }

  print(): void {
    const avg = this.solved ? Math.round(this.totalMs / this.solved) : 0;
    console.log(`  ${this.solved} solved (${this.noFlight} with no flight, flagged NO_FLIGHT), avg ${avg} ms.`);
    for (const r of this.slowest) console.log(`    ${r.ms} ms  ${r.source}`);
  }
}

// --- Main ---------------------------------------------------------------------------
async function scanCorpus(args: Args, targets: Map<string, string | null>, onRow: (r: Scored) => void): Promise<void> {
  const files = await findIgcFiles(args.dir!, args.recursive);
  const paths = args.maxFiles == null ? files : files.slice(0, args.maxFiles);
  const n = Math.min(args.workers, paths.length);
  console.log(`Scanning ${paths.length} local file(s) across ${n} worker(s)…`);

  let scanned = 0;
  let failed = 0;
  let nextLog = 10_000;
  const shardTargets = new Map([...targets].flatMap(([id, track]) => (track == null ? [] : [[track, id]])));
  await Promise.all(
    Array.from({ length: n }, (_, k) => {
      // Stride sharding, as in backfill-takeoff-time.ts: file sizes drift by era.
      const shard = paths.filter((_, i) => i % n === k);
      return new Promise<void>((resolve, reject) => {
        const input: WorkerInput = { paths: shard, targets: shardTargets };
        const worker = new Worker(new URL(import.meta.url), { workerData: input });
        worker.on('message', (m: WorkerReport) => {
          for (const r of m.rows) onRow(r);
          for (const f of m.failed) console.error(`  ✗ ${f}`);
          failed += m.failed.length;
          scanned += m.scanned;
          if (scanned >= nextLog) {
            console.log(`  …${scanned}/${paths.length} scanned`);
            nextLog = scanned + 10_000;
          }
        });
        worker.on('error', reject);
        worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited with ${code}`))));
      });
    }),
  );
  console.log(`  local scan done (${failed} file(s) failed).`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await loadEnvFile();
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !accountId)
    fail('Missing CLOUDFLARE_API_TOKEN and/or CLOUDFLARE_ACCOUNT_ID (env or scripts/import.env).');
  const creds: Creds = { token, accountId };

  await clearFlaggedScores(creds, args.dryRun);

  const mode: TargetMode = args.rescore ? 'rescore' : args.missingPoints ? 'missing-points' : 'unscored';
  console.log(
    {
      rescore: 'Fetching every non-suspicious flight id…',
      'missing-points': 'Fetching scored flight ids with no route points…',
      unscored: 'Fetching unscored, non-suspicious flight ids…',
    }[mode],
  );
  const targets = await fetchTargets(creds, mode);
  console.log(`${targets.size} flight(s) to score.`);
  if (targets.size === 0) return;

  const writer = new Writer(creds, args.dryRun);
  const tally = new Tally();
  const done = new Set<string>();
  const onRow = (r: Scored) => {
    if (done.has(r.id)) return; // the same track in several local files
    done.add(r.id);
    tally.add(r);
    writer.add(r);
    if (tally.solved % 1000 === 0) console.log(`  …${tally.solved}/${targets.size} solved`);
  };

  if (args.dir) await scanCorpus(args, targets, onRow);

  // R2 for the rest. `--max-files` is a local-only trial, so it skips R2.
  const misses = args.maxFiles == null ? [...targets.keys()].filter((id) => !done.has(id)) : [];
  let unresolved = 0;
  if (misses.length > 0 && !writer.aborted) {
    console.log(`Fetching ${misses.length} flight(s) from R2…`);
    // Downloads overlap; solving is synchronous, so it still runs one flight at a time.
    await runPool(misses, args.concurrency, async (id) => {
      if (writer.aborted) return;
      try {
        const obj = await r2Get(creds, R2_BUCKET, `${id}.igc`);
        const res = obj && scoreIgc(new Uint8Array(obj.body));
        if (res) {
          onRow(toScored(id, res, `r2:${id}`));
          return;
        }
        console.error(`  ✗ ${id}: ${obj ? 'unparseable' : 'missing from R2'}`);
      } catch (e) {
        console.error(`  ✗ ${id}: ${(e as Error).message}`);
      }
      unresolved++;
    });
  }

  await writer.flush();
  tally.print();
  const verb = args.dryRun ? 'would be written' : 'written';
  console.log(`\n${writer.written} row(s) ${verb}; ${unresolved} unresolved, ${writer.rejected} rejected.`);
  if (args.dryRun) console.log('=== DRY RUN — no writes performed ===');
  else console.log('=== Done. Now run `npm run stats:remote`. ===');
  if (unresolved > 0 || writer.rejected > 0 || writer.aborted) process.exitCode = 1;
}

if (isMainThread) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  runWorker();
}

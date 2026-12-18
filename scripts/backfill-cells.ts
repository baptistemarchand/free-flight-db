/**
 * Fill flight_cells and `cell_count` (migration 0023), the 1 km grid squares behind
 * "passes through" on /browse. New uploads get them from workers/processor; this is for the
 * rows processed before it did, and for a rebuild after a change to src/lib/grid.ts.
 *
 * Same shape as backfill-xc-score.ts, which explains the choices (local corpus over R2,
 * track_hash recomputed from the same gunzip, writes folded into validated literals, written
 * as they come, resume by re-running). What differs:
 *
 *  - Targets are processed flights with `cell_count IS NULL`, except UNPROCESSABLE ones (no
 *    readable track). Flagged flights get squares too: they depend on the file alone, and
 *    the search hides flagged flights. There is no index on the column, so fetching the
 *    targets reads the table once.
 *  - Each chunk is two requests: the squares, then the counts. A run cut in between leaves
 *    the counts NULL, so the next run writes the same squares again (OR IGNORE) and the counts.
 *  - `--forget <id>` deletes one flight's squares, for a removal request: it reads the file
 *    from R2 and deletes those (cell, flight_id) pairs by their key, since a delete by
 *    flight_id alone would scan the whole table. Run it before the file is deleted.
 *
 * Usage:
 *   npx tsx scripts/backfill-cells.ts [<dir>] [--recursive] [--workers=N]
 *       [--concurrency=8] [--max-files=N] [--dry-run]
 *   npx tsx scripts/backfill-cells.ts --forget <id> [--dry-run]
 *
 * Auth (env or a gitignored scripts/import.env):
 *   CLOUDFLARE_API_TOKEN   token with D1:Edit + Workers R2 Storage:Read
 *   CLOUDFLARE_ACCOUNT_ID  your account id
 */
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import IGCParser from 'igc-parser';
import { FLIGHT_ID_RE } from '../src/lib/flight-id.ts';
import { trackCells } from '../src/lib/grid.ts';
import { SUSPICIOUS, trackFixes } from '../src/lib/suspicious.ts';
import { D1_DATABASE_ID, R2_BUCKET, loadEnvFile, d1Query, d1Exec, r2Get, runPool, type Creds } from './lib/cf-api.ts';
import { findIgcFiles, trackHash } from './lib/local-igc.ts';

const D1_PAGE_SIZE = 10_000;
/** Bytes of square ids per request, under D1's 100 KB statement limit with room for the SQL around them. */
const CHUNK_BYTES = 90_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const WORKER_FLUSH_MS = 5_000;

interface Cells {
  id: string;
  cells: number[];
  source: string;
}

/** Same parse as the processor, so both store the same squares for a file. */
function cellsOf(text: string): number[] {
  return trackCells(trackFixes(IGCParser.parse(text, { lenient: true })));
}

// --- Worker: hash a shard of the local corpus, compute the target files' squares ---
interface WorkerInput {
  paths: string[];
  /** track_hash → id of the flights to fill. */
  targets: Map<string, string>;
}
interface WorkerReport {
  rows: Cells[];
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
      const text = new TextDecoder().decode(gunzipSync(readFileSync(path)));
      const track = trackHash(text);
      const id = targets.get(track);
      if (id !== undefined) {
        targets.delete(track);
        report.rows.push({ id, cells: cellsOf(text), source: path });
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
  forget: string | null;
  dryRun: boolean;
}

const usage = () =>
  'Usage: npx tsx scripts/backfill-cells.ts [<dir>] [--recursive] [--workers=N]\n' +
  '       [--concurrency=8] [--max-files=N] [--dry-run]\n' +
  '       npx tsx scripts/backfill-cells.ts --forget <id> [--dry-run]';

function fail(msg: string): never {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const args: Omit<Args, 'dir' | 'forget'> = {
    recursive: false,
    workers: Math.max(1, availableParallelism() - 1),
    concurrency: 8,
    maxFiles: null,
    dryRun: false,
  };
  let forget = false;
  for (const a of argv) {
    if (a === '--recursive') args.recursive = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--forget') forget = true;
    else if (a.startsWith('--workers=')) args.workers = Math.max(1, Number(a.slice(10)) || 1);
    else if (a.startsWith('--concurrency=')) args.concurrency = Math.max(1, Number(a.slice(14)) || 8);
    else if (a.startsWith('--max-files=')) args.maxFiles = Math.max(0, Number(a.slice(12)) || 0);
    else if (a.startsWith('--')) fail(`Unknown flag: ${a}\n${usage()}`);
    else positional.push(a);
  }
  if (positional.length > 1) fail('Expected at most one argument.\n' + usage());
  if (forget) {
    const id = positional[0];
    if (!id || !FLIGHT_ID_RE.test(id)) fail('--forget needs a flight id.\n' + usage());
    return { dir: null, forget: id, ...args };
  }
  return { dir: positional[0] ?? null, forget: null, ...args };
}

// --- Target set ---------------------------------------------------------------------
/** id → track_hash. Keyset paging, not OFFSET: OFFSET re-walks every skipped row on each page. */
async function fetchTargets(creds: Creds): Promise<Map<string, string | null>> {
  const targets = new Map<string, string | null>();
  const where =
    'processed_at IS NOT NULL AND cell_count IS NULL AND ' +
    `(suspicious IS NULL OR suspicious & ${SUSPICIOUS.UNPROCESSABLE} = 0) AND id > ?`;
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

// --- Writes -------------------------------------------------------------------------
const validCell = (c: number) => Number.isSafeInteger(c) && c >= 0;
const cellsJson = (r: Cells) => `[${r.cells.join(',')}]`;

// Every inlined value is validated before it gets here (see `Writer.add`): the id against
// FLIGHT_ID_RE, the squares as non-negative integers, the counts as array lengths.
function cellsSql(rows: Cells[]): string {
  const tuples = rows.map((r) => `('${r.id}','${cellsJson(r)}')`).join(',');
  return (
    `WITH v(id, cells) AS (VALUES ${tuples})\n` +
    'INSERT OR IGNORE INTO flight_cells (cell, flight_id) SELECT j.value, v.id FROM v, json_each(v.cells) j'
  );
}

function countsSql(rows: Cells[]): string {
  const tuples = rows.map((r) => `('${r.id}',${r.cells.length})`).join(',');
  return `WITH v(id, n) AS (VALUES ${tuples})\nUPDATE flights SET cell_count = v.n FROM v WHERE flights.id = v.id`;
}

/** Buffers flights and writes them in chunks, one chunk at a time, as they arrive. */
class Writer {
  private pending: Cells[] = [];
  private pendingBytes = 0;
  private chain: Promise<void> = Promise.resolve();
  private consecutiveFailures = 0;
  flights = 0;
  cells = 0;
  rejected = 0;
  aborted = false;

  constructor(
    private creds: Creds,
    private dryRun: boolean,
  ) {}

  add(r: Cells): void {
    const bytes = cellsJson(r).length + 20;
    if (!FLIGHT_ID_RE.test(r.id) || !r.cells.every(validCell) || bytes > CHUNK_BYTES) {
      console.error(`  ✗ ${r.id}: invalid id, or ${r.cells.length} squares that don't fit a request, skipped`);
      this.rejected++;
      return;
    }
    if (this.pendingBytes + bytes > CHUNK_BYTES) this.send();
    this.pending.push(r);
    this.pendingBytes += bytes;
  }

  private send(): void {
    const chunk = this.pending.splice(0);
    this.pendingBytes = 0;
    if (chunk.length === 0) return;
    const withCells = chunk.filter((r) => r.cells.length > 0);
    if (this.dryRun) {
      if (this.flights === 0)
        console.log(`Chunk shape:\n\n${cellsSql(withCells.slice(0, 2))}\n\n${countsSql(chunk.slice(0, 2))}\n`);
      this.count(chunk);
      return;
    }
    this.chain = this.chain.then(async () => {
      if (this.aborted) return;
      try {
        // Squares first: the count is what marks a flight done.
        if (withCells.length > 0) await d1Exec(this.creds, D1_DATABASE_ID, cellsSql(withCells));
        await d1Exec(this.creds, D1_DATABASE_ID, countsSql(chunk));
        this.count(chunk);
        this.consecutiveFailures = 0;
      } catch (e) {
        console.error(`  ✗ write of ${chunk.length} flight(s) failed: ${(e as Error).message}`);
        if (++this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          console.error(`Aborting after ${MAX_CONSECUTIVE_FAILURES} consecutive failures; re-run to resume.`);
          this.aborted = true;
        }
      }
    });
  }

  private count(chunk: Cells[]): void {
    this.flights += chunk.length;
    for (const r of chunk) this.cells += r.cells.length;
  }

  async flush(): Promise<void> {
    this.send();
    await this.chain;
  }
}

// --- Forget -------------------------------------------------------------------------
async function forget(creds: Creds, id: string, dryRun: boolean): Promise<void> {
  const obj = await r2Get(creds, R2_BUCKET, `${id}.igc`);
  if (!obj) fail(`${id}.igc is not in R2: its squares can only be found from the file.`);
  const cells = JSON.stringify(cellsOf(new TextDecoder().decode(obj.body)));
  // `cell IN (…) AND flight_id = ?` seeks each (cell, flight_id) key.
  const match = 'flight_id = ?1 AND cell IN (SELECT value FROM json_each(?2))';
  if (dryRun) {
    const [row] = await d1Query<{ n: number }>(
      creds,
      D1_DATABASE_ID,
      `SELECT COUNT(*) AS n FROM flight_cells WHERE ${match}`,
      [id, cells],
    );
    console.log(`Would delete ${row?.n ?? 0} square(s) of ${id}.`);
    return;
  }
  const deleted = await d1Query(creds, D1_DATABASE_ID, `DELETE FROM flight_cells WHERE ${match} RETURNING cell`, [
    id,
    cells,
  ]);
  await d1Query(creds, D1_DATABASE_ID, 'UPDATE flights SET cell_count = NULL WHERE id = ?', [id]);
  console.log(`Deleted ${deleted.length} square(s) of ${id}. Its file can go now.`);
}

// --- Main ---------------------------------------------------------------------------
async function scanCorpus(args: Args, targets: Map<string, string | null>, onRow: (r: Cells) => void): Promise<void> {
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

  if (args.forget) return forget(creds, args.forget, args.dryRun);

  console.log('Fetching processed flight ids with no squares…');
  const targets = await fetchTargets(creds);
  console.log(`${targets.size} flight(s) to fill.`);
  if (targets.size === 0) return;

  const writer = new Writer(creds, args.dryRun);
  const done = new Set<string>();
  const onRow = (r: Cells) => {
    if (done.has(r.id)) return; // the same track in several local files
    done.add(r.id);
    writer.add(r);
    if (done.size % 10_000 === 0) console.log(`  …${done.size}/${targets.size} computed`);
  };

  if (args.dir) await scanCorpus(args, targets, onRow);

  // R2 for the rest, through the paced account API. `--max-files` is a local-only trial, so it skips R2.
  const misses = args.maxFiles == null ? [...targets.keys()].filter((id) => !done.has(id)) : [];
  let unresolved = 0;
  if (misses.length > 0 && args.dryRun) {
    console.log(`${misses.length} flight(s) are not in the local corpus and would be fetched from R2.`);
  } else if (misses.length > 0 && !writer.aborted) {
    console.log(`Fetching ${misses.length} flight(s) from R2…`);
    await runPool(misses, args.concurrency, async (id) => {
      if (writer.aborted) return;
      try {
        const obj = await r2Get(creds, R2_BUCKET, `${id}.igc`);
        if (obj) {
          onRow({ id, cells: cellsOf(new TextDecoder().decode(obj.body)), source: `r2:${id}` });
          return;
        }
        console.error(`  ✗ ${id}: missing from R2`);
      } catch (e) {
        console.error(`  ✗ ${id}: ${(e as Error).message}`);
      }
      unresolved++;
    });
  }

  await writer.flush();
  const verb = args.dryRun ? 'would be written' : 'written';
  console.log(
    `\n${writer.flights} flight(s), ${writer.cells} square(s) ${verb}; ${unresolved} unresolved, ${writer.rejected} rejected.`,
  );
  if (args.dryRun) console.log('=== DRY RUN — no writes performed ===');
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

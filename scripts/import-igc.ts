/**
 * Bulk-import local `.igc` files straight into production D1 + R2 via the
 * Cloudflare REST API — bypassing the deployed Worker (whose free-plan per-request
 * limits 503 under load, see scripts/upload-igc.sh).
 *
 * Parsing/validation/hashing run locally and MUST match the Worker exactly, so we
 * reuse the repo's own `extractMetadata`, `trackKey` and `anonymizeIgc` verbatim, and
 * reproduce the ingest orchestration from src/lib/upload.ts (`ingestIgc`) and the insert
 * SQL from src/lib/db.ts (`insertFlight`). Rows land unprocessed (`processed_at IS NULL`),
 * and workers/processor's cron queues them for glitch checks and XC scores; nothing is
 * enqueued from here. Flights already stored are recognized by `track_hash`.
 *
 * The local `.igc` files this script reads are themselves already gzip-compressed
 * (matching what the Worker now stores in R2 — see src/lib/upload.ts). They're
 * gunzipped in memory just to parse/hash/strip headers; for a `--named` import the
 * original gzip bytes are uploaded unchanged (no recompression). Anonymous imports
 * (the default, i.e. without `--named`) recompress instead, because
 * anonymizing changes the bytes that need to end up in R2.
 *
 * Usage:
 *   npx tsx scripts/import-igc.ts <dir> [--named] [--recursive] \
 *       [--concurrency=8] [--limit=N] [--dry-run]
 *
 * Auth (env or a gitignored scripts/import.env):
 *   CLOUDFLARE_API_TOKEN   token with D1:Edit + Workers R2 Storage:Edit
 *   CLOUDFLARE_ACCOUNT_ID  your account id
 */
import { readFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { newFlightId } from '../src/lib/flight-id.ts';
import { anonymizeIgc, extractMetadata, type FlightMetadata } from '../src/lib/igc.ts';
import { D1_DATABASE_ID, R2_BUCKET, loadEnvFile, d1Query, r2PutGzip, runPool, type Creds } from './lib/cf-api.ts';
import { trackHash, findIgcFiles } from './lib/local-igc.ts';

const MAX_FILE_BYTES = 5 * 1024 * 1024; // keep in sync with src/lib/upload.ts

// --- Types ---------------------------------------------------------------------
type Flight = FlightMetadata & { id: string; size_bytes: number; uploaded_at: number; track_hash: string };

interface Args {
  dir: string;
  named: boolean;
  recursive: boolean;
  concurrency: number;
  limit: number | null;
  dryRun: boolean;
}

// --- Arg parsing ---------------------------------------------------------------
function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  let named = false;
  let recursive = false;
  let dryRun = false;
  let concurrency = 8;
  let limit: number | null = null;

  for (const a of argv) {
    if (a === '--named') named = true;
    else if (a === '--recursive') recursive = true;
    else if (a === '--dry-run') dryRun = true;
    else if (a.startsWith('--concurrency=')) concurrency = Math.max(1, Number(a.slice(14)) || 8);
    else if (a.startsWith('--limit=')) limit = Math.max(0, Number(a.slice(8)) || 0);
    else if (a.startsWith('--')) fail(`Unknown flag: ${a}`);
    else positional.push(a);
  }

  if (positional.length !== 1) fail('Expected exactly one <dir> argument.\n' + usage());
  return { dir: positional[0], named, recursive, concurrency, limit, dryRun };
}

const usage = () =>
  'Usage: npx tsx scripts/import-igc.ts <dir> [--named] [--recursive] [--concurrency=8] [--limit=N] [--dry-run]';

function fail(msg: string): never {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

// --- Ingest (mirror of src/lib/upload.ts, minus the bindings) ------------------
// Flights already in D1 are skipped before this runs (see `known`). No ON CONFLICT: a
// taken id or a flight uploaded meanwhile must fail loudly here, before the R2 put.
const INSERT_SQL = `INSERT INTO flights
    (id, flight_date, pilot_name, takeoff_lat, takeoff_lon, landing_lat, landing_lon,
     duration_s, max_altitude, point_count, glider_type, size_bytes, uploaded_at,
     takeoff_hour, takeoff_tz, track_hash)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const insertParams = (f: Flight): unknown[] => [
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
];

// --- Main ----------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  await loadEnvFile();

  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!args.dryRun && (!token || !accountId)) {
    fail(
      'Missing CLOUDFLARE_API_TOKEN and/or CLOUDFLARE_ACCOUNT_ID.\n' +
        'Set them in the environment or in a gitignored scripts/import.env file.\n' +
        '(A --dry-run needs no credentials.)',
    );
  }
  const creds: Creds = { token: token ?? '', accountId: accountId ?? '' };
  const anonymous = !args.named;
  const uploadedAt = Math.floor(Date.now() / 1000);

  // 1. Enumerate files.
  let files = await findIgcFiles(args.dir, args.recursive);
  if (args.limit != null) files = files.slice(0, args.limit);
  if (files.length === 0) fail(`No .igc files found in ${args.dir}${args.recursive ? ' (recursive)' : ''}.`);
  console.log(`Found ${files.length} .igc file(s)${anonymous ? ' — storing anonymously' : ' — storing named'}.`);

  // 2. Prefetch existing track hashes in one D1 call (skip in dry-run without creds).
  const known = new Set<string>();
  if (token && accountId) {
    console.log('Fetching existing track hashes from prod D1…');
    const rows = await d1Query<{ track_hash: string | null }>(creds, D1_DATABASE_ID, 'SELECT track_hash FROM flights');
    if (rows.some((r) => r.track_hash == null))
      fail('Some flights have no track_hash yet: run workers/migrate-ids first.');
    for (const r of rows) known.add(r.track_hash!);
    console.log(`  ${known.size} flight(s) already in the database.`);
  } else {
    console.log('Dry run without credentials: skipping the existing-flight fetch (all files shown as "would add").');
  }

  // 3. Process files.
  const tally = { added: 0, duplicate: 0, rejected: new Map<string, number>(), errored: 0 };
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  let processed = 0;
  const total = files.length;

  await runPool(files, args.concurrency, async (path) => {
    try {
      const gzBytes = await readFile(path); // Buffer — the file on disk is already gzip
      const bytes = gunzipSync(gzBytes); // decompressed only for parsing/hashing below
      if (bytes.byteLength > MAX_FILE_BYTES) {
        bump(tally.rejected, 'too large (>5 MB)');
        return;
      }
      const text = new TextDecoder().decode(bytes);
      const parsed = extractMetadata(text);
      if (!parsed.ok) {
        bump(tally.rejected, parsed.error);
        return;
      }

      const track_hash = trackHash(text);
      // Named: upload the original gzip bytes as-is, no recompression. Anonymous:
      // the stored bytes differ from the source file, so gzip the anonymized text.
      const anonymized = anonymous ? new TextEncoder().encode(anonymizeIgc(text)) : null;
      const storeBuf = anonymized ? gzipSync(anonymized) : gzBytes;
      const size_bytes = (anonymized ?? bytes).byteLength;

      // check-and-claim must be synchronous (no await between) to avoid a race.
      if (known.has(track_hash)) {
        tally.duplicate++;
        return;
      }
      known.add(track_hash);

      const id = newFlightId();
      const flight: Flight = {
        id,
        ...parsed.meta,
        pilot_name: anonymous ? 'Anonymous' : parsed.meta.pilot_name,
        size_bytes,
        uploaded_at: uploadedAt,
        track_hash,
      };

      if (!args.dryRun) {
        // Row first, as in `ingestIgc`: it claims the random id, so the put can't
        // overwrite the file of another flight.
        await d1Query(creds, D1_DATABASE_ID, INSERT_SQL, insertParams(flight));
        try {
          await r2PutGzip(creds, R2_BUCKET, `${id}.igc`, storeBuf);
        } catch (e) {
          await d1Query(creds, D1_DATABASE_ID, 'DELETE FROM flights WHERE id = ?', [id]);
          throw e;
        }
      }
      tally.added++;
    } catch (e) {
      tally.errored++;
      console.error(`  ✗ ${path}: ${(e as Error).message}`);
    } finally {
      processed++;
      if (processed % 20 === 0 || processed === total) {
        console.log(
          `  …${processed}/${total} (added ${tally.added}, dup ${tally.duplicate}, rejected ${sum(tally.rejected)}, errors ${tally.errored})`,
        );
      }
    }
  });

  // 4. Report.
  console.log('\n' + (args.dryRun ? '=== DRY RUN — no writes performed ===' : '=== Done ==='));
  console.log(`${args.dryRun ? 'would add' : 'added'}   : ${tally.added}`);
  console.log(`duplicate : ${tally.duplicate}`);
  console.log(`errored   : ${tally.errored}`);
  const rejectedTotal = sum(tally.rejected);
  console.log(`rejected  : ${rejectedTotal}`);
  for (const [reason, count] of [...tally.rejected.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${count}× ${reason}`);
  }
  if (tally.errored > 0) process.exitCode = 1;
}

const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * The downloadable zip of the whole database, made by hand on this machine:
 *
 *   npm run dump:build      make .dump/open-igc-database-<date>.zip
 *   npm run dump:publish    upload it to R2 and point the site at it
 *
 * The zip holds one `.igcz` per flight (https://github.com/baptistemarchand/igcz, ~5x
 * smaller than the gzip in R2), `flights.csv` with the metadata, and a README. It has the
 * flights /browse shows: processed and not suspicious.
 *
 * Things to keep:
 *  - **Flights are read from R2, never from the local `igc_gz/` corpus.** Local files still
 *    hold the names of pilots who are anonymous on the site.
 *  - **A build is refused while any row has no `track_hash`**: the files of flights that
 *    workers/migrate-ids hasn't handled can hold an anonymous pilot's serial number.
 *  - **Only flights that igcz refuses are left out.** A failed download, or igcz itself
 *    breaking, fails the build: it must not silently publish an incomplete zip.
 *
 * Encoded flights stay in `.dump/igcz-v<format>/`. A stored file never changes, so the next
 * build downloads only the new ones, and an interrupted build resumes.
 *
 * Usage:
 *   npx tsx scripts/dump.ts build [--limit=N] [--workers=N] [--concurrency=8]
 *   npx tsx scripts/dump.ts publish [--dry-run] [--overwrite]
 *
 * Auth (env or a gitignored scripts/import.env):
 *   CLOUDFLARE_API_TOKEN   token with D1:Edit + Workers R2 Storage:Edit
 *   CLOUDFLARE_ACCOUNT_ID  your account id
 *
 * Needs `zip`, `unzip` and, to publish, `rclone` (wrangler refuses files over 300 MB).
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { decode, encode, IgczError, version as igczFormat } from '@baptistemrchnd/igcz';
import {
  FLIGHT_COLUMNS,
  GLIDER_COLUMNS,
  GLIDER_JOIN,
  coarsenTimes,
  type Flight,
  type GliderName,
} from '../src/lib/db.ts';
import { FLIGHT_ID_RE } from '../src/lib/flight-id.ts';
import { formatBytes } from '../src/lib/format.ts';
import { IGCZ_BIN, IGCZ_DOWNLOADS, IGCZ_INSTALL, IGCZ_RELEASE } from '../src/lib/igcz.ts';
import { D1_DATABASE_ID, R2_BUCKET, R2_PUBLIC_URL, d1Query, loadEnvFile, runPool, sleep } from './lib/cf-api.ts';
import type { Creds } from './lib/cf-api.ts';

const DUMP_DIR = '.dump';
const MANIFEST = join(DUMP_DIR, 'build.json');
const R2_PREFIX = 'dumps/';
const ZIP_NAME_RE = /^open-igc-database-\d{4}-\d{2}-\d{2}\.zip$/;
/** The published zip and the one before it, so that a download in progress can finish. */
const KEPT_ZIPS = 2;

const D1_PAGE_SIZE = 5000;
const DOWNLOAD_ATTEMPTS = 5;
/** Past this many failed flights the problem is the network or R2, not the flights. */
const MAX_ERRORS = 50;
/** Same for flights igcz refuses: 63 of 184,350 in December 2026. */
const MAX_LEFT_OUT = 300;

// --- Columns ----------------------------------------------------------------------
type Row = Flight & GliderName;
type CsvColumn = keyof Row | 'file';

/** Internal columns, and `suspicious`, which is NULL for every flight in the zip. */
const LEFT_OUT: readonly (keyof Flight)[] = ['suspicious', 'processed_at', 'glider_alias_id'];

const CSV_COLUMNS: CsvColumn[] = [
  ...FLIGHT_COLUMNS.filter((c) => !LEFT_OUT.includes(c)),
  'glider_brand',
  'glider_model',
  'file',
];

const DESCRIPTIONS: Partial<Record<CsvColumn, string>> = {
  id: 'Flight id, as in https://free-flight-db.org/flight/<id>',
  flight_date: 'Date of the flight in UTC, YYYY-MM-DD',
  pilot_name: 'Pilot name from the file, "Anonymous" for anonymous uploads, empty if unknown',
  takeoff_lat: 'Latitude of the first fix, degrees',
  takeoff_lon: 'Longitude of the first fix, degrees',
  landing_lat: 'Latitude of the last fix, degrees',
  landing_lon: 'Longitude of the last fix, degrees',
  duration_s: 'Duration in seconds',
  max_altitude: 'Highest altitude in metres, empty if unknown',
  point_count: 'Number of GPS fixes',
  glider_type: 'Glider as written in the file, empty if unknown',
  size_bytes: 'Size of the decoded .igc file',
  uploaded_at: 'Upload day (00:00 UTC), seconds since 1970-01-01',
  takeoff_hour: 'Local hour at takeoff, 0 to 23',
  takeoff_tz: 'Time zone at takeoff, for example Europe/Paris',
  score_xcontest: 'XC score in points under XContest rules',
  score_ffvl: 'XC score in points under FFVL rules',
  distance_xcontest: 'Km of the route behind score_xcontest (triangle: perimeter minus closing gap)',
  route_xcontest:
    'Type of that route: free_flight, free_triangle, fai_triangle, closed_free_triangle, closed_fai_triangle',
  speed_xcontest: 'Average speed in km/h: distance_xcontest over duration_s',
  track_hash: 'SHA-256 of the GPS fixes, used to refuse duplicates',
  glider_brand: 'Glider brand, cleaned up from glider_type, empty if not recognized',
  glider_model: 'Glider model, cleaned up from glider_type, empty if not recognized',
  file: 'Path of the flight in this archive',
};

function csvLine(values: readonly unknown[]): string {
  return (
    values
      .map((v) => {
        const s = v == null ? '' : String(v);
        return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
      })
      .join(',') + '\r\n'
  );
}

// --- Worker: download and encode a share of the flights ---------------------------
interface Job {
  id: string;
  size: number;
  /** Path of the flight in the zip, and in the cache folder. */
  file: string;
}
interface WorkerInput {
  jobs: Job[];
  cacheDir: string;
  concurrency: number;
}
type Outcome = { id: string; bytes: number } & ({ ok: true } | { ok: false; skipped: boolean; reason: string });

/** The flight's IGC bytes: `fetch` undoes the gzip that R2 stores. */
async function download(job: Job): Promise<Uint8Array> {
  const url = `${R2_PUBLIC_URL}/${job.id}.igc`;
  let last = '';
  for (let attempt = 0; attempt < DOWNLOAD_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1) * (0.5 + Math.random()));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (res.status === 404) throw new Error('missing from R2');
      if (res.ok) {
        const body = new Uint8Array(await res.arrayBuffer());
        // igcz encodes any text, so an error page served with a 200 would go unnoticed.
        if (body.byteLength === job.size) return body;
        last = `${body.byteLength} bytes, D1 says ${job.size}`;
      } else last = `HTTP ${res.status}`;
    } catch (e) {
      last = (e as Error).message;
      if (last === 'missing from R2') break;
    }
  }
  throw new Error(last);
}

async function encodeToCache(job: Job, cacheDir: string): Promise<Outcome> {
  let igc: Uint8Array;
  try {
    igc = await download(job);
  } catch (e) {
    return { id: job.id, bytes: 0, ok: false, skipped: false, reason: (e as Error).message };
  }
  const failed = (skipped: boolean, reason: string): Outcome => ({
    id: job.id,
    bytes: igc.byteLength,
    ok: false,
    skipped,
    reason,
  });
  let packed: Uint8Array;
  try {
    packed = await encode(igc);
    if (Buffer.compare(await decode(packed), igc) !== 0) return failed(true, 'not identical once decoded');
  } catch (e) {
    // Anything but a refusal (a WebAssembly crash, no memory left) says nothing about the flight.
    const refused = e instanceof IgczError && e.code !== 'OutOfMemory';
    return failed(refused, (e as Error).message);
  }
  // Renamed into place, so that an interrupted build never leaves half a file in the cache.
  const path = join(cacheDir, job.file);
  await writeFile(`${path}.tmp`, packed);
  await rename(`${path}.tmp`, path);
  return { id: job.id, bytes: igc.byteLength, ok: true };
}

async function runWorker(): Promise<void> {
  const { jobs, cacheDir, concurrency } = workerData as WorkerInput;
  await runPool(jobs, concurrency, async (job) => {
    parentPort!.postMessage(await encodeToCache(job, cacheDir));
  });
}

// --- Helpers ----------------------------------------------------------------------
function fail(msg: string): never {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

/** Run a command, optionally feeding its stdin. Resolves to its stdout when `capture`, and
 *  to nothing instead of failing when it exits with `emptyOn`. */
function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; input?: string; capture?: boolean; env?: NodeJS.ProcessEnv; emptyOn?: number } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: [opts.input == null ? 'ignore' : 'pipe', opts.capture ? 'pipe' : 'inherit', 'inherit'],
    });
    let out = '';
    child.stdout?.on('data', (d) => (out += d));
    child.on('error', (e) => reject(new Error(`cannot run ${cmd}: ${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else if (code === opts.emptyOn) resolve('');
      else reject(new Error(`${cmd} exited with ${code}`));
    });
    // zip may stop reading early on an error: its exit code tells the story, not EPIPE.
    child.stdin?.on('error', () => {});
    child.stdin?.end(opts.input);
  });
}

async function loadCreds(): Promise<Creds> {
  await loadEnvFile();
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !accountId) {
    fail(
      'Missing CLOUDFLARE_API_TOKEN and/or CLOUDFLARE_ACCOUNT_ID.\n' +
        'Set them in the environment or in a gitignored scripts/import.env file.',
    );
  }
  return { token, accountId };
}

const mb = (n: number) => `${(n / 1e6).toFixed(0)} MB`;

// --- Build ------------------------------------------------------------------------
interface Manifest {
  zip: string;
  created_at: number;
  flight_count: number;
  size_bytes: number;
  uncompressed_bytes: number;
  sha256: string;
  skipped: { id: string; reason: string }[];
}

interface BuildArgs {
  limit: number | null;
  workers: number;
  concurrency: number;
}

async function fetchRows(creds: Creds, limit: number | null): Promise<Row[]> {
  const columns = FLIGHT_COLUMNS.map((c) => `f.${c}`).join(', ');
  const rows: Row[] = [];
  for (let after = ''; ;) {
    const page = await d1Query<Row>(
      creds,
      D1_DATABASE_ID,
      `SELECT ${columns}, ${GLIDER_COLUMNS} FROM flights f ${GLIDER_JOIN}
       WHERE f.id > ? AND f.processed_at IS NOT NULL AND f.suspicious IS NULL
       ORDER BY f.id LIMIT ?`,
      [after, D1_PAGE_SIZE],
    );
    rows.push(...page.map(coarsenTimes));
    if (limit != null && rows.length >= limit) return rows.slice(0, limit);
    if (page.length < D1_PAGE_SIZE) return rows;
    after = page[page.length - 1].id;
  }
}

/** Ids and dates end up in paths and in the list given to `zip`, hence the checks. */
function zipPath(f: Row): string {
  if (!FLIGHT_ID_RE.test(f.id)) throw new Error(`unexpected id: ${f.id}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.flight_date)) throw new Error(`${f.id}: unexpected date ${f.flight_date}`);
  return `flights/${f.flight_date.slice(0, 4)}/${f.id}.igcz`;
}

/** Download and encode `jobs` over worker threads. Returns the flights igcz can't encode. */
async function fillCache(jobs: Job[], cacheDir: string, args: BuildArgs): Promise<Manifest['skipped']> {
  for (const dir of new Set(jobs.map((j) => dirname(j.file)))) await mkdir(join(cacheDir, dir), { recursive: true });

  const skipped: Manifest['skipped'] = [];
  const errors: string[] = [];
  const started = Date.now();
  let done = 0;
  let bytes = 0;
  const n = Math.min(args.workers, jobs.length);
  await Promise.all(
    Array.from({ length: n }, (_, k) => {
      const workerJobs = jobs.filter((_, i) => i % n === k);
      return new Promise<void>((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), {
          workerData: { jobs: workerJobs, cacheDir, concurrency: args.concurrency } satisfies WorkerInput,
        });
        worker.on('message', (o: Outcome) => {
          done++;
          bytes += o.bytes;
          if (!o.ok && o.skipped) {
            skipped.push({ id: o.id, reason: o.reason });
            console.log(`  left out ${o.id}: ${o.reason}`);
            if (skipped.length > MAX_LEFT_OUT)
              fail(`igcz refused more than ${MAX_LEFT_OUT} flights, something is wrong.`);
          } else if (!o.ok) {
            errors.push(o.id);
            console.error(`  ✗ ${o.id}: ${o.reason}`);
            if (errors.length >= MAX_ERRORS) fail(`${MAX_ERRORS} flights failed. Re-run to resume.`);
          }
          if (done % 2000 === 0 || done === jobs.length) {
            const s = (Date.now() - started) / 1000;
            const left = Math.round((s / done) * (jobs.length - done));
            console.log(`  …${done}/${jobs.length} (${mb(bytes)} of IGC, ${Math.round(s)} s, ~${left} s left)`);
          }
        });
        worker.on('error', reject);
        worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited with ${code}`))));
      });
    }),
  );
  if (errors.length > 0) fail(`${errors.length} flight(s) failed, no zip made. Re-run to resume.`);
  return skipped;
}

function readme(m: Pick<Manifest, 'flight_count' | 'uncompressed_bytes' | 'skipped'>, date: string, format: number) {
  const width = Math.max(...CSV_COLUMNS.map((c) => c.length)) + 2;
  const columns = CSV_COLUMNS.map((c) => {
    const text = DESCRIPTIONS[c];
    if (!text) throw new Error(`column ${c} has no description in DESCRIPTIONS`);
    return `  ${c.padEnd(width)}${text}`;
  }).join('\n');
  return `Free Flight Database
https://free-flight-db.org

${m.flight_count.toLocaleString('en')} paragliding flights, as of ${date}. Public domain (CC0).

These are real people's flights. CC0 waives copyright, not privacy: if you use this data,
data protection law such as the GDPR applies to you. Don't try to identify pilots, and
use the latest zip: flights removed at a pilot's request are gone from it.

  flights/<year>/<id>.igcz   one file per flight
  flights.csv                one line per flight, columns below


Getting the .igc files back
---------------------------

Flights are stored in IGCZ, a compact format that gives back the exact .igc file.
They take ${formatBytes(m.uncompressed_bytes)} once unpacked.

Linux and macOS:

  ${IGCZ_INSTALL}
  ${IGCZ_BIN} decode flights igc

Windows: ${IGCZ_DOWNLOADS}
JavaScript: npm install @baptistemrchnd/igcz@${IGCZ_RELEASE.slice(1)}

These files use version ${format} of the format.


What is left out
----------------

Flights whose track looks wrong (GPS glitches, clock errors), and flights uploaded
too recently to have been checked.${
    m.skipped.length > 0 ? `\nAlso ${m.skipped.length} flight(s) that IGCZ can't store.` : ''
  }
All of them are on the website and in its API.


Columns of flights.csv
----------------------

UTF-8, comma-separated, with a header line. Pilot and glider names are copied from the
uploaded files as they are: in a spreadsheet, import them as text, not as formulas.

${columns}
`;
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function build(args: BuildArgs): Promise<void> {
  const creds = await loadCreds();
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const format = await igczFormat();
  const cacheDir = join(DUMP_DIR, `igcz-v${format}`);
  await mkdir(cacheDir, { recursive: true });

  // NULLs sit together in idx_flights_track_hash, so this reads one entry.
  const unmigrated = await d1Query(creds, D1_DATABASE_ID, 'SELECT id FROM flights WHERE track_hash IS NULL LIMIT 1');
  if (unmigrated.length > 0) {
    fail('Some flights have no track_hash: workers/migrate-ids must finish first, or anonymous data could leak.');
  }

  console.log('Reading flights from prod D1…');
  const rows = await fetchRows(creds, args.limit);
  const files = new Map(rows.map((f) => [f.id, zipPath(f)]));
  const cached = new Set(await readdir(cacheDir, { recursive: true }));
  const jobs = rows
    .filter((f) => !cached.has(files.get(f.id)!))
    .map((f) => ({ id: f.id, size: f.size_bytes, file: files.get(f.id)! }));
  console.log(`${rows.length} flight(s), ${rows.length - jobs.length} already in the cache.`);

  const skipped = jobs.length > 0 ? await fillCache(jobs, cacheDir, args) : [];
  const skippedIds = new Set(skipped.map((s) => s.id));
  const included = rows.filter((f) => !skippedIds.has(f.id));
  const uncompressed_bytes = included.reduce((sum, f) => sum + f.size_bytes, 0);
  const counts = { flight_count: included.length, uncompressed_bytes, skipped };

  const csv = [csvLine(CSV_COLUMNS)];
  for (const f of included) csv.push(csvLine(CSV_COLUMNS.map((c) => (c === 'file' ? files.get(f.id) : f[c]))));
  await writeFile(join(cacheDir, 'flights.csv'), csv.join(''));
  await writeFile(join(cacheDir, 'README.txt'), readme(counts, date, format));

  // Only the listed files go in: the cache can also hold flights deleted or flagged since.
  // `zip` adds to an existing archive, so any leftover has to go first.
  console.log('Zipping…');
  // A trial build has its own names, so that it can't replace a full one waiting to be published.
  const partial = args.limit != null;
  const zip = partial ? 'partial.zip' : `open-igc-database-${date}.zip`;
  const manifestPath = partial ? join(DUMP_DIR, 'partial.json') : MANIFEST;
  const tmpZip = join(DUMP_DIR, 'building.zip');
  await rm(tmpZip, { force: true });
  const list = ['README.txt', 'flights.csv', ...included.map((f) => files.get(f.id)!).sort()];
  // -MM: without it, zip only warns about a listed file that is missing, and exits 0.
  await run('zip', ['-q', '-MM', '-X', '-n', '.igcz', '-@', join('..', 'building.zip')], {
    cwd: cacheDir,
    input: list.join('\n') + '\n',
  });
  await run('unzip', ['-tqq', tmpZip]);
  const zipPathOnDisk = join(DUMP_DIR, zip);
  await rename(tmpZip, zipPathOnDisk);

  const manifest: Manifest = {
    zip,
    created_at: Math.floor(now.getTime() / 1000),
    ...counts,
    size_bytes: (await stat(zipPathOnDisk)).size,
    sha256: await sha256File(zipPathOnDisk),
  };
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  if (!partial) {
    const old = (await readdir(DUMP_DIR)).filter((name) => ZIP_NAME_RE.test(name) && name !== zip);
    for (const name of old) await rm(join(DUMP_DIR, name));
  }

  console.log(`\n${zipPathOnDisk}`);
  console.log(`flights      : ${manifest.flight_count}`);
  console.log(`left out     : ${skipped.length} that igcz can't encode (ids in ${manifestPath})`);
  console.log(`zip          : ${mb(manifest.size_bytes)}`);
  console.log(`unpacked     : ${mb(uncompressed_bytes)}`);
  console.log(partial ? '\nPartial build (--limit): dump:publish ignores it.' : '\nNext: npm run dump:publish');
}

// --- Publish ----------------------------------------------------------------------
/**
 * Environment that gives rclone a remote called `dump`, with no config file. R2 accepts an
 * API token as S3 credentials: the token's id, and the SHA-256 of the token.
 * https://developers.cloudflare.com/r2/api/tokens/#get-s3-api-credentials-from-an-api-token
 */
async function rcloneEnv(creds: Creds): Promise<NodeJS.ProcessEnv> {
  const api = 'https://api.cloudflare.com/client/v4';
  let tokenId: string | undefined;
  // A token belongs either to a user or to an account, and each has its own endpoint.
  for (const path of ['/user/tokens/verify', `/accounts/${creds.accountId}/tokens/verify`]) {
    const res = await fetch(api + path, { headers: { authorization: `Bearer ${creds.token}` } });
    const json = (await res.json().catch(() => null)) as { success?: boolean; result?: { id?: string } } | null;
    if (json?.success && json.result?.id) {
      tokenId = json.result.id;
      break;
    }
  }
  if (!tokenId) fail('Cloudflare does not recognize CLOUDFLARE_API_TOKEN.');
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    RCLONE_CONFIG: '/dev/null',
    RCLONE_CONFIG_DUMP_TYPE: 's3',
    RCLONE_CONFIG_DUMP_PROVIDER: 'Cloudflare',
    RCLONE_CONFIG_DUMP_ENDPOINT: `https://${creds.accountId}.r2.cloudflarestorage.com`,
    RCLONE_CONFIG_DUMP_REGION: 'auto',
    RCLONE_CONFIG_DUMP_NO_CHECK_BUCKET: 'true',
    RCLONE_CONFIG_DUMP_ACCESS_KEY_ID: tokenId,
    RCLONE_CONFIG_DUMP_SECRET_ACCESS_KEY: createHash('sha256').update(creds.token).digest('hex'),
  };
}

async function publish(args: { dryRun: boolean; overwrite: boolean }): Promise<void> {
  const m = await readFile(MANIFEST, 'utf8').then(
    (text) => JSON.parse(text) as Manifest,
    () => fail('Nothing to publish: run npm run dump:build first.'),
  );
  if (!ZIP_NAME_RE.test(m.zip)) fail(`Unexpected zip name: ${m.zip}`);
  const local = join(DUMP_DIR, m.zip);
  if ((await sha256File(local)) !== m.sha256) fail(`${local} is not the file that was built.`);

  const creds = await loadCreds();
  const env = await rcloneEnv(creds);
  const remote = (key: string) => `dump:${R2_BUCKET}/${key}`;
  const key = R2_PREFIX + m.zip;

  // Exit code 3 is "directory not found": nothing has been published yet.
  const listing = JSON.parse(
    await run('rclone', ['lsjson', remote(R2_PREFIX)], { env, capture: true, emptyOn: 3 }).then((out) => out || '[]'),
  ) as { Name: string }[];
  // The date is in the name, so the newest sort last.
  const online = listing
    .map((o) => o.Name)
    .filter((name) => ZIP_NAME_RE.test(name))
    .sort();
  const newest = online.at(-1);
  if (newest && newest > m.zip) fail(`${newest} is already online and newer than ${m.zip}. Build again first.`);
  // Someone may be resuming a download of it: new bytes under the same name corrupt theirs.
  const replacing = newest === m.zip;
  if (replacing && !args.overwrite) {
    fail(`${m.zip} is already online. Pass --overwrite to replace it, or to finish an interrupted publish.`);
  }
  const obsolete = [...online.filter((name) => name !== m.zip), m.zip].slice(0, -KEPT_ZIPS);

  console.log(`upload : ${local} (${mb(m.size_bytes)}, ${m.flight_count} flights) -> ${R2_PUBLIC_URL}/${key}`);
  console.log(`delete : ${obsolete.join(', ') || 'nothing'}`);
  if (args.dryRun) {
    console.log('\nDry run: nothing was changed.');
    return;
  }

  await run(
    'rclone',
    [
      'copyto',
      local,
      remote(key),
      '--ignore-times',
      '--s3-chunk-size=64M',
      '--header-upload',
      'Content-Type: application/zip',
      '--header-upload',
      `Content-Disposition: attachment; filename="${m.zip}"`,
      '--stats-one-line',
      '--stats=15s',
      '-v',
    ],
    { env },
  );

  const head = await fetch(`${R2_PUBLIC_URL}/${key}`, { method: 'HEAD' });
  const size = Number(head.headers.get('content-length'));
  if (!head.ok || size !== m.size_bytes) {
    const state = replacing ? `The bad file replaced ${m.zip}` : 'The site still points at the previous zip';
    fail(`The upload looks wrong (HTTP ${head.status}, ${size} bytes). ${state}.`);
  }

  await d1Query(
    creds,
    D1_DATABASE_ID,
    `INSERT INTO dump (id, key, created_at, flight_count, size_bytes, uncompressed_bytes) VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET key = excluded.key, created_at = excluded.created_at,
       flight_count = excluded.flight_count, size_bytes = excluded.size_bytes,
       uncompressed_bytes = excluded.uncompressed_bytes`,
    [key, m.created_at, m.flight_count, m.size_bytes, m.uncompressed_bytes],
  );
  // Last, once nothing links to them.
  for (const name of obsolete) await run('rclone', ['deletefile', remote(R2_PREFIX + name)], { env });
  console.log(`\nPublished: ${R2_PUBLIC_URL}/${key}`);
}

// --- CLI --------------------------------------------------------------------------
const USAGE =
  'Usage: npx tsx scripts/dump.ts build [--limit=N] [--workers=N] [--concurrency=8]\n' +
  '       npx tsx scripts/dump.ts publish [--dry-run] [--overwrite]';

async function main(): Promise<void> {
  const [command, ...flags] = process.argv.slice(2);
  const unknown = (f: string) => fail(`Unknown flag: ${f}\n${USAGE}`);
  const count = (f: string) => {
    const n = Number(f.slice(f.indexOf('=') + 1));
    return Number.isInteger(n) && n > 0 ? n : fail(`${f}: expected a positive number`);
  };

  if (command === 'build') {
    const args: BuildArgs = { limit: null, workers: Math.max(1, availableParallelism() - 1), concurrency: 8 };
    for (const f of flags) {
      if (f.startsWith('--limit=')) args.limit = count(f);
      else if (f.startsWith('--workers=')) args.workers = count(f);
      else if (f.startsWith('--concurrency=')) args.concurrency = count(f);
      else unknown(f);
    }
    await build(args);
  } else if (command === 'publish') {
    const args = { dryRun: false, overwrite: false };
    for (const f of flags) {
      if (f === '--dry-run') args.dryRun = true;
      else if (f === '--overwrite') args.overwrite = true;
      else unknown(f);
    }
    await publish(args);
  } else fail(USAGE);
}

if (isMainThread) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  await runWorker();
}

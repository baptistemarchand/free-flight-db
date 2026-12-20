import type { D1Database, Queue, R2Bucket } from '@cloudflare/workers-types';
import { deleteFlight, findByTrackHash, insertFlight, logAction, type NewFlight } from '$lib/db';
import { newFlightId, trackKey } from '$lib/flight-id';
import { anonymizeIgc, checkClaimedMetadata, extractMetadata, type ExtractResult } from '$lib/igc';
import { gunzipCapped, gzip, isGzip } from '$lib/gzip';

export const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB — IGC files are small

/** Inserts attempted before giving up on finding a free id: a collision is already rare. */
const MAX_ID_ATTEMPTS = 5;

/** The flight's `track_hash`: hex SHA-256 of its `trackKey`. */
export async function trackHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(trackKey(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Message body on the flight-processing queue, consumed by workers/processor. */
export interface ProcessMessage {
  id: string;
}

/** The bindings a single ingest needs. */
export interface IngestEnv {
  DB: D1Database;
  BUCKET: R2Bucket;
  FLIGHT_QUEUE: Queue<ProcessMessage>;
}

export interface IngestOptions {
  /** Store the output of `anonymizeIgc` instead of the file and list the pilot as "Anonymous". */
  anonymous: boolean;
  /** Upload time, epoch seconds — passed in so a batch shares one timestamp. */
  uploadedAt: number;
  /**
   * Metadata the client already extracted (the upload page does). When present the
   * Worker skips parsing and only shape-checks it. Absent for API and no-JS uploads,
   * which are parsed here.
   */
  claimedMetadata?: unknown;
  /** Account to link the flight to: the uploader's, when signed in. */
  userId?: string | null;
}

export const DUPLICATE_ERROR = 'This flight is already in the database.';

export type IngestResult =
  | { ok: true; flight: NewFlight }
  /** `existingId` is set only when the file was refused as a duplicate. */
  | { ok: false; error: string; existingId?: string };

/**
 * Ingest a single raw IGC file: validate it, insert the metadata row in D1, store the
 * bytes in R2 and queue the flight for processing (glitch checks and XC scores, in
 * workers/processor). Shared by the browser upload form action and the POST /flights
 * API route so both behave identically. No glitch check runs here: the row starts with
 * `processed_at` and `suspicious` NULL, which keeps it out of /browse and /stats.
 *
 * A flight whose fixes are already stored is refused with `existingId`, whatever its
 * headers say: named, anonymous, or re-exported by other software. Never throws for bad
 * input — junk is returned as { ok: false }.
 *
 * `body` may be the IGC bytes or a gzip of them (detected by magic bytes, so any client
 * can send either). Gzip is the single most expensive step of an ingest, so the upload
 * page compresses in the browser and the Worker only inflates — several times cheaper —
 * then stores the client's gzip untouched. That is safe because inflating it is what
 * produced the text we validated: the stored bytes can't differ from it.
 * Anonymous uploads are the exception: the stored file is rewritten and gzipped here.
 */
export async function ingestIgc(env: IngestEnv, body: ArrayBuffer, opts: IngestOptions): Promise<IngestResult> {
  const tooLarge = { ok: false, error: 'File too large (max 5 MB).' } as const;
  if (body.byteLength > MAX_FILE_BYTES) return tooLarge;

  let buf = body;
  let clientGzip: ArrayBuffer | null = null;
  if (isGzip(body)) {
    let inflated: ArrayBuffer | null;
    try {
      inflated = await gunzipCapped(body, MAX_FILE_BYTES);
    } catch {
      return { ok: false, error: 'Corrupt gzip data.' };
    }
    if (!inflated) return tooLarge;
    buf = inflated;
    clientGzip = body;
  }

  const text = new TextDecoder().decode(buf);
  const parsed = opts.claimedMetadata === undefined ? extractMetadata(text) : checkClaimed(text, opts.claimedMetadata);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const track_hash = await trackHash(text);
  const duplicate = (existingId: string) => ({ ok: false, error: DUPLICATE_ERROR, existingId }) as const;
  const existing = await findByTrackHash(env.DB, track_hash);
  if (existing) return duplicate(existing);

  // Never rely on the page having anonymized the file: any client can call the API.
  const storeBuf = opts.anonymous ? new TextEncoder().encode(anonymizeIgc(text)).buffer : buf;
  const gz = clientGzip && storeBuf === buf ? clientGzip : await gzip(storeBuf);

  // size_bytes reflects the logical (uncompressed) IGC file, so it's captured from
  // storeBuf before gzip — R2 itself holds only the compressed bytes.
  const flight: NewFlight = {
    id: newFlightId(),
    ...parsed.meta,
    pilot_name: opts.anonymous ? 'Anonymous' : parsed.meta.pilot_name,
    size_bytes: storeBuf.byteLength,
    uploaded_at: opts.uploadedAt,
    track_hash,
  };
  // Row first: the primary key is what claims the id, so the R2 put below can't overwrite
  // another flight's file, and a concurrent upload of the same flight loses here.
  for (let attempt = 1; !(await insertFlight(env.DB, flight, opts.userId ?? null)); attempt++) {
    const winner = await findByTrackHash(env.DB, track_hash);
    if (winner) return duplicate(winner);
    if (attempt === MAX_ID_ATTEMPTS) throw new Error('Could not find a free flight id');
    flight.id = newFlightId();
  }
  const { id } = flight;

  try {
    await env.BUCKET.put(`${id}.igc`, gz, {
      httpMetadata: { contentType: 'text/plain; charset=utf-8', contentEncoding: 'gzip' },
    });
  } catch (e) {
    await deleteFlight(env.DB, id);
    throw e;
  }

  // Best effort: the processor's cron re-enqueues every row still unprocessed, so a
  // failed send only delays the flight instead of failing an upload that did succeed.
  try {
    await env.FLIGHT_QUEUE.send({ id });
  } catch (e) {
    console.error(`Could not queue ${id} for processing`, e);
  }

  // After the R2 put: a flight undone by `deleteFlight` above leaves no trace in the log.
  await logAction(env.DB, 'FLIGHT_UPLOAD', { flight_id: id }, opts.uploadedAt);

  return { ok: true, flight };
}

/**
 * Trusted-metadata path. The values are the client's word: a hand-crafted request can
 * store wrong metadata for its own file. What it can't do is overwrite another flight
 * (the id is generated here) or store something that isn't even shaped like an IGC
 * file — hence the O(1)-ish sniff below, in place of a parse.
 */
function checkClaimed(text: string, claimed: unknown): ExtractResult {
  if (!/^\uFEFF?\s*A/.test(text) || !text.includes('\nB')) {
    return { ok: false, error: 'Not a valid IGC file: no A record or no fixes.' };
  }
  const meta = checkClaimedMetadata(claimed);
  return meta ? { ok: true, meta } : { ok: false, error: 'Invalid flight metadata.' };
}

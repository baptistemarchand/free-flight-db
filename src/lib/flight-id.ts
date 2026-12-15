/**
 * The two identities of a flight, kept apart on purpose:
 *
 * - `id` is its address (URL, R2 key, primary key): random, so it says nothing about the
 *   file and never has to change.
 * - `track_hash` answers "do we already have this flight?": derived from content, so the
 *   rule can be improved later by recomputing a column, without breaking a single URL.
 */

/** Crockford's base32: no i, l, o, u. Lowercase only, because downloads are named
 *  `{id}.igc` and macOS/Windows file names ignore case. */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const ID_LENGTH = 8;

/**
 * 40 random bits. That is short enough for two ids to collide one day, so every writer
 * must claim the id first (the D1 primary key, or a conditional R2 put) and retry.
 */
export function newFlightId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(ID_LENGTH)), (b) => ALPHABET[b & 31]).join('');
}

/** Shape check only, for values that reach a header, an R2 key or inlined SQL. The upper
 *  bound admits the 64-hex ids of flights that workers/migrate-ids hasn't renamed yet. */
export const FLIGHT_ID_RE = /^[0-9a-z]{8,64}$/;

/** Characters of a B record holding its time, position, validity and both altitudes.
 *  What follows is optional and declared by the I record. */
const FIX_LENGTH = 35;

/**
 * What `track_hash` hashes (SHA-256): every fix, altitudes included, and nothing else.
 * Two files with the same key are the same flight, whatever their headers say.
 *
 * Names, comments and the date are left out because copies of one flight were seen to
 * differ there. Some software also drops the pressure altitude (FFVL's CFD server sets it
 * to 0): such a copy counts as another flight. All of it is in every published file, so
 * the hash reveals nothing that the file doesn't.
 */
export function trackKey(text: string): string {
  const fixes: string[] = [];
  for (const line of text.split(/[\r\n]+/)) if (line[0] === 'B') fixes.push(line.slice(0, FIX_LENGTH));
  return fixes.join('\n');
}

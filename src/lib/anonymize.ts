/**
 * IGC H-record types that carry personally identifying info. Matched on the
 * 3-char header code at `line.slice(2, 5)` — the same slice `igc-parser` uses to
 * dispatch headers. Covers pilot-in-charge, second crew/copilot, glider
 * registration, and competition callsign. Glider *type* (GTY) is intentionally
 * left alone: it isn't personally identifying and is useful for search.
 */
const IDENTIFYING_HEADERS = new Set(['PLT', 'CM2', 'GID', 'CID']);

/**
 * Remove identifying header values from raw IGC text while keeping the file
 * structurally valid: the record key is preserved and only its value is blanked
 * (`HFPLTPILOTINCHARGE:John Doe` → `HFPLTPILOTINCHARGE:`). Line endings are
 * preserved byte-for-byte, so only the targeted lines change. Its output is what the
 * flight id hashes, so changing it changes every id; it is not enough to anonymize a
 * file (see `anonymizeIgc`).
 */
export function stripIdentifyingHeaders(text: string): string {
  // Identifying H-records live only in the header block, which always precedes the
  // first B-record (the fixes — the bulk of the file). So split/map/join just the
  // head and copy the untouched tail as a single slice: O(header) instead of
  // O(file) allocation, which matters for multi-MB tracks on a CPU-metered worker.
  // headEnd = start of the fixes block: 0 if the file opens with a B-record, else
  // just after the newline before the first '\nB', else the whole file has no fixes.
  const headEnd = text.startsWith('B') ? 0 : text.indexOf('\nB') === -1 ? text.length : text.indexOf('\nB') + 1;
  const head = text.slice(0, headEnd);
  const tail = text.slice(headEnd);

  const strippedHead = head
    .split('\n')
    .map((line) => {
      // Preserve a trailing CR (IGC files are CRLF) so rejoining is byte-exact.
      const cr = line.endsWith('\r') ? '\r' : '';
      const body = cr ? line.slice(0, -1) : line;
      if (body[0] !== 'H' || !IDENTIFYING_HEADERS.has(body.slice(2, 5))) return line;
      const colon = body.indexOf(':');
      const stripped = colon === -1 ? body.slice(0, 5) : body.slice(0, colon + 1);
      return stripped + cr;
    })
    .join('\n');

  return strippedHead + tail;
}

/**
 * Remove everything known to identify the pilot, for the file stored by an anonymous
 * upload. On top of the headers above (here in the whole file, not just the head):
 *
 * - `L` comments: instruments put pilot profiles, phone ids and copies of the pilot
 *   header in them, sometimes base64-encoded, so they can't be filtered by content.
 * - `A` record: cut to the manufacturer code, since the serial number links every
 *   flight of one device. Aircotec writes it in a header instead (`HFGPS:… SN:1234`).
 * - `G` signature: it covers the original headers, so anyone can test a guessed name by
 *   putting it back and checking whether the signature validates.
 *
 * Never compute an id from the result: ids come from `stripIdentifyingHeaders`, and
 * changing their input would break dedup against every stored flight.
 */
export function anonymizeIgc(text: string): string {
  return text
    .replace(/^[ \t\uFEFF]*[LG][^\r\n]*(?:\r\n|\r|\n)?/gm, '')
    .replace(/^([ \t\uFEFF]*A[^\r\n]{0,3})[^\r\n]*/gm, '$1')
    .replace(/^([ \t\uFEFF]*H[^\r\n](?:PLT|CM2|GID|CID))(?:([^:\r\n]*:)[^\r\n]*|[^\r\n]*)/gm, '$1$2')
    .replace(/^([ \t\uFEFF]*H[^\r\n]*\bSN:)[^\r\n]*/gm, '$1');
}

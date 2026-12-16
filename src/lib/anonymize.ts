/**
 * Remove everything known to identify the pilot, for the file stored by an anonymous
 * upload. The records stay structurally valid: a header keeps its key and loses its value.
 *
 * - `PLT`, `CM2`, `GID`, `CID` headers: pilot, second crew, glider registration,
 *   competition id. Matched anywhere in the file, some sit after the first fix. Glider
 *   *type* (GTY) is left alone: it isn't identifying and is useful for search.
 * - `L` comments: instruments put pilot profiles, phone ids and copies of the pilot
 *   header in them, sometimes base64-encoded, so they can't be filtered by content.
 * - `A` record: cut to the manufacturer code, since the serial number links every
 *   flight of one device. Aircotec writes it in a header instead (`HFGPS:… SN:1234`).
 * - `CCL` header (competition class), only when it holds a long number: instruments
 *   with manufacturer code XSR write an id there that stays the same across flights. `FAI-3` is kept.
 * - Lines that start with no letter: not IGC, and some hold a copy of the pilot's profile.
 * - `G` signature: it covers the original headers, so anyone can test a guessed name by
 *   putting it back and checking whether the signature validates.
 *
 * Fixes (B records) must come out untouched: `track_hash` relies on it to recognize an
 * anonymized copy of a flight.
 */
export function anonymizeIgc(text: string): string {
  return text
    .replace(/^[ \t\uFEFF]*[LG][^\r\n]*(?:\r\n|\r|\n)?/gm, '')
    .replace(/^([ \t\uFEFF]*A[^\r\n]{0,3})[^\r\n]*/gm, '$1')
    .replace(/^([ \t\uFEFF]*H[^\r\n](?:PLT|CM2|GID|CID))(?:([^:\r\n]*:)[^\r\n]*|[^\r\n]*)/gm, '$1$2')
    .replace(/^([ \t\uFEFF]*H[^\r\n]CCL[^:\r\n]*:)[^\r\n]*\d{6}[^\r\n]*/gm, '$1')
    .replace(/^[ \t\uFEFF]*[^A-Za-z \t\uFEFF\r\n][^\r\n]*(?:\r\n|\r|\n)?/gm, '')
    .replace(/^([ \t\uFEFF]*H[^\r\n]*\bSN:)[^\r\n]*/gm, '$1');
}

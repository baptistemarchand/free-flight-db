/**
 * The igcz release that reads the published zip. igcz refuses files of another format
 * version, so the instructions must never install "the latest": change this together with
 * the `@baptistemrchnd/igcz` version that scripts/dump.ts encodes with.
 */
export const IGCZ_RELEASE = 'v0.2.0';

export const IGCZ_INSTALL = `curl -fsSL https://raw.githubusercontent.com/baptistemarchand/igcz/main/install.sh | IGCZ_VERSION=${IGCZ_RELEASE} sh`;
/** Where the install script puts it: often not in the PATH, on macOS in particular. */
export const IGCZ_BIN = '~/.local/bin/igcz';
export const IGCZ_DOWNLOADS = `https://github.com/baptistemarchand/igcz/releases/tag/${IGCZ_RELEASE}`;

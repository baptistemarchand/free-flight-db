/**
 * Ground elevation under a track, read in the browser from the public Terrarium tiles of
 * AWS Open Data (no key, `Access-Control-Allow-Origin: *`). Each pixel encodes metres as
 * `R * 256 + G + B / 256 - 32768`.
 */

const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const TERRAIN_ATTRIBUTION_URL = 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md';

const SIZE = 256;
// ~25 m per pixel at 45° of latitude: finer adds bytes, not a visible difference on the chart.
const MAX_ZOOM = 12;
const MIN_ZOOM = 6;
// A z12 tile weighs ~135 KB, so this caps a page at about 2 MB of tiles.
const MAX_TILES = 16;
const MAX_LAT = 85.05;

/** Global pixel coordinates in Web Mercator at zoom `z`. */
function project(lat: number, lon: number, z: number): [number, number] {
  const n = SIZE * 2 ** z;
  const phi = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n];
}

/** The four pixels around a point (pixel centres sit at +0.5), wrapped in x and clamped in y. */
function corners(lat: number, lon: number, z: number) {
  const n = SIZE * 2 ** z;
  const [px, py] = project(lat, lon, z);
  const x0 = Math.floor(px - 0.5);
  const y0 = Math.floor(py - 0.5);
  const wrap = (x: number) => ((x % n) + n) % n;
  const clamp = (y: number) => Math.max(0, Math.min(n - 1, y));
  return { xs: [wrap(x0), wrap(x0 + 1)], ys: [clamp(y0), clamp(y0 + 1)], fx: px - 0.5 - x0, fy: py - 0.5 - y0 };
}

const tileKey = (x: number, y: number) => `${Math.floor(x / SIZE)}/${Math.floor(y / SIZE)}`;

/** Only the tiles the track crosses, not its bounding box: a straight XC crosses far fewer. */
function tilesFor(points: [number, number][], z: number): Set<string> {
  const keys = new Set<string>();
  for (const [lat, lon] of points) {
    const { xs, ys } = corners(lat, lon, z);
    for (const x of xs) for (const y of ys) keys.add(tileKey(x, y));
  }
  return keys;
}

async function loadTile(z: number, key: string): Promise<Uint8ClampedArray> {
  const res = await fetch(`${TILE_URL}/${z}/${key}.png`);
  if (!res.ok) throw new Error(`tile ${z}/${key}: ${res.status}`);
  // Any colour management or premultiplication would alter the encoded heights.
  const bitmap = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const ctx = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2d context');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, SIZE, SIZE).data;
}

/**
 * Ground elevation in metres for each `[lat, lon]`, bilinearly interpolated, or `null` if a
 * tile can't be loaded. Sea bathymetry is clamped to 0: the sea surface is the ground there.
 */
export async function groundProfile(points: [number, number][]): Promise<number[] | null> {
  if (!points.length) return null;
  let z = MAX_ZOOM;
  let keys = tilesFor(points, z);
  while (keys.size > MAX_TILES && z > MIN_ZOOM) keys = tilesFor(points, --z);
  if (keys.size > MAX_TILES) return null;

  let tiles: Map<string, Uint8ClampedArray>;
  try {
    tiles = new Map(await Promise.all([...keys].map(async (k) => [k, await loadTile(z, k)] as const)));
  } catch {
    return null;
  }

  const elevation = (x: number, y: number) => {
    const data = tiles.get(tileKey(x, y))!;
    const i = ((y % SIZE) * SIZE + (x % SIZE)) * 4;
    return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768;
  };
  return points.map(([lat, lon]) => {
    const { xs, ys, fx, fy } = corners(lat, lon, z);
    const top = elevation(xs[0], ys[0]) * (1 - fx) + elevation(xs[1], ys[0]) * fx;
    const bottom = elevation(xs[0], ys[1]) * (1 - fx) + elevation(xs[1], ys[1]) * fx;
    return Math.max(0, top * (1 - fy) + bottom * fy);
  });
}

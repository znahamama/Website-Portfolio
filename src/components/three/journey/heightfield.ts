/**
 * The journey heightfield: one grid (public/journey/terrain.json) assembled from
 * two files. terrain-core.png is the lab's own heightmap (Signal Hill and the
 * Narrows, loaded first); terrain-outer.png is the rest of the grid, out to
 * Memorial University (loaded at idle). Both share the lab's pixel grid, so the
 * core cells are byte-for-byte the lab's.
 *
 * Shared by the terrain worker and the main thread: no three.js, no DOM.
 */
import { JOURNEY_LAT0, ORIGIN } from '../../../journey/route';

/** Sea and no-data cells are 0 in the files; push them under the water plane (the lab's value). */
export const SEA_FLOOR = -14;

export interface JourneyTerrainMeta {
  bbox: { west: number; south: number; east: number; north: number };
  width: number;
  height: number;
  core: { col: number; row: number; width: number; height: number; file: string };
  outer: string;
  source: { name: string; item: string; dataset: string; href: string; datetime: string | null };
  licence: { name: string; url: string; attribution: string };
}

/** A terrain levelling footprint (the summit around the tower, the battery's platform). */
export interface Level {
  x: number;
  z: number;
  radius: number;
  blend: number;
  offset: number;
}

const R = 6371008.8;
const M_LAT = (Math.PI / 180) * R;
const M_LON = M_LAT * Math.cos((JOURNEY_LAT0 * Math.PI) / 180);

export interface Grid {
  heights: Float32Array;
  cols: number;
  rows: number;
  /** World x/z of the grid's west/north edges, and its size, in metres. */
  x0: number;
  z0: number;
  sizeX: number;
  sizeZ: number;
}

export function gridOf(meta: JourneyTerrainMeta, heights = new Float32Array(meta.width * meta.height).fill(SEA_FLOOR)): Grid {
  return {
    heights,
    cols: meta.width,
    rows: meta.height,
    x0: (meta.bbox.west - ORIGIN.lon) * M_LON,
    z0: -(meta.bbox.north - ORIGIN.lat) * M_LAT,
    sizeX: (meta.bbox.east - meta.bbox.west) * M_LON,
    sizeZ: (meta.bbox.north - meta.bbox.south) * M_LAT,
  };
}

/** The lab's window within the grid, in world metres (for the intro mesh). */
export function coreBounds(meta: JourneyTerrainMeta, g: Grid) {
  const px = g.sizeX / g.cols;
  const pz = g.sizeZ / g.rows;
  return { x0: g.x0 + meta.core.col * px, z0: g.z0 + meta.core.row * pz, sizeX: meta.core.width * px, sizeZ: meta.core.height * pz };
}

/** Bilinear height (metres) at world x, z; off-map is the sea floor. The lab's sampler, on the whole grid. */
export function sampler(g: Grid) {
  const { heights, cols, rows, x0, z0, sizeX, sizeZ } = g;
  return (x: number, z: number) => {
    const fx = ((x - x0) / sizeX) * cols - 0.5;
    const fz = ((z - z0) / sizeZ) * rows - 0.5;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    if (i < 0 || j < 0 || i + 1 >= cols || j + 1 >= rows) return SEA_FLOOR;
    const tx = fx - i;
    const tz = fz - j;
    const h = (a: number, b: number) => heights[b * cols + a]!;
    return (h(i, j) * (1 - tx) + h(i + 1, j) * tx) * (1 - tz) + (h(i, j + 1) * (1 - tx) + h(i + 1, j + 1) * tx) * tz;
  };
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Levels the terrain around each footprint to its anchor height (+ offset), easing back to the data. */
export function levelled(raw: (x: number, z: number) => number, levels: Level[]) {
  const ground = levels.map((l) => raw(l.x, l.z) + l.offset);
  return (x: number, z: number) => {
    let h = raw(x, z);
    for (let k = 0; k < levels.length; k++) {
      const l = levels[k]!;
      const d = Math.hypot(x - l.x, z - l.z);
      if (d >= l.radius + l.blend) continue;
      const t = smoothstep(l.radius, l.radius + l.blend, d);
      h = ground[k]! + (h - ground[k]!) * t;
    }
    return h;
  };
}

/** Decodes a heightmap PNG (16-bit decimetres in R/G) losslessly into the grid at (col, row). */
export async function blit(
  g: Grid,
  blob: Blob,
  at: { col: number; row: number },
  skip?: { col: number; row: number; width: number; height: number },
) {
  // No colour management or premultiplication: the R/G bytes are data, not colour.
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('terrain: no 2D context');
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  for (let j = 0; j < bitmap.height; j++) {
    const row = at.row + j;
    if (row < 0 || row >= g.rows) continue;
    for (let i = 0; i < bitmap.width; i++) {
      const col = at.col + i;
      if (col < 0 || col >= g.cols) continue;
      if (skip && col >= skip.col && col < skip.col + skip.width && row >= skip.row && row < skip.row + skip.height) continue;
      const k = (j * bitmap.width + i) * 4;
      const m = ((data[k]! << 8) | data[k + 1]!) / 10;
      g.heights[row * g.cols + col] = m <= 0.05 ? SEA_FLOOR : m;
    }
  }
  bitmap.close();
}

/** Fetches with byte progress. */
export async function fetchBlob(url: string, onProgress?: (f: number) => void): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`terrain: HTTP ${res.status} for ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (total && onProgress) onProgress(Math.min(1, received / total));
  }
  onProgress?.(1);
  return new Blob(chunks as BlobPart[], { type: 'image/png' });
}

import { BufferAttribute, BufferGeometry } from 'three';

/** Shape of public/lab/signal/terrain.json (written by scripts/signal-terrain.mjs). */
export interface TerrainMeta {
  bbox: { west: number; south: number; east: number; north: number };
  origin: { lat: number; lon: number };
  width: number;
  height: number;
  widthMetres: number;
  heightMetres: number;
  metresPerPixel: number;
  maxMetres: number;
  source: { name: string; item: string; dataset: string; href: string; datetime: string | null };
  licence: { name: string; url: string; attribution: string };
}

/** Cabot Tower, OSM relation 7531386. Scene origin (x = east, z = south, metres). */
export const TOWER_LATLON = { lat: 47.5701133, lon: -52.6820528 };
const R = 6371008.8;

export interface Heightfield {
  heights: Float32Array; // metres, row 0 = north
  cols: number;
  rows: number;
  /** World x/z of the heightmap's west/north edges, relative to the tower. */
  x0: number;
  z0: number;
  /** World size in metres. */
  sizeX: number;
  sizeZ: number;
  /** Bilinear height (metres) at world x, z. Off-map and sea: the sea floor. */
  at(x: number, z: number): number;
}

/** Sea and no-data cells are 0 in the file; push them under the water plane. */
export const SEA_FLOOR = -14;

/** Fetches the heightmap with real byte progress and decodes it losslessly. */
export async function loadHeightfield(url: string, meta: TerrainMeta, onProgress: (f: number) => void): Promise<Heightfield> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`terrain: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (total) onProgress(Math.min(1, received / total));
  }
  onProgress(1);
  const blob = new Blob(chunks as BlobPart[], { type: 'image/png' });
  // No colour management or premultiplication: the R/G bytes are data, not colour.
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('terrain: no 2D context');
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  const cols = bitmap.width;
  const rows = bitmap.height;
  const heights = new Float32Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    const m = ((data[i * 4]! << 8) | data[i * 4 + 1]!) / 10;
    heights[i] = m <= 0.05 ? SEA_FLOOR : m;
  }

  // Local east/north metres around the tower (same equirectangular frame as the script).
  const lat0 = meta.origin.lat;
  const mPerDegLat = (Math.PI / 180) * R;
  const mPerDegLon = mPerDegLat * Math.cos((lat0 * Math.PI) / 180);
  const x0 = (meta.bbox.west - TOWER_LATLON.lon) * mPerDegLon;
  const z0 = -(meta.bbox.north - TOWER_LATLON.lat) * mPerDegLat;
  const sizeX = meta.widthMetres;
  const sizeZ = meta.heightMetres;

  const at = (x: number, z: number) => {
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
  return { heights, cols, rows, x0, z0, sizeX, sizeZ, at };
}

/** Grid warp: denser near the tower (s = 0), coarser at the edges. f(±1) = ±1. */
const warp = (s: number) => s * (0.14 + 0.86 * Math.abs(s) ** 1.85);

/**
 * Non-indexed terrain mesh with a barycentric attribute (for the single-pass
 * wireframe), vertices concentrated around the tower. Heights fade to the sea
 * floor at the map edge so the cut never shows as a wall.
 */
export function buildTerrainGeometry(hf: Heightfield, segX: number, segZ: number) {
  const xs = new Float32Array(segX + 1);
  const zs = new Float32Array(segZ + 1);
  const west = hf.x0;
  const east = hf.x0 + hf.sizeX;
  const north = hf.z0;
  const south = hf.z0 + hf.sizeZ;
  for (let i = 0; i <= segX; i++) {
    const s = (i / segX) * 2 - 1;
    xs[i] = s < 0 ? warp(-s) * west : warp(s) * east; // west and north are negative
  }
  for (let j = 0; j <= segZ; j++) {
    const s = (j / segZ) * 2 - 1;
    zs[j] = s < 0 ? warp(-s) * north : warp(s) * south;
  }
  const edgeFade = (x: number, z: number) => {
    const d = Math.min(x - west, east - x, z - north, south - z);
    const t = Math.min(1, Math.max(0, d / 260));
    return t * t * (3 - 2 * t);
  };
  const grid = new Float32Array((segX + 1) * (segZ + 1));
  for (let j = 0; j <= segZ; j++)
    for (let i = 0; i <= segX; i++) {
      const x = xs[i]!;
      const z = zs[j]!;
      const h = hf.at(x, z);
      const f = edgeFade(x, z);
      grid[j * (segX + 1) + i] = SEA_FLOOR + (h - SEA_FLOOR) * f;
    }

  const tris = segX * segZ * 2;
  const pos = new Float32Array(tris * 9);
  const bary = new Float32Array(tris * 9);
  // Interpolate the measured grade across triangle boundaries. Keep some face
  // lighting in the shader so the ridgelines retain their low-poly character.
  const grade = new Float32Array(grid.length * 3);
  for (let j = 0; j <= segZ; j++) {
    for (let i = 0; i <= segX; i++) {
      const left = Math.max(0,i-1), right = Math.min(segX,i+1);
      const top = Math.max(0,j-1), bottom = Math.min(segZ,j+1);
      const stride = segX+1;
      const gx = (grid[j*stride+left]! - grid[j*stride+right]!) / (xs[right]! - xs[left]!);
      const gz = (grid[top*stride+i]! - grid[bottom*stride+i]!) / (zs[bottom]! - zs[top]!);
      const len = Math.hypot(gx,1,gz);
      const n = 3*(j*stride+i);
      grade[n] = gx/len; grade[n+1] = 1/len; grade[n+2] = gz/len;
    }
  }
  const normals = new Int8Array(tris * 9);
  const B = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  let o = 0;
  const put = (i: number, j: number) => {
    pos[o] = xs[i]!;
    pos[o + 1] = grid[j * (segX + 1) + i]!;
    pos[o + 2] = zs[j]!;
    const n = 3*(j*(segX+1)+i);
    normals[o] = Math.round(127*grade[n]!);
    normals[o+1] = Math.round(127*grade[n+1]!);
    normals[o+2] = Math.round(127*grade[n+2]!);
    o += 3;
  };
  let t = 0;
  for (let j = 0; j < segZ; j++)
    for (let i = 0; i < segX; i++) {
      // Alternate the diagonal for a less regular low-poly facet pattern.
      if ((i + j) % 2 === 0) {
        put(i, j); put(i, j + 1); put(i + 1, j);
        put(i + 1, j); put(i, j + 1); put(i + 1, j + 1);
      } else {
        put(i, j); put(i, j + 1); put(i + 1, j + 1);
        put(i, j); put(i + 1, j + 1); put(i + 1, j);
      }
      bary.set(B, t * 9); bary.set(B, t * 9 + 9);
      t += 2;
    }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('normal', new BufferAttribute(normals,3,true));
  geo.setAttribute('bary', new BufferAttribute(bary, 3));
  geo.computeBoundingSphere();

  // Points layer: every other grid vertex, land only.
  const pts: number[] = [];
  for (let j = 0; j <= segZ; j += 2)
    for (let i = 0; i <= segX; i += 2) {
      const y = grid[j * (segX + 1) + i]!;
      if (y > 1) pts.push(xs[i]!, y, zs[j]!);
    }
  const points = new BufferGeometry();
  points.setAttribute('position', new BufferAttribute(new Float32Array(pts), 3));
  points.computeBoundingSphere();
  return { geometry: geo, points };
}

/// <reference lib="webworker" />
/**
 * Terrain off the main thread: fetch and decode both heightmaps, build the lab's
 * warped intro mesh, and build LOD tiles on request. Everything returns as
 * transferable typed arrays, so the main thread only uploads to the GPU.
 */
import { buildTerrainGeometry, type Heightfield } from '../signal/terrain';
import {
  blit,
  coreBounds,
  fetchBlob,
  gridOf,
  levelled,
  sampler,
  SEA_FLOOR,
  type Grid,
  type JourneyTerrainMeta,
  type Level,
} from './heightfield';

export type ToWorker =
  | { type: 'init'; coreUrl: string; outerUrl: string; meta: JourneyTerrainMeta; levels: Level[]; introLevels: number }
  | { type: 'outer' }
  | { type: 'tiles'; tiles: TileRequest[] };

export interface TileRequest {
  key: string;
  x0: number;
  z0: number;
  size: number;
  cells: number;
}

export interface MeshArrays {
  position: Float32Array;
  normal: Int8Array;
  bary: Float32Array;
  points?: Float32Array;
  sphere: [number, number, number, number];
}

export type FromWorker =
  | { type: 'progress'; f: number }
  | { type: 'core'; heights: Float32Array; grounds: number[] }
  | { type: 'intro'; mesh: MeshArrays }
  | { type: 'outer'; heights: Float32Array }
  | { type: 'tile'; key: string; mesh: MeshArrays; triangles: number }
  | { type: 'error'; message: string };

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer);

let meta: JourneyTerrainMeta;
let grid: Grid;
let levels: Level[] = [];
let at: (x: number, z: number) => number = () => SEA_FLOOR;
let outerUrl = '';
let outerLoaded = false;

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  try {
    const m = e.data;
    if (m.type === 'init') await init(m);
    else if (m.type === 'outer') await loadOuter();
    else if (m.type === 'tiles') for (const t of m.tiles) buildTile(t);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

async function init(m: Extract<ToWorker, { type: 'init' }>) {
  meta = m.meta;
  levels = m.levels;
  outerUrl = m.outerUrl;
  grid = gridOf(meta);
  const core = await fetchBlob(m.coreUrl, (f) => post({ type: 'progress', f }));
  await blit(grid, core, { col: meta.core.col, row: meta.core.row });
  const raw = sampler(grid);
  at = levelled(raw, levels);
  post({ type: 'core', heights: grid.heights.slice(), grounds: levels.map((l) => raw(l.x, l.z)) });

  // Stop 0: the lab's mesh exactly (same function, same window, same data, the summit levelled as in the lab).
  const introAt = levelled(raw, levels.slice(0, m.introLevels));
  const b = coreBounds(meta, grid);
  const hf: Heightfield = { heights: grid.heights, cols: grid.cols, rows: grid.rows, ...b, at: introAt };
  const { geometry, points } = buildTerrainGeometry(hf, 380, 300);
  geometry.computeBoundingSphere();
  const s = geometry.boundingSphere!;
  const mesh: MeshArrays = {
    position: geometry.getAttribute('position').array as Float32Array,
    normal: geometry.getAttribute('normal').array as Int8Array,
    bary: geometry.getAttribute('bary').array as Float32Array,
    points: points.getAttribute('position').array as Float32Array,
    sphere: [s.center.x, s.center.y, s.center.z, s.radius],
  };
  post({ type: 'intro', mesh }, [mesh.position.buffer, mesh.normal.buffer, mesh.bary.buffer, mesh.points!.buffer]);
}

async function loadOuter() {
  if (outerLoaded) return;
  outerLoaded = true;
  const blob = await fetchBlob(outerUrl);
  await blit(grid, blob, { col: 0, row: 0 }, meta.core);
  at = levelled(sampler(grid), levels);
  post({ type: 'outer', heights: grid.heights.slice() });
}

/** Heights fade to the sea floor at the grid edge so the cut never shows as a wall (the lab's 260 m). */
function faded(x: number, z: number) {
  const d = Math.min(x - grid.x0, grid.x0 + grid.sizeX - x, z - grid.z0, grid.z0 + grid.sizeZ - z);
  const t = Math.min(1, Math.max(0, d / 260));
  const f = t * t * (3 - 2 * t);
  return SEA_FLOOR + (at(x, z) - SEA_FLOOR) * f;
}

/**
 * One square tile: a regular grid of `cells` × `cells`, with skirts on all four
 * edges (hidden from the wire) so neighbours at other spacings never show cracks.
 */
function buildTile({ key, x0, z0, size, cells }: TileRequest) {
  const n = cells + 1;
  const s = size / cells;
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = faded(x0 + i * s, z0 + j * s);
  // Measured grade, from one sample beyond the tile so neighbours agree.
  const nrm = new Int8Array(n * n * 3);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = x0 + i * s;
      const z = z0 + j * s;
      const gx = (faded(x - s, z) - faded(x + s, z)) / (2 * s);
      const gz = (faded(x, z - s) - faded(x, z + s)) / (2 * s);
      const len = Math.hypot(gx, 1, gz);
      const k = 3 * (j * n + i);
      nrm[k] = Math.round((127 * gx) / len);
      nrm[k + 1] = Math.round(127 / len);
      nrm[k + 2] = Math.round((127 * gz) / len);
    }
  // Skirts carry both windings: a crack must be covered whichever side it's seen from.
  const skirtTris = 4 * cells * 4;
  const tris = cells * cells * 2 + skirtTris;
  const pos = new Float32Array(tris * 9);
  const normal = new Int8Array(tris * 9);
  const bary = new Float32Array(tris * 9);
  let o = 0;
  const put = (x: number, y: number, z: number, k: number, b0: number, b1: number, b2: number) => {
    pos[o] = x;
    pos[o + 1] = y;
    pos[o + 2] = z;
    normal[o] = nrm[3 * k]!;
    normal[o + 1] = nrm[3 * k + 1]!;
    normal[o + 2] = nrm[3 * k + 2]!;
    bary[o] = b0;
    bary[o + 1] = b1;
    bary[o + 2] = b2;
    o += 3;
  };
  const v = (i: number, j: number, b: 0 | 1 | 2) =>
    put(x0 + i * s, h[j * n + i]!, z0 + j * s, j * n + i, b === 0 ? 1 : 0, b === 1 ? 1 : 0, b === 2 ? 1 : 0);
  // Alternate the diagonal (globally, so the facet pattern runs across tiles), as the lab does.
  const gi0 = Math.round((x0 - grid.x0) / s);
  const gj0 = Math.round((z0 - grid.z0) / s);
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) {
      if ((gi0 + i + gj0 + j) % 2 === 0) {
        v(i, j, 0); v(i, j + 1, 1); v(i + 1, j, 2);
        v(i + 1, j, 0); v(i, j + 1, 1); v(i + 1, j + 1, 2);
      } else {
        v(i, j, 0); v(i, j + 1, 1); v(i + 1, j + 1, 2);
        v(i, j, 0); v(i + 1, j + 1, 1); v(i + 1, j, 2);
      }
    }
  // Skirts: straight down by a few grid steps; barycentrics (1,1,1) hide every edge.
  const depth = 4 + 1.5 * s;
  const edge = (i0: number, j0: number, di: number, dj: number) => {
    for (let t = 0; t < cells; t++) {
      const ia = i0 + di * t;
      const ja = j0 + dj * t;
      const ib = ia + di;
      const jb = ja + dj;
      const ka = ja * n + ia;
      const kb = jb * n + ib;
      const xa = x0 + ia * s, za = z0 + ja * s, ya = h[ka]!;
      const xb = x0 + ib * s, zb = z0 + jb * s, yb = h[kb]!;
      put(xa, ya, za, ka, 1, 1, 1); put(xa, ya - depth, za, ka, 1, 1, 1); put(xb, yb, zb, kb, 1, 1, 1);
      put(xb, yb, zb, kb, 1, 1, 1); put(xa, ya - depth, za, ka, 1, 1, 1); put(xb, yb - depth, zb, kb, 1, 1, 1);
      put(xa, ya, za, ka, 1, 1, 1); put(xb, yb, zb, kb, 1, 1, 1); put(xa, ya - depth, za, ka, 1, 1, 1);
      put(xb, yb, zb, kb, 1, 1, 1); put(xb, yb - depth, zb, kb, 1, 1, 1); put(xa, ya - depth, za, ka, 1, 1, 1);
    }
  };
  edge(0, 0, 1, 0);
  edge(0, cells, 1, 0);
  edge(0, 0, 0, 1);
  edge(cells, 0, 0, 1);

  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < h.length; k++) {
    lo = Math.min(lo, h[k]!);
    hi = Math.max(hi, h[k]!);
  }
  const cy = (lo - depth + hi) / 2;
  const radius = Math.hypot(size / 2, size / 2, (hi - lo + depth) / 2);
  const mesh: MeshArrays = { position: pos, normal, bary, sphere: [x0 + size / 2, cy, z0 + size / 2, radius] };
  post({ type: 'tile', key, mesh, triangles: tris }, [pos.buffer, normal.buffer, bary.buffer]);
}

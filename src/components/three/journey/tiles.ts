import { BufferAttribute, BufferGeometry, Group, Mesh, Sphere, Vector3, type Material } from 'three';
import type { MeshArrays, TileRequest } from './terrain.worker';

/**
 * Route-aware terrain LOD. A quadtree over the journey grid; every leaf is a
 * 32 × 32 tile whose spacing is its size / 32. Leaves split near the foci the
 * scene passes in (the previous, current and next stops, and the camera), down to
 * each focus's finest spacing; far away they stay coarse (up to 32 m, the lab's
 * far-field spacing). Phones use twice the spacing everywhere.
 *
 * Geometry comes from the terrain worker. A new selection is shown only when all
 * of its tiles have arrived, so the terrain never shows holes.
 */
export interface Focus {
  x: number;
  z: number;
  /** Finest grid spacing allowed near this focus (metres). */
  spacing: number;
  /** Extra distance (e.g. the camera's height above the ground). */
  lift?: number;
}

const CELLS = 32;
const ROOT = 8192;
const SPLIT = 1.25; // a node splits when a focus is within SPLIT × its size
const FAR = 32; // coarsest spacing anywhere (m)
const CACHE = 700;

export class TerrainTiles {
  readonly group = new Group();
  triangles = 0;
  private cache = new Map<string, { mesh: Mesh; tris: number; used: number }>();
  private pending = new Set<string>();
  private want: string[] = [];
  private shown: string[] = [];
  private stamp = 0;

  constructor(
    private request: (tiles: TileRequest[]) => void,
    private material: Material,
    private bounds: { x0: number; z0: number; sizeX: number; sizeZ: number },
    private coarse: boolean,
  ) {
    this.group.matrixAutoUpdate = false;
  }

  /** Recomputes the wanted leaves for these foci and asks the worker for any it lacks. */
  select(foci: Focus[]) {
    const scale = this.coarse ? 2 : 1;
    const out: TileRequest[] = [];
    const { x0: bx, z0: bz, sizeX, sizeZ } = this.bounds;
    const visit = (x0: number, z0: number, size: number) => {
      if (x0 >= bx + sizeX || z0 >= bz + sizeZ || x0 + size <= bx || z0 + size <= bz) return;
      const spacing = size / CELLS;
      let split = spacing > FAR * scale;
      if (!split) {
        for (const f of foci) {
          if (spacing <= f.spacing * scale) continue;
          const dx = Math.max(x0 - f.x, 0, f.x - (x0 + size));
          const dz = Math.max(z0 - f.z, 0, f.z - (z0 + size));
          if (Math.hypot(dx, dz) + (f.lift ?? 0) < SPLIT * size) {
            split = true;
            break;
          }
        }
      }
      if (split) {
        const h = size / 2;
        visit(x0, z0, h);
        visit(x0 + h, z0, h);
        visit(x0, z0 + h, h);
        visit(x0 + h, z0 + h, h);
      } else out.push({ key: `${x0.toFixed(1)}:${z0.toFixed(1)}:${size}`, x0, z0, size, cells: CELLS });
    };
    visit(bx, bz, ROOT);
    this.want = out.map((t) => t.key);
    const missing = out.filter((t) => !this.cache.has(t.key) && !this.pending.has(t.key));
    for (const t of missing) this.pending.add(t.key);
    if (missing.length) this.request(missing);
    this.trySwap();
  }

  /** A tile arrived from the worker. */
  receive(key: string, m: MeshArrays, tris: number) {
    this.pending.delete(key);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(m.position, 3));
    g.setAttribute('normal', new BufferAttribute(m.normal, 3, true));
    g.setAttribute('bary', new BufferAttribute(m.bary, 3));
    g.boundingSphere = new Sphere(new Vector3(m.sphere[0], m.sphere[1], m.sphere[2]), m.sphere[3]);
    const mesh = new Mesh(g, this.material);
    mesh.matrixAutoUpdate = false;
    this.cache.set(key, { mesh, tris, used: ++this.stamp });
    this.trySwap();
  }

  /** True once a full selection is on screen. */
  get ready() {
    return this.shown.length > 0;
  }

  private trySwap() {
    if (!this.want.length || !this.want.every((k) => this.cache.has(k))) return;
    if (this.want.length === this.shown.length && this.want.every((k, i) => k === this.shown[i])) return;
    this.group.clear();
    this.triangles = 0;
    for (const k of this.want) {
      const c = this.cache.get(k)!;
      c.used = ++this.stamp;
      this.group.add(c.mesh);
      this.triangles += c.tris;
    }
    this.shown = this.want.slice();
    this.evict();
  }

  private evict() {
    if (this.cache.size <= CACHE) return;
    const keep = new Set(this.shown);
    const old = [...this.cache.entries()].filter(([k]) => !keep.has(k)).sort((a, b) => a[1].used - b[1].used);
    for (const [k, c] of old.slice(0, this.cache.size - CACHE)) {
      c.mesh.geometry.dispose();
      this.cache.delete(k);
    }
  }

  dispose() {
    for (const c of this.cache.values()) c.mesh.geometry.dispose();
    this.cache.clear();
    this.group.clear();
  }
}

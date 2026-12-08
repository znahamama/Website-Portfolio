import { Color, Group, Mesh, type ShaderMaterial, Vector3 } from 'three';
import { withBase } from '../../../../lib/url';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import type { LandmarkContext } from '../landmarks/types';

/**
 * The city layer: OpenStreetMap buildings, storage tanks, piers and quays for one
 * region (public/journey/city/<region>.json, made by scripts/osm-city.mjs), drawn
 * in the Signal style: the structure shader's wire → scan → solid, with a reveal
 * that sweeps outward and upward from a point (where the shot lands, for the
 * harbour). Shared by every stop that stands in the city (J2 the harbour; J3–J4
 * Jellybean Row, George Street, the port): load the region once with loadCity(),
 * create one layer per region, and move its reveal.
 *
 * Geometry is built per 400 m cell, only for cells within range of the camera,
 * a few milliseconds per frame (time-sliced, so arrival never stalls), one mesh per
 * cell (draw calls stay low; empty cells cost nothing).
 *
 * Data © OpenStreetMap contributors, ODbL.
 */
export interface CityData {
  region: string;
  osmBase: string | null;
  attribution: string;
  /** [id, height dm, min height dm, x0, z0, x1, z1, …] (decimetres, the route's local frame). */
  buildings: number[][];
  /** [id, height dm, x0, z0, …] */
  tanks: number[][];
  /** [id, closed 1|0, width dm, x0, z0, …] */
  piers: number[][];
}

const loads = new Map<string, Promise<CityData>>();

export function loadCity(region: string): Promise<CityData> {
  let p = loads.get(region);
  if (!p) {
    p = fetch(withBase(`journey/city/${region}.json`)).then((r) => {
      if (!r.ok) throw new Error(`city: ${region}.json ${r.status}`);
      return r.json() as Promise<CityData>;
    });
    loads.set(region, p);
  }
  return p;
}

/** Monochrome tones (× the stone token); all under the shader's 0.62 stone-course threshold. */
const TONE = { building: 0.5, tank: 0.56, pier: 0.44 } as const;
const CELL = 400;
/** Quay decks stand this high above the sea (metres). */
const DECK = 2.4;

type Item = { kind: 'building' | 'tank' | 'pier'; rec: number[] };

function ringOf(rec: number[], from: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = from; i + 1 < rec.length; i += 2) out.push([rec[i]! / 10, rec[i + 1]! / 10]);
  return out;
}

/**
 * Patches the structure shader's vertical build axis so the fronts sweep out from
 * the origin as well as up: axis = height + k × horizontal distance. Injected by
 * string, like withLights; the lab's shader source is not edited.
 */
export function withReveal<M extends ShaderMaterial>(material: M, k: number): M {
  const axis = 'float axis = wp.y - uOrigin.y;';
  if (!material.fragmentShader.includes(axis)) throw new Error('city: unexpected structure shader');
  const out = 'gl_FragColor = vec4(col, 1.0);';
  material.fragmentShader = material.fragmentShader
    .replace('void main()', 'uniform float uRadial;\nvoid main()')
    .replace(axis, 'float axis = wp.y - uOrigin.y + uRadial * length(wp.xz - uOrigin.xz);')
    // Not yet reached by the draw front: nothing (seen from above, sky-coloured faces would show against the water).
    .replace(out, 'if (drawn <= 0.002 && solid <= 0.002) discard;\n  ' + out);
  material.uniforms.uRadial = { value: k };
  material.needsUpdate = true;
  return material;
}

export class CityLayer {
  readonly root = new Group();
  readonly material: ShaderMaterial;
  /** The layer's wire colour (hover tints it). */
  readonly wire: { value: Color };
  private cells = new Map<string, { x: number; z: number; items: Item[]; mesh?: Mesh }>();
  private queue: string[] = [];
  triangles = 0;

  constructor(
    private ctx: LandmarkContext,
    data: CityData,
  ) {
    const mat = withReveal(structureMaterial(ctx.shared, ctx.tokens.stone, { vertical: true, shade: true }), 1);
    // A city-sized transition: soft, irregular fronts tens of metres wide.
    mat.uniforms.uSoft!.value = 26;
    mat.uniforms.uNoiseAmp!.value = 30;
    this.wire = { value: ctx.tokens.wire.clone() };
    mat.uniforms.uWire = this.wire;
    this.material = mat;
    const add = (kind: Item['kind'], rec: number[], x: number, z: number) => {
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      let c = this.cells.get(key);
      if (!c) this.cells.set(key, (c = { x: (Math.floor(x / CELL) + 0.5) * CELL, z: (Math.floor(z / CELL) + 0.5) * CELL, items: [] }));
      c.items.push({ kind, rec });
    };
    for (const r of data.buildings) add('building', r, r[3]! / 10, r[4]! / 10);
    for (const r of data.tanks) add('tank', r, r[2]! / 10, r[3]! / 10);
    for (const r of data.piers) add('pier', r, r[3]! / 10, r[4]! / 10);
  }

  /** The reveal: fronts (metres along the axis) and their origin. */
  setReveal(origin: Vector3, draw: number, scan: number, build: number) {
    const u = this.material.uniforms;
    u.uOrigin!.value.copy(origin);
    u.uDraw!.value = draw;
    u.uScan!.value = scan;
    u.uBuild!.value = build;
  }

  /** Builds the cells within `range` of p, nearest first, spending at most `budget` ms. */
  update(p: Vector3, range: number, budget = 4) {
    if (!this.queue.length) {
      const want = [...this.cells.entries()]
        .filter(([, c]) => !c.mesh && Math.hypot(c.x - p.x, c.z - p.z) < range + CELL * 0.71)
        .sort((a, b) => Math.hypot(a[1].x - p.x, a[1].z - p.z) - Math.hypot(b[1].x - p.x, b[1].z - p.z));
      this.queue = want.map(([k]) => k);
    }
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < budget) {
      const c = this.cells.get(this.queue.shift()!)!;
      if (!c.mesh) this.build(c);
    }
  }

  /** Every cell within range is built (for stills and reduced motion). */
  pending() {
    return this.queue.length;
  }

  private build(c: { items: Item[]; mesh?: Mesh }) {
    const g = this.ctx.groundAt;
    const b = new Builder();
    for (const { kind, rec } of c.items) {
      if (kind === 'pier') this.pier(b, rec);
      else {
        const ring = ringOf(rec, kind === 'building' ? 3 : 2);
        let lo = Infinity;
        let hi = -Infinity;
        for (const [x, z] of ring) {
          const h = Math.max(0, g(x, z));
          lo = Math.min(lo, h);
          hi = Math.max(hi, h);
        }
        const h = rec[1]! / 10;
        const base = (lo + hi) / 2;
        const y0 = kind === 'building' && rec[2]! > 0 ? base + rec[2]! / 10 : lo - 0.8;
        b.ground = lo;
        // A slight, stable variation between buildings (by OSM id), still monochrome.
        const tone = kind === 'tank' ? TONE.tank : TONE.building * (0.92 + 0.16 * (((Math.abs(rec[0]!) * 2654435761) >>> 0) / 4294967296));
        b.footprint(ring, y0, base + h, tone);
      }
    }
    if (!b.pos.length) return;
    const geo = b.geometry();
    const mesh = new Mesh(geo, this.material);
    c.mesh = mesh;
    this.triangles += b.pos.length / 9;
    this.root.add(mesh);
  }

  /** Piers and quays: areas become decks; lines are quay faces with a deck strip on their land side. */
  private pier(b: Builder, rec: number[]) {
    const g = this.ctx.groundAt;
    const closed = rec[1] === 1;
    const pts = ringOf(rec, 3);
    b.ground = 0;
    if (closed) {
      b.footprint(pts, -2, DECK, TONE.pier);
      return;
    }
    const width = rec[2]! > 0 ? rec[2]! / 10 : 9;
    const a = new Vector3();
    const n = new Vector3();
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i]!;
      const [bx, bz] = pts[i + 1]!;
      a.set(bx - ax, 0, bz - az);
      const len = a.length();
      if (len < 0.5) continue;
      n.set(-a.z / len, 0, a.x / len);
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      // The land side is the higher one.
      if (g(mx - n.x * 10, mz - n.z * 10) > g(mx + n.x * 10, mz + n.z * 10)) n.negate();
      const top = Math.min(5, Math.max(DECK, g(mx + n.x * width, mz + n.z * width)));
      b.footprint(
        [
          [ax, az],
          [bx, bz],
          [bx + n.x * width, bz + n.z * width],
          [ax + n.x * width, az + n.z * width],
        ],
        -2,
        top,
        TONE.pier,
      );
    }
  }

  dispose() {
    for (const c of this.cells.values()) c.mesh?.geometry.dispose();
    this.material.dispose();
  }
}

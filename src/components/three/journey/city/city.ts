import { Color, DataTexture, Group, Mesh, RGBAFormat, type ShaderMaterial, UnsignedByteType, Vector3, Vector4 } from 'three';
import { withBase } from '../../../../lib/url';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { nanSafe } from '../effects';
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
 * At night: building walls carry a sparse grid of windows (withWindows), a few lit
 * in a dim warm tone, varied per building and under the bloom threshold. Lighting
 * is per building (setWindows), so a stop can light its own street (J3's Jellybean
 * Row lights its row as its chapter moment).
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
  /** The campus's outdoor walkways: [id, kind (0 footway, 1 path, 2 pedestrian, 3 steps), x0, z0, …] (dm). */
  paths?: number[][];
  /** The campus's building entrances: [id, x, z] (dm). */
  entrances?: number[][];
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
/** How far a waterfront building's quay apron reaches past its walls, metres. */
const APRON = 4;

/** The city's default window lighting for a building (a sparse, varied base: about a fifth are dark), to restore it. */
export function baseLights(id: number): Lights {
  return hash01(id, 1) < 0.2 ? { lit: 0, gain: 0, ordered: false } : { lit: 0.04 + 0.2 * hash01(id, 2) ** 2, gain: 0.28 + 0.2 * hash01(id, 3), ordered: false };
}

/** A building's window lighting (setWindows). */
export interface Lights {
  lit: number;
  gain: number;
  ordered?: boolean;
}

type Item = { kind: 'building' | 'tank' | 'pier'; rec: number[]; index: number };

/** Floors and bays of the window grid (metres), and where the ground floor's windows start. */
const WINDOW = { bay: 3.4, floor: 3.1, sill: 1.4 } as const;
/** The ordered windows' sequence (withWindows): window k of a wall (row by row from the ground, k = floor × bays + bay) has the
 * value fract((k + 1) × ORDER_K) and is lit once the building's lit fraction reaches it. Exact in float (small integers),
 * so JS can tell which window a fraction lights (windowSequence). */
const ORDER_K = '0.618034';

/**
 * A wall's ordered windows (setWindows `ordered`), in the order they light: each window's bay and floor (from the
 * wall's start and its ground), and the lit fraction that lights it and every one before it (the midpoint below the
 * next one's value, so a byte's rounding can't light one more or one less). `wallH` is the wall's height from its base.
 */
export function windowSequence(len: number, wallH: number) {
  if (wallH <= WINDOW.sill + 2.2) return [];
  const bays = Math.floor(len / WINDOW.bay);
  const floors = Math.floor((wallH - WINDOW.sill - 0.8) / WINDOW.floor);
  const k0 = Number(ORDER_K);
  const cells: { bay: number; floor: number; v: number; lit: number }[] = [];
  for (let f = 0; f < floors; f++) for (let b = 0; b < bays; b++) cells.push({ bay: b, floor: f, v: (((f * bays + b + 1) * k0) % 1 + 1) % 1, lit: 0 });
  cells.sort((a, b) => a.v - b.v);
  cells.forEach((c, i) => (c.lit = i + 1 < cells.length ? (c.v + cells[i + 1]!.v) / 2 : 1));
  return cells;
}

/** Where a window's pane sits on its wall (metres along from the wall's start, up from its base): its centre. */
export function windowCentre(bay: number, floor: number) {
  return { along: (bay + 0.5) * WINDOW.bay, up: WINDOW.sill + (floor + 0.46) * WINDOW.floor };
}

/** Warm lights that can reveal a kept building's paint (CityLayer's uPaintL), at most. */
export const PAINT_MAX = 32;
/** How strongly the light shows a paint (well under the walkers' lights and the lit panes). */
const PAINT_GAIN = 0.7;
/** The paints (linear RGB, muted): deep red, mustard, teal, plum, slate blue. */
const PAINTS = [
  [0.3, 0.035, 0.035],
  [0.36, 0.22, 0.03],
  [0.03, 0.2, 0.19],
  [0.2, 0.05, 0.18],
  [0.07, 0.11, 0.26],
] as const;

/** A stable 0..1 hash of an OSM id (and a salt). */
const hash01 = (id: number, salt = 0) => (((Math.abs(id) + salt * 7919) * 2654435761) >>> 0) / 4294967296;

/**
 * Patches a structure material (vertical) with windows on its walls: a grid of
 * darker panes on solid wall faces (attribute `wall`), a fraction of them lit in a
 * dim warm tone. Each building's lit fraction and gain come from a lookup texture
 * (one texel per building index, attribute `building`). The panes fade into the
 * wall where a bay is only a few pixels (no moiré in the distance). Injected by
 * string, like withReveal; the lab's shader source is not edited.
 */
export function withWindows<M extends ShaderMaterial>(material: M, lights: DataTexture, warm: { value: Color }): M {
  const out = '// Unbuilt faces take the sky colour';
  const vmain = 'void main() {';
  if (!material.fragmentShader.includes(out) || !material.vertexShader.includes(vmain)) throw new Error('city: unexpected structure shader');
  material.vertexShader = material.vertexShader.replace(
    vmain,
    `attribute vec4 wall;
attribute float building;
uniform sampler2D uWindows;
varying vec4 vWall;
varying vec3 vWin;
varying vec3 vFlags;
${vmain}
  vWall = wall;
  int bi = int(building + 0.5);
  int tw = textureSize(uWindows, 0).x;
  vec4 wl = texelFetch(uWindows, ivec2(bi % tw, bi / tw), 0);
  vWin = vec3(wl.r, wl.g, building);
  // Hidden (a stop draws its own version of the building: b 255), whether it recedes with uRecede, and whether its
  // windows light in a fixed order (b 85: setWindows' \`ordered\`).
  vFlags = vec3(building < 0.0 ? 0.0 : step(0.66, wl.b), building < 0.0 ? 1.0 : wl.a, building < 0.0 ? 0.0 : step(0.2, wl.b) * (1.0 - step(0.5, wl.b)));`,
  );
  material.fragmentShader = material.fragmentShader
    .replace(
      'void main()',
      `uniform vec3 uWarm;
uniform float uRecede, uKeepDim, uPaintOn;
// A box cut out of the city's buildings (a stop draws a room behind it: Memorial's University Centre lobby): its
// centre, its axes (unit), its half-sizes along them and up (half.x 0: none).
uniform vec3 uCutC, uCutA, uCutB, uCutH, uCut2C, uCut2H;
uniform int uPaintN;
uniform vec4 uPaintL[${PAINT_MAX}];
varying vec4 vWall;
varying vec3 vWin;
varying vec3 vFlags;
// A building's paint (PAINTS, by a hash of its index): muted jellybean colours.
vec3 paintOf(float b) {
  float k = floor(fract(sin(b * 12.9898 + 4.1) * 43758.5453) * ${PAINTS.length}.0);
  ${PAINTS.map((c, i) => `if (k < ${i + 1}.0) return vec3(${c.map((v) => v.toFixed(3)).join(', ')});`).join('\n  ')}
  return vec3(${PAINTS[0]!.map((v) => v.toFixed(3)).join(', ')});
}
void main()`,
    )
    // Kept out of the recede (a stop's own street): the lit fill darkens to charcoal by uKeepDim, so a sunward facade
    // close up reads like the stops' own structures; the edges and the lit panes (added after) keep their strength.
    .replace('vec3 lit = base * (0.1 + 0.2 * hemi + 1.15 * diff);', `vec3 lit = base * (0.1 + 0.2 * hemi + 1.15 * diff);
  lit *= 1.0 - uKeepDim * (1.0 - vFlags.y);
  // Colour comes with light (George Street, after Jellybean Row): a kept building's paint shows only where warm light
  // falls on it (doorways, signs, shopfronts, string lights, lit windows: uPaintL, xyz and reach in metres), fading to
  // charcoal away from them and up the walls.
  if (uPaintOn > 0.0 && vFlags.y < 0.5) {
    float w = 0.0;
    for (int i = 0; i < ${PAINT_MAX}; i++) {
      if (i >= uPaintN) break;
      vec4 L = uPaintL[i];
      vec3 d = vWorld - L.xyz;
      w += exp(-dot(d, d) / (L.w * L.w));
    }
    // Soft saturation, and the street's light thins out up the walls (a window's own glow still shows a little).
    w = (1.0 - exp(-w)) * mix(0.3, 1.0, 1.0 - smoothstep(3.0, 9.0, vWall.y));
    lit += paintOf(vWin.z) * mix(vec3(1.0), uWarm, 0.35) * w * w * ${PAINT_GAIN.toFixed(2)} * uPaintOn;
  }`)
    .replace('vec3 wp = vWorld;', 'if (vFlags.x > 0.5) discard;\n  { vec3 cd = vWorld - uCutC; if (uCutH.x > 0.0 && abs(dot(cd, uCutA)) < uCutH.x && abs(dot(cd, uCutB)) < uCutH.y && abs(cd.y) < uCutH.z) discard; }\n  { vec3 cd = vWorld - uCut2C; if (uCut2H.x > 0.0 && abs(dot(cd, uCutA)) < uCut2H.x && abs(dot(cd, uCutB)) < uCut2H.y && abs(cd.y) < uCut2H.z) discard; }\n  vec3 wp = vWorld;')
    // Receding (a stop's own subject in front): the rest of the city sinks into the haze, its wire too.
    .replace('vec3 col = mix(face, wire, wireAmt);', 'vec3 col = mix(face, wire, wireAmt);\n  col = mix(col, sky, uRecede * vFlags.y);')
    .replace(
      out,
      `if (vWall.w > ${(WINDOW.sill + 2.2).toFixed(1)}) {
    // Bays along the wall, floors up it; only whole bays, and floors under the roof.
    vec2 cell = vec2(vWall.x / ${WINDOW.bay.toFixed(1)}, (vWall.y - ${WINDOW.sill.toFixed(1)}) / ${WINDOW.floor.toFixed(1)});
    vec2 id = floor(cell);
    vec2 fc = fract(cell);
    vec2 aw = max(fwidth(cell), vec2(1e-4));
    float bays = floor(vWall.z / ${WINDOW.bay.toFixed(1)});
    float floors = floor((vWall.w - ${WINDOW.sill.toFixed(1)} - 0.8) / ${WINDOW.floor.toFixed(1)});
    float inGrid = step(0.0, id.x) * step(id.x, bays - 1.0) * step(0.0, id.y) * step(id.y, floors - 1.0);
    vec2 lo = smoothstep(vec2(0.24, 0.22) - aw, vec2(0.24, 0.22) + aw, fc);
    vec2 hi = 1.0 - smoothstep(vec2(0.76, 0.7) - aw, vec2(0.76, 0.7) + aw, fc);
    float pane = lo.x * lo.y * hi.x * hi.y * inGrid;
    // A bay under ~3 px: the panes fade into the wall.
    float seen = 1.0 - smoothstep(0.18, 0.4, max(aw.x, aw.y));
    // (Ordered: each wall's windows light in a fixed sequence, ORDER_K, so a lit fraction lights an exact count.)
    float on = vFlags.z > 0.5
      ? step(fract((id.y * bays + id.x + 1.0) * ${ORDER_K}), vWin.x)
      : step(hash13(vec3(id, vWin.z * 0.137)), vWin.x);
    lit *= 1.0 - 0.38 * pane * seen;
    // Lit panes: dim and warm, a little uneven, well under the bloom threshold.
    lit += uWarm * vWin.y * (0.75 + 0.5 * hash13(vec3(id.yx, vWin.z))) * pane * on * mix(0.45, 1.0, seen) * solid;
  }
  ${out}`,
    );
  material.uniforms.uWindows = { value: lights };
  material.uniforms.uWarm = warm;
  material.uniforms.uRecede = { value: 0 };
  material.uniforms.uKeepDim = { value: 0 };
  material.uniforms.uPaintOn = { value: 0 };
  material.uniforms.uCutC = { value: new Vector3() };
  material.uniforms.uCutA = { value: new Vector3(1, 0, 0) };
  material.uniforms.uCutB = { value: new Vector3(0, 0, 1) };
  material.uniforms.uCutH = { value: new Vector3() };
  // (A second box, on the same axes: Memorial's light well up through the University Centre's roof.)
  material.uniforms.uCut2C = { value: new Vector3() };
  material.uniforms.uCut2H = { value: new Vector3() };
  material.uniforms.uPaintN = { value: 0 };
  material.uniforms.uPaintL = { value: Array.from({ length: PAINT_MAX }, () => new Vector4()) };
  material.needsUpdate = true;
  return material;
}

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
    .replace('void main()', 'uniform float uRadial, uNear;\nvoid main()')
    .replace(
      axis,
      // uNear (metres): what stands within it of the camera dissolves (a screen-space dither), so lone
      // buildings on the slope under a low camera never read as stray boxes. 0: off.
      `if (uNear > 0.0) {
    float keep = smoothstep(uNear * 0.88, uNear, length(wp - cameraPosition));
    if (keep < 1.0 && keep <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
  }
  float axis = wp.y - uOrigin.y + uRadial * length(wp.xz - uOrigin.xz);`,
    )
    // Not yet reached by the draw front: nothing (seen from above, sky-coloured faces would show against the water).
    .replace(out, 'if (drawn <= 0.002 && solid <= 0.002) discard;\n  ' + out);
  material.uniforms.uRadial = { value: k };
  material.uniforms.uNear = { value: 0 };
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
  /** Per building index: lit fraction and gain (bytes), read by the window shader. */
  private lights: DataTexture;
  /** OSM id of each building index. */
  readonly ids: number[];

  constructor(
    private ctx: LandmarkContext,
    data: CityData,
  ) {
    // Window lighting: a sparse, varied base. About a fifth of the buildings are dark.
    this.ids = data.buildings.map((r) => r[0]!);
    const W = 256;
    const H = Math.max(1, Math.ceil(this.ids.length / W));
    this.lights = new DataTexture(new Uint8Array(W * H * 4), W, H, RGBAFormat, UnsignedByteType);
    this.setWindows(() => true, baseLights);
    // Every building recedes with uRecede (0 unless a stop sets it), none hidden.
    this.setFlags(() => true, { hidden: false, recede: true });
    const warm = { value: new Color() };
    warm.value.setStyle(getComputedStyle(document.documentElement).getPropertyValue('--signal-fire').trim() || '#ff7a3d');
    // Towards a lamp's tungsten (less saturated than the flame).
    warm.value.lerp(new Color(1, 0.8, 0.5), 0.6);
    const mat = withWindows(withReveal(nanSafe(structureMaterial(ctx.shared, ctx.tokens.stone, { vertical: true, shade: true })), 1), this.lights, warm);
    // A city-sized transition: soft, irregular fronts tens of metres wide.
    mat.uniforms.uSoft!.value = 26;
    mat.uniforms.uNoiseAmp!.value = 30;
    this.wire = { value: ctx.tokens.wire.clone() };
    mat.uniforms.uWire = this.wire;
    this.material = mat;
    // Fully built until a stop drives the reveal (the harbour does, from its splash).
    this.setReveal(new Vector3(), 1e5, 1e5, 1e5);
    const add = (kind: Item['kind'], rec: number[], x: number, z: number) => {
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      let c = this.cells.get(key);
      if (!c) this.cells.set(key, (c = { x: (Math.floor(x / CELL) + 0.5) * CELL, z: (Math.floor(z / CELL) + 0.5) * CELL, items: [] }));
      c.items.push({ kind, rec, index: kind === 'building' ? data.buildings.indexOf(rec) : -1 });
    };
    data.buildings.forEach((r) => add('building', r, r[3]! / 10, r[4]! / 10));
    for (const r of data.tanks) add('tank', r, r[2]! / 10, r[3]! / 10);
    for (const r of data.piers) add('pier', r, r[3]! / 10, r[4]! / 10);
  }

  /**
   * Window lighting per building: for every building `which` selects (by OSM id and
   * index), `lit` is the fraction of its windows lit (0..1) and `gain` their
   * brightness (0..1; 1 is still under the bloom threshold). A function gives each
   * building its own values. `ordered` (kept until set again): its windows light in a
   * fixed sequence instead of at random, so a fraction lights an exact count and the
   * caller knows which (windowSequence: George Street lights one window per song).
   */
  setWindows(
    which: (id: number, index: number) => boolean,
    v: Lights | ((id: number, index: number) => Lights),
  ) {
    const d = this.lights.image.data as Uint8Array;
    let changed = false;
    this.ids.forEach((id, i) => {
      if (!which(id, i)) return;
      const x = typeof v === 'function' ? v(id, i) : v;
      if (x.ordered !== undefined) this.ordered[i] = x.ordered;
      changed = this.put(d, i * 4, Math.round(Math.min(1, Math.max(0, x.lit)) * 255)) || changed;
      changed = this.put(d, i * 4 + 1, Math.round(Math.min(1, Math.max(0, x.gain)) * 255)) || changed;
      changed = this.put(d, i * 4 + 2, this.flagB(i)) || changed;
    });
    if (changed) this.lights.needsUpdate = true;
  }

  /** Writes a byte; true if it changed (a stop may re-assert its state every frame: no upload when nothing moved). */
  private put(d: Uint8Array, k: number, v: number) {
    if (d[k] === v) return false;
    d[k] = v;
    return true;
  }

  /** Per building index: hidden, and ordered windows (both in the texture's blue byte). */
  private hidden: boolean[] = [];
  private ordered: boolean[] = [];
  private flagB(i: number) {
    return this.hidden[i] ? 255 : this.ordered[i] ? 85 : 0;
  }

  /**
   * Per building: `hidden` (a stop draws its own version, e.g. Jellybean Row's houses) and `recede` (it sinks into the
   * haze as the material's uRecede rises: a stop's own subject stands out in front of the city).
   */
  setFlags(which: (id: number, index: number) => boolean, v: { hidden?: boolean; recede?: boolean }) {
    const d = this.lights.image.data as Uint8Array;
    let changed = false;
    this.ids.forEach((id, i) => {
      if (!which(id, i)) return;
      if (v.hidden !== undefined) {
        this.hidden[i] = v.hidden;
        changed = this.put(d, i * 4 + 2, this.flagB(i)) || changed;
      }
      if (v.recede !== undefined) changed = this.put(d, i * 4 + 3, v.recede ? 255 : 0) || changed;
    });
    if (changed) this.lights.needsUpdate = true;
  }

  /** The reveal: fronts (metres along the axis) and their origin. */
  setReveal(origin: Vector3, draw: number, scan: number, build: number) {
    const u = this.material.uniforms;
    u.uOrigin!.value.copy(origin);
    u.uDraw!.value = draw;
    u.uScan!.value = scan;
    u.uBuild!.value = build;
  }

  private lastTick = -1;
  /**
   * Once per frame, whichever city stop calls it first (several are loaded at once): builds the cells
   * within `range` of p, at most `budget` ms.
   */
  tick(time: number, p: Vector3, range: number, budget = 4) {
    if (time === this.lastTick) return;
    this.lastTick = time;
    this.update(p, range, budget);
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
    for (const { kind, rec, index } of c.items) {
      // Window data on every vertex of the cell (a no-window tag on all but buildings).
      b.walls = kind === 'building' ? index : -1;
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
        let base = (lo + hi) / 2;
        // A building at the water's edge (its whole footprint within a deck of the sea: the Southside's wharves) stands on a quay
        // apron, as the piers do; otherwise the water draws over its ground and it floats.
        // (Known ground only: 0 is the sampler's no-data, or the sea.)
        if (kind === 'building' && lo > 0.5 && hi < DECK + 1) {
          const cx = ring.reduce((t, p) => t + p[0], 0) / ring.length;
          const cz = ring.reduce((t, p) => t + p[1], 0) / ring.length;
          const apron = ring.map(([x, z]): [number, number] => {
            const dx = x - cx;
            const dz = z - cz;
            const d = Math.hypot(dx, dz) || 1;
            return [x + (dx / d) * APRON, z + (dz / d) * APRON];
          });
          b.ground = 0;
          b.footprint(apron, -2, DECK, TONE.pier);
          base = Math.max(base, DECK);
          lo = Math.max(lo, DECK);
        }
        const y0 = kind === 'building' && rec[2]! > 0 ? base + rec[2]! / 10 : lo - 0.8;
        b.ground = lo;
        // A stable variation between buildings (by OSM id), still monochrome.
        const tone = kind === 'tank' ? TONE.tank : TONE.building * (0.86 + 0.26 * hash01(rec[0]!));
        // Windows count from the ground (or the part's own base), not from the buried footing.
        b.footprint(ring, y0, base + h, tone, true, kind === 'building' && rec[2]! > 0 ? y0 : lo);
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
    this.lights.dispose();
  }
}

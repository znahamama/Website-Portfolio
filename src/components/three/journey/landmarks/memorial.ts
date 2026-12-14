import { slicer } from './slice';
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  ShapeUtils,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  Vector4,
  type PerspectiveCamera,
} from 'three';
import { MEM_CAIR, MEM_CAIR_AT, MEM_CAIR_SCREEN, MEM_UC_ROOF, memUcOf, MEM_CLEAR, MEM_COURSES, MEM_DATES, MEM_DETOUR, MEM_DETOUR_LINE, MEM_DETOUR_WALK, MEM_DWELL_LENGTH, MEM_TOASTS, memUc, memWalkAt, MEM_EYE_LENGTH, MEMORIAL, memBaseVh, memEyeAt, memEyeSigma, memNearDetour, ROUTE, type Station } from '../../../../journey/route';
import { withBase } from '../../../../lib/url';
import { journey } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { baseLights, loadCity, PAINT_MAX, type CityData } from '../city/city';
import type { SharedCity } from '../city/shared';
import { nanSafe, SAFE_N, withEdges } from '../effects';
import { late, unlate } from '../late-pass';
import { createFigures, STEP } from './figures';
import { projectBox, TagLayer } from './tags';
import { createYou, DESK_Y, SEAT_Y } from './you';
import type { Landmark, LandmarkContext } from './types';

/**
 * Stop 5: Memorial University (the St. John's campus) → the BSc, the AWS certification and the CAIR internship. Step 1
 * of 2: the place and the walk. A first-person walk at night, at eye level, forward only (route.ts MEMORIAL.walk,
 * MEM_PACE): from the service road by the entrance sign, along the Queen Elizabeth II Library's stepped north-east side
 * (the terraces on the left), round its north corner, up the steps onto the tower plaza, through the arch at Memorial
 * Tower's base, to the University Centre's lit entrance.
 *
 * The landmarks, modelled from the reference photographs on their OSM footprints (route.ts MEMORIAL):
 *  - the Queen Elizabeth II Library (OSM relation 9072451; the city's box for it hidden): a two-storey concrete base (a
 *    glazed ground floor behind columns on the terrace sides, a band with a window strip), then nine stepped terraces
 *    on the north-west and north-east sides, each a band of glass over a sloping brown band, stepping back as they rise
 *    and meeting in a hip at the north corner; the south-east and south-west sides brick over the concrete, with strip
 *    windows, the name on the south-east fascia. Warm-lit at night, row by row (uRowLit: step 2 lights them one per
 *    semester), students' silhouettes in some windows, a few switching on and off;
 *  - Memorial Tower (OSM node 2048250898): a plain concrete slab, board-formed panel lines, a round clock with working
 *    hour and minute hands (St. John's time) glowing at night, a shield below it (a plain shape in muted maroon and
 *    gold: not the university's crest), the walk-through arch at its base, on the raised plaza (OSM way 1158839929:
 *    its deck, retaining walls and grass banks) with double-headed lamp posts, planters, picnic tables and bike stands;
 *  - the University Centre (OSM way 649770927): its plaza entrance (OSM node 6097155588) under a lit overhanging canopy;
 *  - the entrance sign: maroon, "MEMORIAL UNIVERSITY" in plain type (no logo, no wordmark). Illustrative placement.
 *
 * The Signal look at night, as George Street: charcoal, fine edges, warm light, colour only where light lands (the
 * lamps' pools reveal the brick, the grass, the wood, the sign's maroon: uPool). The service road is the ground's own
 * between its snowbanks (no wet sheen: the campus is snowy, and the sheen read as a black puddle). Life, dim, in the background the whole time: students walking both ways on the paths
 * and the steps (some with backpacks), groups talking on the plaza and at the University Centre's door, people at the
 * picnic tables, light snow falling, snowbanks along the road and the paths. Capped on phones.
 *
 * Reduced motion: the camera follows scroll exactly (no sway), nobody walking, the snow still, the clock still.
 * Step 2 (not yet): the story's beats on this geometry (the terrace rows, the clock, the shield, the beam from the
 * tower's top, the threads at the University Centre, the tilt to the sky).
 */

/** The terraces: rows, each row's rise (m) and set-back (m), its glass band's height (m). */
const TERRACE = { rows: 9, rise: 1.9, back: 1.7, glass: 0.85, first: 0.6 } as const;
/** The library's base: ground-floor height, the band above it, the colonnade's set-back and column spacing (m). */
const LIB_BASE = { ground: 3.8, band: 4.6, recess: 1.3, bay: 6.1 } as const;
/**
 * The library station (route.ts stations 'study'): the colonnade bay whose glazing opens on a lit study room, you at a
 * desk just inside the glass. `u`: the bay's middle along the north-east side from the north corner (m; mid-way between
 * the columns at 56.8 and 63.1, where the approved walk sees the desk largest while it is still in frame: measured,
 * route.ts cues); `half` the opening's half-width, `depth` the room's; `yaw` how far you sit turned from the window
 * towards the approaching walk (radians); the ceiling's brightness. Its moment is scrubbed by scroll (route.ts cues).
 */
const STUDY = { u: 60, half: 2.65, depth: 4.2, yaw: 0.8, ceiling: 0.42 } as const;
/**
 * The tower station ('grad', graduation): the clock's spin on the way to the tower while its dates step through the
 * terms (route.ts MEM_DATES; the minute hand's turns, the hour hand's a twelfth, faster as the dates advance; not whole,
 * so after graduation the hands ease on to whole turns, which is the real time again). Its moment is scrubbed by scroll
 * (route.ts cues grad → gradDone, MEM_GRAD_VH).
 */
const GRAD = { turns: 20.37 } as const;
/** Graduation at its phase g (0..1): the hands stop; the face flares and turns gold, the shield glows, the tower is
 * floodlit gold; then the beam rises from the roof (the gaze rising with it, `lift`), finished well before the walk
 * goes on; at the very end the hands ease on to the real time. The gold and the beam stay. */
function gradOf(g: number) {
  return {
    back: smooth(0.86, 1, g),
    flare: smooth(0, 0.08, g) * (1 - smooth(0.25, 0.55, g)),
    warm: smooth(0, 0.12, g),
    shield: smooth(0.04, 0.3, g),
    tower: smooth(0.06, 0.35, g),
    beamOn: smooth(0.26, 0.32, g),
    rise: smooth(0.3, 0.78, g),
    lift: smooth(0.2, 0.7, g),
  };
}
/** Graduation's beam: a shaft of gold light from the tower's roof, its height (m: short enough to stand whole in the
 * frame from the foot of the steps, fading out towards its top) and its half-widths (core, halo; m). */
const BEAM = { h: 36, core: 0.42, halo: 3.2 } as const;
/**
 * The AWS station ('aws'): a banner on the plaza's lamp past the arch (MEMORIAL.lamps[lamp], OSM street_lamp
 * 8439120711: in frame through the arch from the top of the steps and as the walk crosses to it, desktop and phones,
 * measured), hung on two arms on the side away from the walk, facing the point `face` (tower metres, so it is seen
 * through the arch); its size and its bottom's height above the plaza (m). It lights up between the station's cues
 * (scrolled), its text the certification's date and title (the yaml).
 */
const BANNER = { lamp: 0, w: 1.25, h: 2.6, y: 2.2, gap: 0.16, face: [-3, 4] } as const;
/**
 * The AWS badge on the banner (the yaml's `badge`, exactly as issued: never redrawn, recoloured, cropped or stretched;
 * square, its transparency kept): its width (m), and its glow round it (a soft halo of its own shape, additive, behind
 * it: the image itself is never tinted). It lights with the banner's text.
 */
const BADGE = { w: 0.86, glow: 1.5 } as const;
/** The badge's centre down the banner (a share of its height from the top): under the date and the title's lines. */
const BADGE_V = 0.71;
/**
 * The CAIR laptop's screen (a canvas texture, first person: stations 'cair'): its size (px; 16:10), and the type on
 * it, desktop and phones (px: phones larger, fewer columns), redrawn at most this often while typing (s).
 */
/** The laptop's screen canvas (px) and its type sizes (desktop, phones; each also fitted to the widest line it holds). */
const SCREEN = { w: 1280, h: 800, font: [24, 40], redraw: 1 / 14 } as const;

/** The library's ground floor (m above the sea): between the north corner's ground and the east corner's. */
const LIB_FLOOR = 62.6;
/** Night: how much of each terrace row's glass is lit at the start (step 2 drives uRowLit row by row). */
const ROW_LIT = 0.72;
/** Life (desktop, phones): walkers, standing in groups, seated at the tables. */
const LIFE = { walkers: [22, 10], standing: [16, 8], seated: [8, 4] } as const;
/** People near the lens dissolve (m, horizontal from their feet): gone within the first, whole beyond the second. */
const FIG_FADE = [4.5, 8] as const;
/** Snowflakes (desktop, phones), in a box round the camera (m). */
const SNOW = { n: [1600, 700], box: [36, 18, 36] } as const;
/** Light pools: at most this many (the material's array). */
const POOLS = 32;
/** The campus within this of the tower stays out of the city's recede (m). */
const KEEP = 260;
const RECEDE = 0.6;
const KEEP_DIM = 0.66;
/** The terrain's wire width (px): the lab's, and the campus at night's. */
const LAND_WIRE = 1.15;
const LAND_WIRE_NIGHT = 0.4;
/** The camera's sway at eye level (m, radians per second), and its step bob (m). */
const SWAY = { side: 0.035, up: 0.02, look: 0.05, bob: 0.018 } as const;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
/** Turns unit direction a towards unit direction b by fraction w of the angle between them, evenly (a slerp; a
 * normalised lerp bunched most of a wide turn round its middle). Writes into a. */
function turnTowards(a: Vector3, b: Vector3, w: number) {
  const c = MathUtils.clamp(a.dot(b), -1, 1);
  const th = Math.acos(c);
  if (th < 1e-5) return a;
  const sn = Math.sin(th);
  return a.multiplyScalar(Math.sin((1 - w) * th) / sn).addScaledVector(b, Math.sin(w * th) / sn).normalize();
}

/** The stretch of the timeline the snow is paced on (an entry's start, dwell and end, vh). */
type Span = { start: number; dwellStart: number; end: number; cues: Record<string, number> };
/**
 * How much snow is falling (0..1) along the stop: a few flakes as the approach leaves George Street, thickening to all
 * of it by the sign; none inside the University Centre's hall (CAIR); after the CAIR moment it thins out as the view
 * lifts to the sky (clear for the night sky), gone 34 vh into the end move (the night sky's approach, route.ts).
 */
function snowAmount(u: number, e: Span) {
  const into = 0.04 * smooth(e.start, e.start + 12, u) + 0.96 * smooth(e.start + 12, e.dwellStart, u) ** 1.6;
  // (None indoors: from the University Centre's door until the end move has risen out of the light well; and after the
  // CAIR moment it thins out for the night sky.)
  const door = e.cues.cairDoor ?? Infinity;
  const indoors = smooth(door - 1, door + 2, u) * (1 - smooth(e.end + 26, e.end + 34, u));
  return into * (1 - indoors) * (1 - smooth(e.cues.cairDone ?? e.end, e.end + 34, u));
}
/**
 * Step 2's hook: the seasons while the clock spins (snow in the winter terms, none in the others). It multiplies
 * snowAmount; any value between 0 and 1 thins the snow a flake at a time, so the seasons come and go gradually. Step 1:
 * winter throughout.
 */
function snowSeason(_u: number, _e: Span) {
  return 1;
}
/** A stable 0..1 hash. */
const h01 = (n: number, salt = 0) => ((((Math.round(n) + salt * 7919) * 2654435761) >>> 0) % 100000) / 100000;
/** A seeded PRNG (mulberry32): a stream of independent 0..1 values, for scattering many things at once. */
function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Surface kinds (the shader's vMat.x). */
const K = { concrete: 0, glass: 1, band: 2, brick: 3, tower: 4, lobby: 5, baseband: 6, canopy: 7, trim: 8, grass: 9, paving: 10, metal: 13, wood: 14, snow: 15, shelf: 16, book: 17, screen: 18, paper: 19, carpet: 20, tiles: 21, rack: 22, door: 23 } as const;

type V2 = readonly [number, number];

/**
 * A small mesh builder: triangles with barycentrics for the structure shader's wire (outline edges only), a shade, and
 * per vertex the surface kind and its own coordinates (metres along, up, and a parameter: a terrace row, a gain).
 */
class Geo {
  pos: number[] = [];
  bary: number[] = [];
  shade: number[] = [];
  mat: number[] = [];
  nrm: number[] = [];
  private static e1 = new Vector3();
  private static e2 = new Vector3();
  tri(a: Vector3, b: Vector3, c: Vector3, k: number, ua: V2, ub: V2, uc: V2, w: number, shade: number, eAB = true, eBC = true, eCA = true) {
    // The face's own normal, exact (the shader's from screen derivatives of the world position was 0 where the
    // campus's ~3.9 km coordinates round a pixel's step away: normalize(0) is NaN, and bloom spread that one pixel into
    // a black box). A sliver with no area has no normal and covers nothing: dropped.
    const n = Geo.e1.subVectors(b, a).cross(Geo.e2.subVectors(c, a));
    const area2 = n.length();
    if (area2 < 1e-6) return;
    n.divideScalar(area2);
    const hA = eBC ? 0 : 1;
    const hB = eCA ? 0 : 1;
    const hC = eAB ? 0 : 1;
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.bary.push(1, hB, hC, hA, 1, hC, hA, hB, 1);
    this.shade.push(shade, shade, shade);
    this.nrm.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
    for (const u of [ua, ub, uc]) this.mat.push(k, u[0], u[1], w);
  }
  /** Quad a-b-c-d (around its edge), its corners' surface coordinates; the a–c diagonal never draws. */
  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, k: number, uv: readonly V2[], w = 0, shade = 0.62, e: readonly boolean[] = [true, true, true, true]) {
    this.tri(a, b, c, k, uv[0]!, uv[1]!, uv[2]!, w, shade, e[0], e[1], false);
    this.tri(a, c, d, k, uv[0]!, uv[2]!, uv[3]!, w, shade, false, e[2], e[3]);
  }
  /** A wall from a to b (horizontal ends), y0 → y1: u along from a, v up from `base`. */
  wall(a: V2, b: V2, y0: number, y1: number, k: number, w = 0, shade = 0.62, base = y0, edges?: readonly boolean[]) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.quad(new Vector3(a[0], y0, a[1]), new Vector3(b[0], y0, b[1]), new Vector3(b[0], y1, b[1]), new Vector3(a[0], y1, a[1]), k, [[0, y0 - base], [L, y0 - base], [L, y1 - base], [0, y1 - base]], w, shade, edges);
  }
  /** A flat polygon in a plane: its corners in 3D and in the plane's 2D coordinates (u, v), triangulated (holes allowed). */
  poly(pts3: Vector3[], pts2: V2[], k: number, w = 0, shade = 0.62, holes: { p3: Vector3[]; p2: V2[] }[] = []) {
    const tris = ShapeUtils.triangulateShape(
      pts2.map(([x, y]) => new Vector2(x, y)),
      holes.map((h) => h.p2.map(([x, y]) => new Vector2(x, y))),
    );
    const all3 = [...pts3, ...holes.flatMap((h) => h.p3)];
    const all2 = [...pts2, ...holes.flatMap((h) => h.p2)];
    // Outline edges: consecutive points of the outer ring or of one hole.
    const ringOf: number[] = [];
    const idx: number[] = [];
    pts3.forEach((_, i) => (ringOf.push(0), idx.push(i)));
    holes.forEach((h, r) => h.p3.forEach((_, i) => (ringOf.push(r + 1), idx.push(i))));
    const sizes = [pts3.length, ...holes.map((h) => h.p3.length)];
    const edge = (i: number, j: number) => ringOf[i] === ringOf[j] && (Math.abs(idx[i]! - idx[j]!) === 1 || Math.abs(idx[i]! - idx[j]!) === sizes[ringOf[i]!]! - 1);
    for (const [a, b, c] of tris) this.tri(all3[a!]!, all3[b!]!, all3[c!]!, k, all2[a!]!, all2[b!]!, all2[c!]!, w, shade, edge(a!, b!), edge(b!, c!), edge(c!, a!));
  }
  /** A box on axes (unit, horizontal) ax and az round a centre at its foot, sizes along them, y0 → y1. */
  box(c: Vector3, ax: Vector3, az: Vector3, sx: number, sz: number, y0: number, y1: number, k: number, w = 0, shade = 0.62, top = true) {
    const P = (i: number, j: number, y: number) => c.clone().addScaledVector(ax, (i * sx) / 2).addScaledVector(az, (j * sz) / 2).setY(y);
    const ring: [number, number][] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    let u = 0;
    for (let q = 0; q < 4; q++) {
      const [i0, j0] = ring[q]!;
      const [i1, j1] = ring[(q + 1) % 4]!;
      const L = q % 2 === 0 ? sx : sz;
      this.quad(P(i0, j0, y0), P(i1, j1, y0), P(i1, j1, y1), P(i0, j0, y1), k, [[u, 0], [u + L, 0], [u + L, y1 - y0], [u, y1 - y0]], w, shade);
      u += L;
    }
    if (top) this.quad(P(-1, -1, y1), P(-1, 1, y1), P(1, 1, y1), P(1, -1, y1), k, [[0, 0], [0, sz], [sx, sz], [sx, 0]], w, shade);
  }
  /** A box on any axes (unit X, Y, Z) round its centre c, sizes along them (tilted parts: a chair's back, a lamp's arm). */
  obox(c: Vector3, X: Vector3, Y: Vector3, Z: Vector3, sx: number, sy: number, sz: number, k: number, w = 0, shade = 0.62) {
    const P = (i: number, j: number, l: number) => c.clone().addScaledVector(X, (i * sx) / 2).addScaledVector(Y, (j * sy) / 2).addScaledVector(Z, (l * sz) / 2);
    const F: [number, number, number][][] = [
      [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]],
      [[1, -1, 1], [-1, -1, 1], [-1, 1, 1], [1, 1, 1]],
      [[-1, -1, 1], [-1, -1, -1], [-1, 1, -1], [-1, 1, 1]],
      [[1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1]],
      [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]],
      [[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]],
    ];
    for (const f of F) this.quad(P(...f[0]!), P(...f[1]!), P(...f[2]!), P(...f[3]!), k, [[0, 0], [1, 0], [1, 1], [0, 1]], w, shade);
  }
  /** An upright cylinder (or a frustum: r0 at y0, r1 at y1) of `seg` sides round c, its top capped (or open). */
  cyl(c: Vector3, r0: number, r1: number, y0: number, y1: number, k: number, seg = 10, w = 0, shade = 0.62, cap = true) {
    const at = (i: number, r: number, y: number) => new Vector3(c.x + Math.cos((i / seg) * Math.PI * 2) * r, y, c.z + Math.sin((i / seg) * Math.PI * 2) * r);
    for (let i = 0; i < seg; i++) {
      const u0 = (i / seg) * Math.PI * 2 * r0;
      const u1 = ((i + 1) / seg) * Math.PI * 2 * r0;
      this.quad(at(i, r0, y0), at(i, r1, y1), at(i + 1, r1, y1), at(i + 1, r0, y0), k, [[u0, 0], [u0, y1 - y0], [u1, y1 - y0], [u1, 0]], w, shade, [true, false, true, false]);
      if (cap) this.tri(new Vector3(c.x, y1, c.z), at(i + 1, r1, y1), at(i, r1, y1), k, [0, 0], [1, 0], [0, 1], w, shade, false, true, false);
    }
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('bary', new BufferAttribute(new Float32Array(this.bary), 3));
    g.setAttribute('shade', new BufferAttribute(new Float32Array(this.shade), 1));
    g.setAttribute('aMat', new BufferAttribute(new Float32Array(this.mat), 4));
    g.setAttribute('aNrm', new BufferAttribute(new Float32Array(this.nrm), 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** The campus's surfaces on the structure shader (the Signal look): their patterns, lit windows, and light pools that reveal colour. */
function withCampus(m: ShaderMaterial, warm: Color) {
  const vmain = 'void main() {';
  const out = '// Unbuilt faces take the sky colour';
  // (nanSafe has already guarded the derivative normal and clamped N·V: effects.ts.)
  const dn = SAFE_N;
  if (!m.vertexShader.includes(vmain) || !m.fragmentShader.includes(out) || !m.fragmentShader.includes(dn)) throw new Error('memorial: unexpected structure shader');
  m.vertexShader = m.vertexShader.replace(vmain, `attribute vec4 aMat;\nattribute vec3 aNrm;\nvarying vec4 vMat;\nvarying vec3 vNrm;\n${vmain}\n  vMat = aMat;\n  vNrm = mat3(modelMatrix) * aNrm;`);
  m.fragmentShader = m.fragmentShader
    // The face normal from the geometry (Geo.tri), not from derivatives (see there).
    .replace(dn, 'vec3 N = normalize(vNrm);')
    .replace(
      'void main()',
      `uniform vec3 uWarm;
uniform float uCTime, uNight, uTowerLit;
uniform float uRowLit[${TERRACE.rows}];
uniform vec4 uPool[${POOLS}];
uniform int uPoolN;
// The study's desk lamp (the library station): its bulb and reach (m), and how much it is on.
uniform vec4 uStudyL;
uniform float uStudy;
varying vec4 vMat;
// A book's cover or spine colour (w: which), muted: maroon, navy, ochre, green, cream.
vec3 bookCol(float w) {
  float i = mod(floor(w + 0.5), 5.0);
  return i < 0.5 ? vec3(0.42, 0.09, 0.09) : i < 1.5 ? vec3(0.1, 0.14, 0.3) : i < 2.5 ? vec3(0.52, 0.37, 0.14) : i < 3.5 ? vec3(0.14, 0.25, 0.15) : vec3(0.64, 0.6, 0.5);
}
varying vec3 vNrm;
// A pane's mullions and transoms: 1 inside the glass, 0 on the frame (anti-aliased).
float paneOf(vec2 f, vec2 aw, vec2 lo, vec2 hi) {
  vec2 a = smoothstep(lo - aw, lo + aw, f) * (1.0 - smoothstep(hi - aw, hi + aw, f));
  return a.x * a.y;
}
// A pattern's detail fades to its average as its cells shrink towards a pixel (else, sampled once every few pixels,
// it shimmered with every sub-pixel sway: the glass and windows "flickered far, settled near").
float farOf(vec2 aw) { return smoothstep(0.25, 0.6, max(aw.x, aw.y)); }
// A seated student seen through a window (head and shoulders): 1 inside the shape.
float student(vec2 p) {
  float head = length(p - vec2(0.0, 0.2)) - 0.1;
  vec2 b = abs(p - vec2(0.0, -0.02)) - vec2(0.2, 0.12);
  float body = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0) - 0.06;
  return 1.0 - step(0.0, min(head, body));
}
void main()`,
    )
    .replace(
      out,
      `{
    int kind = int(vMat.x + 0.5);
    vec2 q = vMat.yz;
    float w = vMat.w;
    vec3 alb = vec3(0.42, 0.41, 0.4);
    float night = uNight;
    if (kind == ${K.glass}) {
      // A terrace's glass band: panes 1.52 m wide, warm-lit at night (row w's fraction), a student in some.
      vec2 cell = vec2(q.x / 1.52, q.y / ${TERRACE.glass.toFixed(2)});
      vec2 id = vec2(floor(cell.x), w);
      vec2 f = vec2(fract(cell.x), cell.y);
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      float pane = paneOf(f, aw, vec2(0.04, 0.1), vec2(0.96, 0.9));
      float h = hash13(vec3(id, 3.1));
      float frac = uRowLit[int(w + 0.5)];
      // A few switch on and off now and then.
      float sw = step(hash13(vec3(id, 9.7)), 0.05) * step(0.55, fract(uCTime * (0.015 + 0.03 * hash13(vec3(id, 5.3))) + h));
      float on = abs(step(h, frac) - sw);
      float sx = (f.x - 0.25 - 0.5 * hash13(vec3(id, 2.2))) * 1.52;
      float sil = step(hash13(vec3(id, 1.7)), 0.14) * student(vec2(sx, (f.y - 0.42) * ${TERRACE.glass.toFixed(2)}));
      float seen = 1.0 - smoothstep(0.25, 0.6, aw.x);
      lit = mix(lit, lit * 0.25, pane * seen);
      lit += uWarm * (0.2 + 0.16 * hash13(vec3(id, 7.7))) * on * pane * mix(0.6, 1.0, seen) * (1.0 - 0.8 * sil * seen) * night * solid;
      alb = vec3(0.0);
    } else if (kind == ${K.band}) {
      // The sloping band over each row: dark brown, warm where the lit glass under it spills on its lower edge.
      alb = vec3(0.4, 0.24, 0.16);
      lit *= 0.75;
      lit += alb * uWarm * exp(-q.y * 2.4) * uRowLit[int(w + 0.5)] * 0.3 * night * solid;
    } else if (kind == ${K.brick}) {
      // Brick, coursed; strip windows (three, as on the library's brick sides), some lit.
      alb = vec3(0.46, 0.19, 0.12);
      float cy = q.y / 0.2;
      float cw = max(fwidth(cy), 1e-4);
      float course = (1.0 - smoothstep(0.0, cw * 1.2, abs(fract(cy) - 0.5) * 2.0 - 0.8)) * (1.0 - smoothstep(0.3, 0.7, cw));
      lit *= 1.0 - 0.15 * course;
      float band = -1.0;
      for (int b = 0; b < 3; b++) { float y0 = 2.6 + float(b) * 4.6; if (q.y > y0 && q.y < y0 + 1.1) band = float(b); }
      if (band >= 0.0) {
        vec2 cell = vec2(q.x / 1.4, (q.y - 2.6 - band * 4.6) / 1.1);
        vec2 aw = max(fwidth(cell), vec2(1e-4));
        float fa = farOf(aw);
        float pane = mix(paneOf(fract(cell), aw, vec2(0.05, 0.08), vec2(0.95, 0.92)), 0.76, fa);
        float on = mix(step(hash13(vec3(floor(cell.x), band, w + 4.0)), 0.45), 0.45, fa);
        lit = mix(lit, lit * 0.3, pane);
        lit += uWarm * 0.26 * on * pane * night * solid;
      }
    } else if (kind == ${K.tower}) {
      // The tower: board-formed concrete, vertical panel lines every 0.75 m, lift joints every 2.9 m.
      alb = vec3(0.52, 0.5, 0.47);
      vec2 cell = vec2(q.x / 0.75, q.y / 2.9);
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      vec2 d = abs(fract(cell) - 0.5) * 2.0;
      float lines = max(1.0 - smoothstep(0.92 - aw.x * 2.0, 0.97, d.x), 0.0);
      float joint = 1.0 - smoothstep(0.95 - aw.y * 2.0, 0.985, d.y);
      float fade = 1.0 - smoothstep(0.25, 0.6, max(aw.x, aw.y * 4.0));
      lit *= 1.0 - fade * (0.16 * (1.0 - lines) + 0.12 * (1.0 - joint));
      lit *= 1.12;
      // Graduation: floodlit warm from its base (uTowerLit), brightest low down.
      lit += alb * uWarm * uTowerLit * (0.06 + 0.9 * exp(-q.y * 0.1)) * night * solid;
    } else if (kind == ${K.lobby}) {
      // Glass lit from inside (a lobby): mullions every 1.6 m, a transom at 2.6 m; w its brightness.
      vec2 cell = vec2(q.x / 1.6, q.y / 2.6);
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      float pane = mix(paneOf(fract(cell), aw, vec2(0.03, 0.03), vec2(0.97, 0.97)), 0.88, farOf(aw));
      lit = mix(lit, lit * 0.35, pane);
      lit += uWarm * w * 0.55 * (0.75 + 0.25 * (1.0 - fract(cell.y))) * pane * night * solid;
      alb = vec3(0.0);
    } else if (kind == ${K.baseband}) {
      // The library's concrete band: one window strip, every pane warm-lit (dimmer than the terraces; some brighter).
      // (Mostly unlit, it read as a row of black windows.)
      if (q.y > 1.4 && q.y < 3.0) {
        vec2 cell = vec2(q.x / 3.05, (q.y - 1.4) / 1.6);
        vec2 aw = max(fwidth(cell), vec2(1e-4));
        float fa = farOf(aw);
        float pane = mix(paneOf(fract(cell), aw, vec2(0.04, 0.06), vec2(0.96, 0.94)), 0.81, fa);
        float on = mix(0.45 + 0.55 * step(hash13(vec3(floor(cell.x), w, 11.0)), 0.4), 0.67, fa);
        lit = mix(lit, lit * 0.3, pane);
        lit += uWarm * 0.2 * on * pane * night * solid;
      }
    } else if (kind == ${K.canopy}) {
      // The canopy's underside: lit, a grid of downlights.
      vec2 c = fract(q / 2.2) - 0.5;
      // (Each downlight a spot a few cm across: far off, its cell's average, 0.0785.)
      float spot = mix(exp(-dot(c, c) * 40.0), 0.0785, farOf(max(fwidth(q / 2.2), vec2(1e-4)) * 2.5));
      lit = lit * 0.4 + uWarm * (0.16 + 0.6 * spot) * w * night * solid;
      alb = vec3(0.6, 0.55, 0.5);
    } else if (kind == ${K.concrete}) {
      lit *= 0.75;
    } else if (kind == ${K.trim}) {
      alb = vec3(0.62, 0.6, 0.56);
      lit *= 1.35;
    } else if (kind == ${K.grass}) {
      alb = vec3(0.09, 0.17, 0.07);
      lit *= 0.4;
    } else if (kind == ${K.paving}) {
      alb = vec3(0.24, 0.24, 0.24);
      lit *= 0.3;
      // Steps: a lighter nosing on each tread's edge (w: the flight's step length, 0 elsewhere).
      if (w > 0.0) { float s = fract(q.y / w); lit *= 1.0 + 0.35 * (1.0 - smoothstep(0.0, 0.12, s)); }
    } else if (kind == ${K.metal}) {
      alb = vec3(0.18, 0.18, 0.2);
      lit *= 0.5;
    } else if (kind == ${K.wood}) {
      alb = vec3(0.36, 0.21, 0.11);
      lit *= 0.6;
    } else if (kind == ${K.snow}) {
      alb = vec3(0.7, 0.72, 0.76);
      lit *= 0.5;
    } else if (kind == ${K.shelf}) {
      // The study's bookshelves: boards every 0.42 m, books of varied heights and colours between them (far off, their
      // average).
      float fy = (q.y - 0.08) / 0.42;
      float row = floor(fy);
      vec2 cell = vec2(q.x / 0.045, fract(fy));
      vec2 aw = max(fwidth(vec2(q.x / 0.045, fy)), vec2(1e-4));
      float fa = farOf(aw);
      float h = hash13(vec3(floor(cell.x + 5.0 * row), row, 4.0));
      float bk = step(0.07, cell.y) * step(cell.y, 0.55 + 0.38 * h) * step(0.0, row) * step(row, 4.5);
      alb = mix(vec3(0.3, 0.19, 0.11), bookCol(floor(h * 5.0)), mix(bk, 0.62, fa));
      lit *= 0.5;
    } else if (kind == ${K.book}) {
      alb = bookCol(w);
      lit *= 0.7;
    } else if (kind == ${K.paper}) {
      // Paper: faint lines of type.
      alb = vec3(0.86, 0.83, 0.74) * (1.0 - 0.18 * step(0.55, fract(q.y / 0.012)) * (1.0 - farOf(max(fwidth(q / 0.012), vec2(1e-4)))));
      lit *= 0.6;
    } else if (kind == ${K.carpet}) {
      // The CAIR office's carpet tiles: 0.5 m squares, each laid turned (a little lighter or darker), fine seams.
      vec2 cell = q / 0.5;
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      float fa = farOf(aw);
      float h = hash13(vec3(floor(cell), 2.7));
      vec2 d = abs(fract(cell) - 0.5) * 2.0;
      float seam = (1.0 - smoothstep(0.93 - aw.x * 2.0, 0.98, max(d.x, d.y))) ;
      alb = vec3(0.16, 0.18, 0.22) * mix(0.88 + 0.24 * h, 1.0, fa);
      lit *= 0.42 * mix(0.82 + 0.18 * seam, 0.95, fa);
    } else if (kind == ${K.tiles}) {
      // A drop ceiling: 0.6 m tiles in a fine grid; recessed light panels (0.6 × 1.2 m) every 2.4 m, lit warm-white.
      vec2 cell = q / 0.6;
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      vec2 d = abs(fract(cell) - 0.5) * 2.0;
      float grid = 1.0 - (1.0 - smoothstep(0.9 - aw.x * 2.0, 0.97, max(d.x, d.y))) * (1.0 - farOf(aw));
      alb = vec3(0.6, 0.6, 0.58);
      lit *= 0.55 * (1.0 - 0.35 * grid);
      vec2 pc = mod(q + vec2(0.6, 0.3), vec2(2.4, 2.4));
      float panel = step(0.0, pc.x) * step(pc.x, 0.6) * step(0.0, pc.y) * step(pc.y, 1.2);
      lit += mix(uWarm, vec3(1.0), 0.55) * panel * 0.62 * w * night * solid;
    } else if (kind == ${K.rack}) {
      // A server rack's front: a dark mesh door, 1U rows (4.4 cm), a frame round it.
      vec2 cell = vec2(q.x / 0.6, q.y / 0.0445);
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      float row = mix(step(0.85, fract(cell.y)), 0.15, farOf(aw));
      float frame = 1.0 - step(0.04, fract(cell.x)) * step(fract(cell.x), 0.96);
      alb = vec3(0.08, 0.09, 0.1);
      lit *= 0.5 * (1.0 + 0.6 * row + 1.2 * frame);
    } else if (kind == ${K.door}) {
      // An office door: wood veneer, a narrow glazed slit near its lock side (dark), lit faintly from the room.
      alb = vec3(0.42, 0.28, 0.17);
      lit *= 0.6;
      float slit = step(0.62, q.x) * step(q.x, 0.74) * step(1.05, q.y) * step(q.y, 1.85);
      lit = mix(lit, lit * 0.25, slit);
    } else if (kind == ${K.screen}) {
      // The laptop's screen, lit from within: pale, lines of type (far off, their average).
      vec2 cell = vec2(q.x / 0.28, q.y / 0.012);
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      float ln = mix(step(0.5, fract(cell.y)) * step(fract(cell.x * 0.37 + hash13(vec3(floor(cell.y), 2.0, 1.0))), 0.8), 0.4, farOf(aw));
      // (The study's with its lamp; w 1: always on, the lobby's.)
      lit = vec3(0.5, 0.56, 0.68) * (0.28 + 0.22 * ln) * (0.45 + 0.55 * max(uStudy, step(0.5, w))) * night * solid;
      alb = vec3(0.0);
    }
    // Snow lying on the ground's upward faces, in patches.
    if ((kind == ${K.grass} || kind == ${K.paving} || kind == ${K.concrete}) && N.y > 0.75) {
      float sn = smoothstep(0.52, 0.66, vnoise(wp * 0.35) * 0.7 + vnoise(wp * 1.7) * 0.3) * (kind == ${K.paving} ? 0.3 : 1.0);
      lit = mix(lit, lit * 1.25, sn * 0.5);
      alb = mix(alb, vec3(0.7, 0.72, 0.76), sn);
    }
    // Colour comes with light: warm pools (lamps, the canopy, lobbies) reveal each surface's own colour.
    float pl = 0.0;
    for (int i = 0; i < ${POOLS}; i++) {
      if (i >= uPoolN) break;
      vec4 L = uPool[i];
      vec3 d = wp - L.xyz;
      pl += exp(-dot(d, d) / (L.w * L.w));
    }
    pl = 1.0 - exp(-pl);
    lit += alb * mix(vec3(1.0), uWarm, 0.45) * pl * 0.5 * night * solid;
    // The desk lamp: a warm pool round the desk, falling off fast.
    vec3 sd = wp - uStudyL.xyz;
    lit += alb * uWarm * exp(-dot(sd, sd) / (uStudyL.w * uStudyL.w)) * uStudy * 1.2 * night * solid;
  }
  ${out}`,
    );
  Object.assign(m.uniforms, {
    uWarm: { value: warm },
    uCTime: { value: 0 },
    uNight: { value: 0 },
    uTowerLit: { value: 0 },
    uRowLit: { value: Array.from({ length: TERRACE.rows }, () => ROW_LIT) },
    uPool: { value: Array.from({ length: POOLS }, () => new Vector4()) },
    uPoolN: { value: 0 },
    uStudyL: { value: new Vector4(0, -1e4, 0, 1) },
    uStudy: { value: 0 },
  });
  m.needsUpdate = true;
  return m;
}

/** A canvas texture with plain type (the sign; the library's name). */
function textTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d')!;
  draw(c);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export async function createMemorial(ctx: LandmarkContext, city: SharedCity): Promise<Landmark> {
  return build(ctx, city, await loadCity('campus'));
}

/** (Built in slices, slice.ts: ~200 ms in one go dropped a frame on entering George Street, a stop before it. Each
 * `if (sl.due()) await sl.pause()` only gives the frame back; what is built, and in what order, is unchanged.) */
async function build(ctx: LandmarkContext, city: SharedCity, data: CityData): Promise<Landmark> {
  const sl = slicer();
  const { shared, tokens } = ctx;
  const root = new Group();
  const layer = city.layer;
  const phone = Math.min(innerWidth, innerHeight) < 700;
  const g = (x: number, z: number) => ctx.groundAt(x, z);
  const PY = MEMORIAL.plazaY;
  // The tower frame (route.ts MEMORIAL): metres from the tower node, x east, z south.
  const T0 = { x: ctx.anchor.x + MEMORIAL.tower[0], z: ctx.anchor.z + MEMORIAL.tower[1] };
  const W = (p: readonly number[]): [number, number] => [T0.x + p[0]!, T0.z + p[1]!];
  const wv = (x: number, y: number, z: number) => new Vector3(T0.x + x, y, T0.z + z);
  const warm = new Color(getComputedStyle(document.documentElement).getPropertyValue('--signal-fire').trim() || '#ff7a3d').lerp(new Color(1, 0.8, 0.5), 0.55);
  const inside = (ring: readonly V2[], x: number, z: number) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i]!;
      const [xj, zj] = ring[j]!;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  const segDist = (px: number, pz: number, a: V2, b: V2) => {
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    const t = MathUtils.clamp(((px - a[0]) * ex + (pz - a[1]) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    return Math.hypot(px - a[0] - ex * t, pz - a[1] - ez * t);
  };
  const ringDist = (ring: readonly V2[], x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i < ring.length; i++) d = Math.min(d, segDist(x, z, ring[i]!, ring[(i + 1) % ring.length]!));
    return d;
  };
  const plaza = MEMORIAL.plaza.map((p) => W(p));
  const onPlaza = (x: number, z: number) => inside(plaza, x, z);
  const recOf = (id: number) => data.buildings.find((r) => r[0] === id);
  const ringOf = (r: number[]) => {
    const o: [number, number][] = [];
    for (let i = 3; i + 1 < r.length; i += 2) o.push([r[i]! / 10, r[i + 1]! / 10]);
    return o;
  };
  const ucRec = recOf(MEMORIAL.osm.universityCentre);
  if (!ucRec) throw new Error('memorial: the University Centre (OSM way 649770927) is not in the campus data');
  const ucRing = ringOf(ucRec);
  if (!recOf(MEMORIAL.libraryCity)) throw new Error('memorial: the library (OSM relation 9072451) is not in the campus data');

  const geo = new Geo();

  if (sl.due()) await sl.pause();
  // ── The steps (OSM way 1158839932, as one straight flight from the footway up to the plaza's south edge). ──
  const foot = MEMORIAL.walk[MEMORIAL.at.foot]!;
  const top = MEMORIAL.walk[MEMORIAL.at.top]!;
  const sFoot = wv(foot[0], 0, foot[1]);
  const sTop = wv(top[0], 0, top[1]);
  const footY = g(sFoot.x, sFoot.z);
  const stairDir = sTop.clone().sub(sFoot).setY(0);
  const stairRun = stairDir.length();
  stairDir.normalize();
  const stairSide = new Vector3(-stairDir.z, 0, stairDir.x);
  const STAIR_W = 3.4;
  const RISERS = Math.max(8, Math.round((PY - footY) / 0.155));
  const tread = stairRun / RISERS;
  const stairAt = (along: number) => sFoot.clone().addScaledVector(stairDir, along);
  // (Each step a box its own rise tall, the first one down into the ground: a deeper box put its back and sides on
  // the next step's front and sides, coplanar faces the depth test can't order.)
  const rise = (PY - footY) / RISERS;
  for (let k = 0; k < RISERS; k++) {
    const c = stairAt((k + 0.5) * tread);
    const y1 = footY + (k + 1) * rise;
    geo.box(c, stairSide, stairDir, STAIR_W, tread, k ? y1 - rise : y1 - 0.6, y1, K.paving, tread, 0.66, true);
  }
  // The east flight (reference photo 05: up the grass bank from the east side's road to the plaza under the tower; the
  // walk doesn't take it): treads only, the bank either side.
  const eFoot = wv(42.5, 0, -1.2);
  const eTop = wv(34.4, 0, -1.2);
  const eFootY = g(eFoot.x, eFoot.z);
  {
    const d = eTop.clone().sub(eFoot).setY(0);
    const run = d.length();
    d.normalize();
    const side = new Vector3(-d.z, 0, d.x);
    const n = Math.max(6, Math.round((PY - eFootY) / 0.155));
    for (let k = 0; k < n; k++) {
      const r = (PY - eFootY) / n;
      const y1 = eFootY + (k + 1) * r;
      geo.box(eFoot.clone().addScaledVector(d, ((k + 0.5) * run) / n), side, d, 2.6, run / n, k ? y1 - r : y1 - 0.6, y1, K.paving, run / n, 0.66, true);
    }
  }
  // Its cheek walls and handrails (dark metal), lamps at its head (MEMORIAL.lamps).
  for (const side of [-1, 1]) {
    const a = sFoot.clone().addScaledVector(stairSide, (side * (STAIR_W + 0.3)) / 2);
    const b = sTop.clone().addScaledVector(stairSide, (side * (STAIR_W + 0.3)) / 2);
    const A3 = a.clone().setY(footY - 0.5);
    const B3 = b.clone().setY(PY - 0.5);
    geo.quad(A3, B3, b.clone().setY(PY + 0.25), a.clone().setY(footY + 0.4), K.concrete, [[0, 0], [stairRun, 0], [stairRun, 1], [0, 1]], 0, 0.6);
    const ra = a.clone().addScaledVector(stairSide, -side * 0.25).setY(footY + 0.95);
    const rb = b.clone().addScaledVector(stairSide, -side * 0.25).setY(PY + 0.95);
    // A square tube, 5 cm (a flat ribbon went edge-on to the view and broke into dashes).
    const up = new Vector3(0, 0.05, 0);
    const sd = stairSide.clone().multiplyScalar(0.05);
    const c4 = (p: Vector3) => [p, p.clone().add(sd), p.clone().add(sd).add(up), p.clone().add(up)];
    const A4 = c4(ra);
    const B4 = c4(rb);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      geo.quad(A4[i]!, B4[i]!, B4[j]!, A4[j]!, K.metal, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }

  if (sl.due()) await sl.pause();
  // ── The plaza: its deck (OSM way 1158839929) at PY, retaining walls down to the ground round it. ──
  {
    const p3 = plaza.map(([x, z]) => new Vector3(x, PY, z));
    const p2 = plaza.map(([x, z]): V2 => [x, z]);
    geo.poly(p3, p2, K.paving, 0, 0.66);
    for (let i = 0; i < plaza.length; i++) {
      const a = plaza[i]!;
      const b = plaza[(i + 1) % plaza.length]!;
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      if (inside(ucRing, mx, mz)) continue;
      const lo = Math.min(g(a[0], a[1]), g(b[0], b[1])) - 0.6;
      if (lo > PY - 0.2) continue;
      geo.wall(a, b, lo, PY + 0.05, K.concrete, 0, 0.58);
    }
  }

  if (sl.due()) await sl.pause();
  // ── Grass banks round the plaza (and either side of the steps), sloping from its edge to the ground (reference 05). ──
  {
    const C = 1;
    const xs = plaza.map((p) => p[0]);
    const zs = plaza.map((p) => p[1]);
    const x0 = Math.floor(Math.min(...xs) - 9);
    const z0 = Math.floor(Math.min(...zs) - 9);
    const x1 = Math.max(...xs) + 9;
    const z1 = Math.max(...zs) + 9;
    // (Round the stairs' foot the bank stands back so the flight reads, cheeks on both sides.)
    const stairD = (x: number, z: number) => segDist(x, z, [sFoot.x, sFoot.z], [sTop.x, sTop.z]);
    const eStairD = (x: number, z: number) => segDist(x, z, [eFoot.x, eFoot.z], [eTop.x, eTop.z]);
    const bankY = (x: number, z: number) => {
      if (onPlaza(x, z)) return PY;
      const d = ringDist(plaza, x, z);
      return PY - 0.42 * d;
    };
    for (let x = x0; x < x1; x += C)
      for (let z = z0; z < z1; z += C) {
        if (sl.due()) await sl.pause();
        const cx = x + C / 2;
        const cz = z + C / 2;
        if (onPlaza(cx, cz) || inside(ucRing, cx, cz) || stairD(cx, cz) < STAIR_W / 2 + 0.35 || eStairD(cx, cz) < 1.5) continue;
        const corners: [number, number][] = [
          [x, z],
          [x, z + C],
          [x + C, z + C],
          [x + C, z],
        ];
        const ys = corners.map(([px, pz]) => Math.max(bankY(px, pz), g(px, pz) + 0.03));
        if (corners.every(([px, pz], i) => ys[i]! <= g(px, pz) + 0.04)) continue;
        const v = corners.map(([px, pz], i) => new Vector3(px, ys[i]!, pz));
        geo.quad(v[0]!, v[1]!, v[2]!, v[3]!, K.grass, corners.map(([px, pz]): V2 => [px, pz]), 0, 0.5, [false, false, false, false]);
      }
  }

  if (sl.due()) await sl.pause();
  // ── The library (OSM relation 9072451): base, terraces on the north-west and north-east sides, brick on the others. ──
  const L = MEMORIAL.library;
  const N0 = wv(L.n[0], 0, L.n[1]);
  const aAx = wv(L.e[0], 0, L.e[1]).sub(N0).setY(0);
  const La = aAx.length();
  aAx.normalize();
  const bAx = wv(L.w[0], 0, L.w[1]).sub(N0).setY(0);
  const Lb = bAx.length();
  bAx.normalize();
  /** The library's own frame: u along its north-east side (from the north corner), v along its north-west side, y. */
  const P = (u: number, v: number, y: number) => N0.clone().addScaledVector(aAx, u).addScaledVector(bAx, v).setY(y);
  const libGround = Math.min(...[0, La].flatMap((u) => [0, Lb].map((v) => P(u, v, 0))).map((p) => g(p.x, p.z))) - 1;
  const G0 = LIB_FLOOR;
  const B = G0 + LIB_BASE.ground + LIB_BASE.band;
  const rowH = (k: number) => B + k * TERRACE.rise;
  const rowS = (k: number) => TERRACE.first + k * TERRACE.back;
  const TOP = rowH(TERRACE.rows);
  const SB = rowS(TERRACE.rows);
  {
    // The base: the band (concrete, a window strip) round all four sides at the face line; under it, on the terrace
    // sides, a glazed ground floor set back behind columns; on the brick sides, concrete down to the ground.
    const corners = [P(0, 0, 0), P(La, 0, 0), P(La, Lb, 0), P(0, Lb, 0)];
    const terraceSide = [true, false, false, true]; // N→E (north-east), E→S, S→W, W→N (north-west)
    for (let i = 0; i < 4; i++) {
      const a = corners[i]!;
      const b = corners[(i + 1) % 4]!;
      const A: V2 = [a.x, a.z];
      const Bv: V2 = [b.x, b.z];
      geo.wall(A, Bv, G0 + LIB_BASE.ground, B, K.baseband, i, 0.62, G0 + LIB_BASE.ground);
      if (!terraceSide[i]) {
        geo.wall(A, Bv, libGround, G0 + LIB_BASE.ground, K.concrete, 0, 0.58);
        continue;
      }
      // The colonnade: glass set back, its soffit, columns on the face line.
      const dir = b.clone().sub(a).normalize();
      const inward = corners[(i + 2) % 4]!.clone().sub(a).setY(0);
      const n = inward.clone().addScaledVector(dir, -inward.dot(dir)).normalize();
      const r = LIB_BASE.recess;
      const a2 = a.clone().addScaledVector(n, r).addScaledVector(dir, r);
      const b2 = b.clone().addScaledVector(n, r).addScaledVector(dir, -r);
      if (i === 0) {
        // The north-east side: the study's bay (STUDY) opens on its room; the glazing either side, a sill under it.
        const s0 = P(STUDY.u - STUDY.half, r, 0);
        const s1 = P(STUDY.u + STUDY.half, r, 0);
        geo.wall([a2.x, a2.z], [s0.x, s0.z], libGround, G0 + LIB_BASE.ground, K.lobby, 0.16, 0.5, G0);
        geo.wall([s1.x, s1.z], [b2.x, b2.z], libGround, G0 + LIB_BASE.ground, K.lobby, 0.16, 0.5, G0);
      } else geo.wall([a2.x, a2.z], [b2.x, b2.z], libGround, G0 + LIB_BASE.ground, K.lobby, 0.16, 0.5, G0);
      geo.quad(a.clone().setY(G0 + LIB_BASE.ground), b.clone().setY(G0 + LIB_BASE.ground), b2.clone().setY(G0 + LIB_BASE.ground), a2.clone().setY(G0 + LIB_BASE.ground), K.concrete, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.4);
      const len = a.distanceTo(b);
      const nCol = Math.floor(len / LIB_BASE.bay);
      for (let c = 0; c <= nCol; c++) {
        const p = a.clone().addScaledVector(dir, Math.min(len - 0.35, Math.max(0.35, (c * len) / nCol))).addScaledVector(n, 0.35);
        geo.box(p, dir, n, 0.6, 0.6, libGround, G0 + LIB_BASE.ground, K.concrete, 0, 0.6, false);
      }
      // A plinth step under the colonnade, just proud of the glass (on the glass's own line it shared its plane: the
      // lowest row flickered where it meets the ground), and its top.
      const a3 = a2.clone().addScaledVector(n, -0.12);
      const b3 = b2.clone().addScaledVector(n, -0.12);
      // Where the ground falls below the floor (towards the north corner) the plinth is a lower row of glazing, warm-lit
      // and dimmer than the floor above (as unlit concrete it read as a row of black windows), under a slim floor band.
      geo.wall([a3.x, a3.z], [b3.x, b3.z], libGround, G0 - 0.3, K.lobby, 0.1, 0.5, libGround);
      geo.wall([a3.x, a3.z], [b3.x, b3.z], G0 - 0.3, G0 + 0.02, K.concrete, 0, 0.5);
      geo.quad(a3.clone().setY(G0 + 0.02), a2.clone().setY(G0 + 0.02), b2.clone().setY(G0 + 0.02), b3.clone().setY(G0 + 0.02), K.concrete, [[0, 0], [0, 1], [1, 1], [1, 0]], 0, 0.5, [false, false, false, false]);
    }
    // The base's roof: the strip in front of the first terrace (the rest is under the terraces and the roof).
    // Terraces: per row, glass at the set-back on both stepped sides, and the sloping band up to the next row. The two
    // sides meet on the diagonal u = v (the hip at the north corner); at their far ends they run into the brick sides.
    const sides = [
      // The north-east side: v = set-back, u from the hip to La.
      { at: (s: number, t: number, y: number) => P(t, s, y), len: La },
      // The north-west side: u = set-back, v from the hip to Lb.
      { at: (s: number, t: number, y: number) => P(s, t, y), len: Lb },
    ];
    for (const sd of sides) {
      // The ledge in front of the first row (on the base).
      geo.quad(sd.at(0, 0, B), sd.at(0, sd.len, B), sd.at(rowS(0), sd.len, B), sd.at(rowS(0), rowS(0), B), K.concrete, [[0, 0], [sd.len, 0], [sd.len, 1], [0, 1]], 0, 0.55);
      for (let k = 0; k < TERRACE.rows; k++) {
        const s0 = rowS(k);
        const s1 = rowS(k + 1);
        const y0 = rowH(k);
        const yg = y0 + TERRACE.glass;
        const y1 = rowH(k + 1);
        geo.quad(sd.at(s0, s0, y0), sd.at(s0, sd.len, y0), sd.at(s0, sd.len, yg), sd.at(s0, s0, yg), K.glass, [[0, 0], [sd.len - s0, 0], [sd.len - s0, TERRACE.glass], [0, TERRACE.glass]], k, 0.6);
        geo.quad(sd.at(s0, s0, yg), sd.at(s0, sd.len, yg), sd.at(s1, sd.len, y1), sd.at(s1, s1, y1), K.band, [[0, 0], [sd.len - s0, 0], [sd.len - s1, 1], [0, 1]], k, 0.6);
      }
      // The hip's trim: a light edge up the diagonal (both sides share it).
      for (let k = 0; k < TERRACE.rows; k++) {
        const s0 = rowS(k);
        const s1 = rowS(k + 1);
        const y0 = rowH(k);
        const yg = y0 + TERRACE.glass;
        const y1 = rowH(k + 1);
        const tw = 0.35;
        geo.quad(sd.at(s0, s0, yg), sd.at(s0, s0 + tw, yg + 0.04), sd.at(s1, s1 + tw, y1 + 0.04), sd.at(s1, s1, y1), K.trim, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.7);
      }
    }
    // The roof over the top row, and a light parapet band round it.
    geo.quad(P(SB, SB, TOP), P(La, SB, TOP), P(La, Lb, TOP), P(SB, Lb, TOP), K.concrete, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.45);
    geo.wall([P(SB, SB, 0).x, P(SB, SB, 0).z], [P(La, SB, 0).x, P(La, SB, 0).z], TOP, TOP + 0.6, K.trim, 0, 0.7);
    geo.wall([P(SB, Lb, 0).x, P(SB, Lb, 0).z], [P(SB, SB, 0).x, P(SB, SB, 0).z], TOP, TOP + 0.6, K.trim, 0, 0.7);
    // The brick sides (south-east: u = La; south-west: v = Lb): from the base up to the roof, their outline stepped where
    // the terraces cut them.
    const profile: V2[] = [];
    for (let k = 0; k < TERRACE.rows; k++) profile.push([rowS(k), rowH(k)], [rowS(k), rowH(k) + TERRACE.glass]);
    profile.push([SB, TOP]);
    for (const se of [true, false]) {
      const far = se ? Lb : La;
      // Outline in (t, y): t along the wall from the stepped side's edge.
      const o2: V2[] = [[0, B], [far, B], [far, TOP], ...[...profile].reverse().map(([s, y]): V2 => [s, y])];
      const o3 = o2.map(([t, y]) => (se ? P(La, t, y) : P(t, Lb, y)));
      // (The stepped profile ends at (first set-back, B): drop the duplicate base corner it meets.)
      geo.poly(o3, o2.map(([t, y]): V2 => [t, y - B]), K.brick, se ? 1 : 2, 0.6);
    }
    // The main entrance (OSM node 2179708631) on the south-east side: a lit lobby in the concrete, the name over it.
    const ent = wv(44.1, 0, 98.4);
    const tSE = ent.clone().sub(P(La, 0, 0)).dot(bAx);
    const e0 = P(La + 0.05, tSE - 6, 0);
    const e1 = P(La + 0.05, tSE + 6, 0);
    geo.wall([e0.x, e0.z], [e1.x, e1.z], G0, G0 + 3.2, K.lobby, 0.7, 0.6, G0);
  }

  if (sl.due()) await sl.pause();
  // ── The library station: the study room behind the opened bay, the desk set, you (you.ts). ──
  const study = (() => {
    const r = LIB_BASE.recess;
    const U0 = STUDY.u - STUDY.half;
    const U1 = STUDY.u + STUDY.half;
    const RV = r + STUDY.depth;
    const RT = G0 + LIB_BASE.ground;
    // Its floor: the ground there stands above the library's nominal floor (G0, nearer the north corner's ground), so
    // the room's floor is the highest ground under it (the terrain's grid would show through it otherwise).
    let F = G0;
    for (let u = U0; u <= U1 + 1e-6; u += (U1 - U0) / 6)
      for (let v = r; v <= RV + 1e-6; v += STUDY.depth / 6) {
        const q = P(u, v, 0);
        F = Math.max(F, g(q.x, q.z) + 0.04);
      }
    const c2 = (u: number, v: number): V2 => {
      const p = P(u, v, 0);
      return [p.x, p.z];
    };
    const W = U1 - U0;
    // The room: a wood floor, a lit ceiling (downlights), bookshelves along the back, panelled side walls.
    geo.quad(P(U0, r, F), P(U1, r, F), P(U1, RV, F), P(U0, RV, F), K.wood, [[0, 0], [W, 0], [W, STUDY.depth], [0, STUDY.depth]], 0, 0.5);
    geo.quad(P(U0, r, RT), P(U1, r, RT), P(U1, RV, RT), P(U0, RV, RT), K.canopy, [[0, 0], [W, 0], [W, STUDY.depth], [0, STUDY.depth]], STUDY.ceiling, 0.5);
    geo.wall(c2(U0, RV), c2(U1, RV), F, F + 2.3, K.shelf, 0, 0.55, F);
    geo.wall(c2(U0, RV), c2(U1, RV), F + 2.3, RT, K.concrete, 0, 0.55);
    geo.wall(c2(U0, r), c2(U0, RV), F, RT, K.wood, 0, 0.42);
    geo.wall(c2(U1, r), c2(U1, RV), F, RT, K.wood, 0, 0.42);
    // The window: one wide pane between its frame's posts (mullions across it cut through the desk from the detour's
    // stop), a transom, the sill.
    for (const k of [0, 3]) geo.box(P(U0 + (W * k) / 3, r, 0), aAx, bAx, 0.07, 0.1, F, RT, K.metal, 0, 0.6);
    geo.box(P(STUDY.u, r, 0), aAx, bAx, W, 0.1, F + 2.4, F + 2.46, K.metal, 0, 0.6);
    geo.box(P(STUDY.u, r, 0), aAx, bAx, W, 0.3, libGround, F + 0.04, K.concrete, 0, 0.55);
    // You: on a chair behind the desk, facing the window but turned towards the south-east (STUDY.yaw), so the detour's
    // stop in front of the bay (route.ts MEM_DETOUR) sees you three-quarter on, the screen's light on your face.
    const fz = bAx.clone().negate().multiplyScalar(Math.cos(STUDY.yaw)).addScaledVector(aAx, Math.sin(STUDY.yaw));
    const fx = new Vector3(fz.z, 0, -fz.x);
    const O = P(STUDY.u, r + 1.45, F);
    /** A point in your own frame (x right of the figure's +x, y up from the floor, z forward), in the world. */
    const L = (x: number, y: number, z: number) => O.clone().addScaledVector(fx, x).addScaledVector(fz, z).setY(F + y);
    // The desk: turned with you, its near corner clear of the glass.
    geo.box(L(0, 0, 0.75), fx, fz, 1.4, 0.7, F + DESK_Y - 0.035, F + DESK_Y, K.wood, 0, 0.6);
    for (const [du, dv] of [[-0.66, -0.31], [0.66, -0.31], [-0.66, 0.31], [0.66, 0.31]] as const)
      geo.box(L(du, 0, 0.75 + dv), fx, fz, 0.04, 0.04, F, F + DESK_Y - 0.035, K.metal, 0, 0.6, false);
    // The chair: a column on a star base, the seat, the back.
    geo.box(L(0, 0, -0.02), fx, fz, 0.5, 0.5, F, F + 0.03, K.metal, 0, 0.55);
    geo.box(L(0, 0, -0.02), fx, fz, 0.05, 0.05, F + 0.03, F + SEAT_Y - 0.05, K.metal, 0, 0.55, false);
    geo.box(L(0, 0, -0.02), fx, fz, 0.46, 0.44, F + SEAT_Y - 0.05, F + SEAT_Y, K.metal, 0, 0.55);
    geo.box(L(0, 0, -0.25), fx, fz, 0.44, 0.05, F + SEAT_Y + 0.1, F + SEAT_Y + 0.55, K.metal, 0, 0.55);
    // The laptop: its base under your hands, the screen at its far edge, its lid's back towards the window.
    const D = DESK_Y;
    geo.box(L(0, 0, 0.64), fx, fz, 0.34, 0.24, F + D, F + D + 0.018, K.metal, 0, 0.6);
    {
      const z0 = 0.76;
      const z1 = 0.82;
      const y0 = D + 0.018;
      const y1 = D + 0.24;
      const corner = (x: number, y: number, z: number) => L(x, y, z);
      geo.quad(corner(-0.17, y0, z0), corner(0.17, y0, z0), corner(0.17, y1, z1), corner(-0.17, y1, z1), K.screen, [[0, 0], [0.34, 0], [0.34, 0.22], [0, 0.22]], 0, 0.6);
      geo.quad(corner(-0.17, y0, z0 + 0.008), corner(0.17, y0, z0 + 0.008), corner(0.17, y1, z1 + 0.008), corner(-0.17, y1, z1 + 0.008), K.metal, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.6);
    }
    // The open book on your left (the page turns on its spine: you.ts), a stack of books on your right.
    geo.box(L(-0.4, 0, 0.6), fx, fz, 0.33, 0.24, F + D, F + D + 0.012, K.book, 0, 0.6);
    geo.box(L(-0.475, 0, 0.6), fx, fz, 0.15, 0.21, F + D + 0.012, F + D + 0.03, K.paper, 0, 0.6);
    geo.box(L(-0.325, 0, 0.6), fx, fz, 0.15, 0.21, F + D + 0.012, F + D + 0.03, K.paper, 0, 0.6);
    [[0.034, 1], [0.03, 3], [0.04, 2]].reduce((y, [h, w]) => {
      geo.box(L(0.42, 0, 0.62), fx, fz, 0.21, 0.27, F + y, F + y + h!, K.book, w, 0.6);
      return y + h!;
    }, D);
    // The desk lamp: a base, a post, an arm over the desk, a shade; the bulb under it.
    // (At the desk's back corner on your right, beside you, not in front: from the window it hid your face.)
    geo.box(L(0.62, 0, 0.5), fx, fz, 0.13, 0.13, F + D, F + D + 0.02, K.metal, 0, 0.6);
    geo.box(L(0.62, 0, 0.5), fx, fz, 0.025, 0.025, F + D + 0.02, F + D + 0.44, K.metal, 0, 0.6, false);
    geo.box(L(0.62, 0, 0.6), fx, fz, 0.025, 0.22, F + D + 0.42, F + D + 0.445, K.metal, 0, 0.6);
    geo.box(L(0.62, 0, 0.7), fx, fz, 0.13, 0.13, F + D + 0.34, F + D + 0.43, K.metal, 0, 0.6);
    const bulb = L(0.62, D + 0.33, 0.7);
    return {
      /** The laptop screen's middle. */
      screen: L(0, D + 0.13, 0.79),
      O,
      yaw: Math.atan2(fz.x, fz.z),
      bulb,
      /** The open book's spine in your own frame (for the page). */
      book: new Vector3(-0.4, D + 0.031, 0.6),
      /** The station's box: you, the chair and the desk set. */
      box: [-0.7, 0.7].flatMap((x) => [-0.35, 1.0].flatMap((z) => [0, 1.45].map((y) => L(x, y, z)))),
      room: P(STUDY.u, r + 2, F + 2.2),
      floor: F,
      /** What the course boxes never cover: you (head to seat) and the laptop. */
      keep: [
        ...[-0.32, 0.32].flatMap((x) => [-0.3, 0.35].flatMap((z) => [SEAT_Y - 0.1, 1.42].map((y) => L(x, y, z)))),
        ...[-0.18, 0.18].flatMap((x) => [0.62, 0.84].flatMap((z) => [D, D + 0.25].map((y) => L(x, y, z)))),
      ],
      /** The course boxes' spots, one per entry in turn (route.ts MEM_COURSES): above your shoulder, by the laptop,
       * beside the bookshelf on one side, by the lamp, beside the shelf on the other side, over the desk (the GPA). */
      spots: [
        L(-0.45, 1.75, -0.15),
        L(0.1, D + 0.2, 1.15),
        P(U0 + 0.7, RV - 0.2, F + 1.7),
        L(0.85, D + 0.55, 0.7),
        P(U1 - 0.7, RV - 0.2, F + 1.5),
        P(STUDY.u, r + 2.2, F + 2.05),
      ],
    };
  })();

  if (sl.due()) await sl.pause();
  // ── Memorial Tower (OSM node 2048250898): the slab, the arch through it on the walk's axis, the plinths beside it. ──
  const S = MEMORIAL.slab;
  const ax = new Vector3(MEMORIAL.arch[0], 0, MEMORIAL.arch[1]).normalize();
  const bx = new Vector3(-ax.z, 0, ax.x);
  const TC = wv(0, PY, 0);
  const TP = (b: number, a: number, y: number) => TC.clone().addScaledVector(bx, b).addScaledVector(ax, a).setY(PY + y);
  const R = S.archW / 2;
  const spring = S.archH - R;
  const archPts: V2[] = [];
  archPts.push([-R, 0]);
  const AN = 14;
  for (let i = 0; i <= AN; i++) {
    const t = Math.PI - (i / AN) * Math.PI;
    archPts.push([R * Math.cos(t), spring + R * Math.sin(t)]);
  }
  archPts.push([R, 0]);
  {
    // The two broad faces, each with the arch cut through (the outline runs round the opening).
    for (const side of [-1, 1]) {
      const a = (side * S.d) / 2;
      const outline: V2[] = [[-S.w / 2, 0], ...archPts, [S.w / 2, 0], [S.w / 2, S.h], [-S.w / 2, S.h]];
      const flip = side < 0 ? 1 : -1;
      geo.poly(
        outline.map(([b, y]) => TP(b, a, y)),
        outline.map(([b, y]): V2 => [flip * b + S.w / 2, y]),
        K.tower,
        0,
        0.64,
      );
    }
    // The narrow sides and the top.
    for (const side of [-1, 1]) {
      const b = (side * S.w) / 2;
      geo.quad(TP(b, -S.d / 2, 0), TP(b, S.d / 2, 0), TP(b, S.d / 2, S.h), TP(b, -S.d / 2, S.h), K.tower, [[0, 0], [S.d, 0], [S.d, S.h], [0, S.h]], 0, 0.64);
    }
    geo.quad(TP(-S.w / 2, -S.d / 2, S.h), TP(-S.w / 2, S.d / 2, S.h), TP(S.w / 2, S.d / 2, S.h), TP(S.w / 2, -S.d / 2, S.h), K.tower, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.6);
    // A shallow cap band at the top.
    geo.box(TC.clone().setY(0), bx, ax, S.w + 0.24, S.d + 0.24, PY + S.h - 0.5, PY + S.h + 0.15, K.tower, 0, 0.66);
    // The arch's soffit: its outline swept through the depth.
    for (let i = 0; i + 1 < archPts.length; i++) {
      const [b0, y0] = archPts[i]!;
      const [b1, y1] = archPts[i + 1]!;
      const l = Math.hypot(b1 - b0, y1 - y0);
      geo.quad(TP(b0, -S.d / 2, y0), TP(b1, -S.d / 2, y1), TP(b1, S.d / 2, y1), TP(b0, S.d / 2, y0), K.tower, [[0, i * l], [0, (i + 1) * l], [S.d, (i + 1) * l], [S.d, i * l]], 0, 0.5, [false, true, false, true]);
    }
    // Plinths beside the arch (the walk passes between them at the plaza's level).
    // (Their inner faces 4 cm into the opening: flush, they lay on the arch's jambs, and the tower's foot flickered.)
    for (const side of [-1, 1]) {
      const r0 = R - 0.04;
      const c = TC.clone().addScaledVector(bx, side * (r0 + (S.w / 2 + 0.6 - r0) / 2));
      geo.box(c.setY(0), bx, ax, S.w / 2 + 0.6 - r0, S.d + 1.2, PY - 0.3, PY + 0.45, K.concrete, 0, 0.6);
    }
  }

  if (sl.due()) await sl.pause();
  // ── The University Centre's plaza entrance (OSM node 6097155588): the overhanging canopy, lit, and its lobby. ──
  const fA = W(MEMORIAL.ucFacade[0]);
  const fB = W(MEMORIAL.ucFacade[1]);
  const fDir = new Vector3(fB[0] - fA[0], 0, fB[1] - fA[1]).normalize();
  const fN = new Vector3(fDir.z, 0, -fDir.x);
  // (Outward: towards the plaza.)
  if (fN.dot(new Vector3(T0.x - fA[0], 0, T0.z - fA[1])) < 0) fN.negate();
  const door = wv(MEMORIAL.ucDoor[0], PY, MEMORIAL.ucDoor[1]);
  const CAN = { half: 7.5, out: 5.2, y: 4.4, t: 0.9 } as const;
  {
    const c0 = door.clone().addScaledVector(fDir, -CAN.half);
    const c1 = door.clone().addScaledVector(fDir, CAN.half);
    const o0 = c0.clone().addScaledVector(fN, CAN.out);
    const o1 = c1.clone().addScaledVector(fN, CAN.out);
    const y0 = PY + CAN.y;
    const y1 = y0 + CAN.t;
    const at = (p: Vector3, y: number) => p.clone().setY(y);
    // Underside (lit), top, the fascia (chamfered: its lower edge set in), the ends.
    const inset = 0.45;
    const oi0 = o0.clone().addScaledVector(fN, -inset);
    const oi1 = o1.clone().addScaledVector(fN, -inset);
    geo.quad(at(c0, y0), at(oi0, y0), at(oi1, y0), at(c1, y0), K.canopy, [[0, 0], [0, CAN.out], [CAN.half * 2, CAN.out], [CAN.half * 2, 0]], 0.95, 0.6);
    geo.quad(at(c0, y1), at(c1, y1), at(o1, y1), at(o0, y1), K.concrete, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.6);
    geo.quad(at(oi0, y0), at(o0, y1), at(o1, y1), at(oi1, y0), K.trim, [[0, 0], [0, 1], [CAN.half * 2, 1], [CAN.half * 2, 0]], 0, 0.62);
    for (const [c, o, oi] of [
      [c0, o0, oi0],
      [c1, o1, oi1],
    ] as const)
      geo.quad(at(c, y0), at(oi, y0), at(o, y1), at(c, y1), K.concrete, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.55);
    // Two round columns (octagonal) at its outer corners.
    for (const o of [oi0, oi1]) {
      const p = o.clone().addScaledVector(fN, -0.6).addScaledVector(fDir, o === oi0 ? 0.8 : -0.8);
      geo.box(p.setY(0), fDir, fN, 0.5, 0.5, PY, y0, K.concrete, 0, 0.66, false);
    }
    // The lobby's glass, lit, on the facade under the canopy; open at the door (MEM_CAIR.door: the walk goes in).
    const f0 = memUc(0, 0);
    const dT = door.clone().sub(wv(f0[0], PY, f0[1])).dot(fDir);
    const ucT = (t: number, o: number): V2 => {
      const [x, z] = W(memUc(t, o));
      return [x, z];
    };
    geo.wall(ucT(dT - CAN.half + 0.8, 0.05), ucT(MEM_CAIR.door.t - MEM_CAIR.door.half, 0.05), PY, y0 - 0.05, K.lobby, 0.8, 0.6, PY);
    geo.wall(ucT(MEM_CAIR.door.t + MEM_CAIR.door.half, 0.05), ucT(dT + CAN.half - 0.8, 0.05), PY, y0 - 0.05, K.lobby, 0.8, 0.6, PY);
    // The paving under the canopy, level with the deck: the plaza's outline (OSM) stops ~4.2 m short of the front, and
    // the walk to the door crosses it (the ground below the deck showed through).
    const fc = door.clone().addScaledVector(fN, 2.3);
    let lo: number = PY;
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) lo = Math.min(lo, g(fc.x + fDir.x * a * (CAN.half + 1) + fN.x * b * 2.3, fc.z + fDir.z * a * (CAN.half + 1) + fN.z * b * 2.3));
    geo.box(fc.setY(0), fDir, fN, 2 * CAN.half + 2, 4.6, lo - 0.3, PY, K.paving, 0, 0.55);
  }

  if (sl.due()) await sl.pause();
  // ── The CAIR station: an office in the University Centre (a custom interior: the city's building cut away there,
  // city.ts uCut/uCut2) with a server room behind glass, a roll-up banner, a window at its end; the light well up
  // through the roof (an open shaft: no glass, no frame across it); and the desk where you sit working (you.ts), the way
  // in coming up behind you and into your eyes (route.ts MEM_CAIR; the front's frame, memUc). ──
  const youDesk = createYou(shared, warm);
  const cair = (() => {
    const C = MEM_CAIR;
    const H = C.hall;
    const SV = C.server;
    const U = (t: number, o: number, y: number) => {
      const [x, z] = memUc(t, o);
      return wv(x, y, z);
    };
    const u2 = (t: number, o: number): V2 => {
      const q = U(t, o, 0);
      return [q.x, q.z];
    };
    const UP = new Vector3(0, 1, 0);
    // Its floor: the plaza's level, or the ground under it where that stands higher (the terrain's grid would show).
    let F: number = PY;
    for (let t = H.t0; t <= H.t1 + 1e-6; t += (H.t1 - H.t0) / 8)
      for (let o = SV.back; o <= 1e-6; o += -SV.back / 8) {
        const q = U(t, o, 0);
        F = Math.max(F, g(q.x, q.z) + 0.04);
      }
    const top = F + H.h;
    // The roof: the city's own box (city.ts: the middle of the ground under its footprint, + its height).
    const roof = (() => {
      const rec = data.buildings.find((r) => r[0] === MEMORIAL.osm.universityCentre);
      if (!rec) return MEM_UC_ROOF;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 3; i + 1 < rec.length; i += 2) {
        const h = Math.max(0, g(rec[i]! / 10, rec[i + 1]! / 10));
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      return (lo + hi) / 2 + rec[1]! / 10;
    })();
    const [lt, lo] = memUcOf(MEM_CAIR_AT.lean);
    const wh = C.well.half;
    const L0 = [lt - wh, lt + wh] as const;
    const O0 = [lo - wh, lo + wh] as const;

    // The floor: carpet tiles (the server room: a raised floor's pale tiles).
    geo.quad(U(H.t0, 0, F), U(H.t1, 0, F), U(H.t1, H.back, F), U(H.t0, H.back, F), K.carpet, [[H.t0, 0], [H.t1, 0], [H.t1, H.back], [H.t0, H.back]], 0, 0.5);
    geo.quad(U(SV.t0, H.back, F), U(SV.t1, H.back, F), U(SV.t1, SV.back, F), U(SV.t0, SV.back, F), K.trim, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.45);
    // The drop ceiling (recessed light panels) round the light well's opening; the server room's.
    const ceil = (t0: number, t1: number, o0: number, o1: number, w = 1) =>
      geo.quad(U(t0, o1, top), U(t1, o1, top), U(t1, o0, top), U(t0, o0, top), K.tiles, [[t0, o1], [t1, o1], [t1, o0], [t0, o0]], w, 0.5);
    ceil(H.t0, H.t1, O0[1], 0);
    ceil(H.t0, H.t1, H.back, O0[0]);
    ceil(H.t0, L0[0], O0[0], O0[1]);
    ceil(L0[1], H.t1, O0[0], O0[1]);
    ceil(SV.t0, SV.t1, SV.back, H.back, 0.35);

    // The left wall (plaster) and its pictures: framed prints (a dark frame, a pale mount, colour in the middle).
    geo.wall(u2(H.t0, 0), u2(H.t0, H.back), F, top, K.concrete, 0, 0.5, F);
    const picture = (c: Vector3, along: Vector3, n: Vector3, w: number, h: number, tone: number) => {
      geo.obox(c, along, UP, n, w, h, 0.03, K.wood, 0, 0.55);
      geo.obox(c.clone().addScaledVector(n, 0.017), along, UP, n, w - 0.06, h - 0.06, 0.004, K.paper, 0, 0.55);
      geo.obox(c.clone().addScaledVector(n, 0.02), along, UP, n, w - 0.2, h - 0.2, 0.004, K.book, tone, 0.55);
    };
    const toT = new Vector3().subVectors(U(1, 0, 0), U(0, 0, 0)).normalize();
    const toO = new Vector3().subVectors(U(0, 1, 0), U(0, 0, 0)).normalize();
    picture(U(H.t0 + 0.02, -2.2, F + 1.6), toO, toT, 0.8, 0.6, 1);
    picture(U(H.t0 + 0.02, -5.0, F + 1.6), toO, toT, 0.6, 0.8, 3);
    // The back wall: plaster; the server room's glass wall (floor to ceiling, mullions every 1.15 m); two office doors
    // (veneer, a frame, a handle, a name plate) and pictures between them.
    geo.wall(u2(H.t0, H.back), u2(SV.t0, H.back), F, top, K.concrete, 0, 0.5, F);
    geo.wall(u2(SV.t1, H.back), u2(H.t1, H.back), F, top, K.concrete, 0, 0.5, F);
    for (let t = SV.t0; t <= SV.t1 + 1e-6; t += (SV.t1 - SV.t0) / 4) geo.box(U(t, H.back, 0), toT, toO, 0.05, 0.08, F, top, K.metal, 0, 0.6);
    geo.box(U((SV.t0 + SV.t1) / 2, H.back, 0), toT, toO, SV.t1 - SV.t0, 0.08, F, F + 0.08, K.metal, 0, 0.6);
    geo.box(U((SV.t0 + SV.t1) / 2, H.back, 0), toT, toO, SV.t1 - SV.t0, 0.08, top - 0.06, top, K.metal, 0, 0.6);
    for (const t of [2.2, 4.9]) {
      geo.obox(U(t, H.back + 0.03, F + 1.05), toT, UP, toO, 0.95, 2.1, 0.04, K.door, 0, 0.6);
      geo.obox(U(t, H.back + 0.03, F + 2.13), toT, UP, toO, 1.07, 0.06, 0.06, K.metal, 0, 0.6);
      for (const s of [-1, 1]) geo.obox(U(t + s * 0.505, H.back + 0.03, F + 1.05), toT, UP, toO, 0.06, 2.1, 0.06, K.metal, 0, 0.6);
      geo.obox(U(t + 0.36, H.back + 0.08, F + 1.02), toT, UP, toO, 0.12, 0.025, 0.05, K.metal, 0, 0.7);
      geo.obox(U(t + 0.75, H.back + 0.015, F + 1.5), toT, UP, toO, 0.16, 0.1, 0.01, K.paper, 0, 0.55);
    }
    picture(U(3.55, H.back + 0.02, F + 1.6), toT, toO, 0.7, 0.5, 2);
    picture(U(6.4, H.back + 0.02, F + 1.6), toT, toO, 0.5, 0.6, 4);
    // The server room: plaster walls, a row of racks facing the glass (fronts: K.rack), their status lights (`leds`).
    geo.wall(u2(SV.t0, H.back), u2(SV.t0, SV.back), F, top, K.concrete, 0, 0.45, F);
    geo.wall(u2(SV.t1, H.back), u2(SV.t1, SV.back), F, top, K.concrete, 0, 0.45, F);
    geo.wall(u2(SV.t0, SV.back), u2(SV.t1, SV.back), F, top, K.concrete, 0, 0.45, F);
    const leds: Vector3[] = [];
    const rackO = H.back - 0.55 - 0.5;
    for (let i = 0; i < 6; i++) {
      const t = SV.t0 + 0.65 + i * 0.62;
      geo.box(U(t, rackO, 0), toT, toO, 0.6, 1.0, F, F + 2.0, K.metal, 0, 0.5);
      geo.obox(U(t, rackO + 0.505, F + 1.0), toT, UP, toO, 0.58, 1.96, 0.01, K.rack, 0, 0.55);
      for (let k = 0; k < 9; k++) leds.push(U(t - 0.2 + 0.4 * h01(i * 9 + k, 41), rackO + 0.52, F + 0.2 + 1.7 * h01(i * 9 + k, 42)));
    }
    // The right wall (the building's east corner): plaster round a window looking out (a frame, two mullions, a sill).
    const Wn = { o0: -5.6, o1: -1.3, y0: F + 0.85, y1: F + 2.45 };
    geo.wall(u2(H.t1, 0), u2(H.t1, Wn.o1), F, top, K.concrete, 0, 0.5, F);
    geo.wall(u2(H.t1, Wn.o0), u2(H.t1, H.back), F, top, K.concrete, 0, 0.5, F);
    geo.wall(u2(H.t1, Wn.o1), u2(H.t1, Wn.o0), F, Wn.y0, K.concrete, 0, 0.5, F);
    geo.wall(u2(H.t1, Wn.o1), u2(H.t1, Wn.o0), Wn.y1, top, K.concrete, 0, 0.5, F);
    geo.box(U(H.t1 - 0.05, (Wn.o0 + Wn.o1) / 2, 0), toT, toO, 0.22, Wn.o1 - Wn.o0 + 0.1, Wn.y0 - 0.04, Wn.y0, K.trim, 0, 0.6);
    for (const o of [Wn.o0, Wn.o1, (2 * Wn.o0 + Wn.o1) / 3, (Wn.o0 + 2 * Wn.o1) / 3]) geo.box(U(H.t1, o, 0), toT, toO, 0.1, 0.06, Wn.y0, Wn.y1, K.metal, 0, 0.6);
    for (const y of [Wn.y0, Wn.y1]) geo.box(U(H.t1, (Wn.o0 + Wn.o1) / 2, 0), toT, toO, 0.1, Wn.o1 - Wn.o0, y - 0.03, y + 0.03, K.metal, 0, 0.6);
    // A tall plant in the far corner; a low cabinet under the window.
    const corner = U(H.t1 - 0.45, H.back + 0.45, 0);
    geo.cyl(corner, 0.2, 0.17, F, F + 0.45, K.concrete, 10, 0, 0.55);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const out = new Vector3(Math.cos(a), 0, Math.sin(a));
      const d = out.clone().multiplyScalar(0.35).setY(1).normalize();
      const side = new Vector3().crossVectors(d, out).normalize();
      geo.obox(corner.clone().setY(F + 0.45 + 0.35 + 0.15 * h01(i, 51)).addScaledVector(out, 0.12), side, d, new Vector3().crossVectors(side, d), 0.09, 0.8 + 0.3 * h01(i, 52), 0.01, K.grass, 0, 0.5);
    }
    geo.box(U(H.t1 - 0.3, -3.45, 0), toO, toT, 1.6, 0.45, F, F + 0.7, K.wood, 0, 0.55);
    // The roll-up banner stand in the corner beyond the desk, turned to the way in (its print: `banner`, a canvas below): a foot, a pole behind, its top bar.
    const bC = U(12.25, -7.05, 0);
    const toward = new Vector3().subVectors(U(8.6, -3.6, 0), bC).setY(0).normalize();
    const bX = new Vector3(toward.z, 0, -toward.x);
    geo.box(bC.clone().setY(0), bX, toward, 0.9, 0.24, F, F + 0.07, K.metal, 0, 0.6);
    geo.box(bC.clone().addScaledVector(toward, -0.06).setY(0), bX, toward, 0.025, 0.025, F + 0.07, F + 2.06, K.metal, 0, 0.6);
    geo.obox(bC.clone().setY(F + 2.06), bX, UP, toward, 0.86, 0.03, 0.03, K.metal, 0, 0.6);
    const banner = { c: bC.clone().addScaledVector(toward, 0.015).setY(F + 1.08), x: bX.clone(), n: toward.clone(), w: 0.85, h: 1.96 };

    // The front: under the canopy the lobby's glass (the UC block) with the door's opening.
    const yC = PY + CAN.y - 0.05;
    const d0 = C.door.t - C.door.half;
    const d1 = C.door.t + C.door.half;
    for (const t of [d0, d1]) geo.box(U(t, 0.05, 0), fDir, fN, 0.1, 0.16, PY, yC, K.metal, 0, 0.6);
    geo.box(U(C.door.t, 0.05, 0), fDir, fN, d1 - d0, 0.16, PY + 2.75, PY + 2.85, K.metal, 0, 0.6);
    geo.wall(u2(d0, 0.05), u2(d1, 0.05), PY + 2.85, yC, K.lobby, 0.8, 0.6, PY);
    if (F > PY + 0.01) geo.box(U(C.door.t, -0.4, 0), fDir, fN, d1 - d0, 0.9, PY - 0.2, F, K.trim, 0, 0.5);
    // The light well: four walls from the ceiling up through the roof, and a curb round its rim over the roof (outside
    // the opening: nothing crosses it).
    const yR = roof + C.well.curb;
    const wellW = (a: [number, number], b: [number, number]) => geo.wall(u2(...a), u2(...b), top, yR, K.concrete, 0, 0.5, top);
    wellW([L0[0], O0[0]], [L0[1], O0[0]]);
    wellW([L0[1], O0[0]], [L0[1], O0[1]]);
    wellW([L0[1], O0[1]], [L0[0], O0[1]]);
    wellW([L0[0], O0[1]], [L0[0], O0[0]]);
    const cb = 0.35;
    geo.box(U(lt, O0[0] - cb / 2, 0), fDir, fN, 2 * (wh + cb), cb, roof - 0.3, yR, K.metal, 0, 0.55);
    geo.box(U(lt, O0[1] + cb / 2, 0), fDir, fN, 2 * (wh + cb), cb, roof - 0.3, yR, K.metal, 0, 0.55);
    geo.box(U(L0[0] - cb / 2, lo, 0), fDir, fN, cb, 2 * wh, roof - 0.3, yR, K.metal, 0, 0.55);
    geo.box(U(L0[1] + cb / 2, lo, 0), fDir, fN, cb, 2 * wh, roof - 0.3, yR, K.metal, 0, 0.55);

    // You at the desk (you.ts, seated, typing), placed so your eyes are where the way in ends (MEM_CAIR.seat): your
    // head's middle 7 cm behind them. Everything on the desk is in your frame (R your seat's foot, fz facing, fx right).
    const fz = new Vector3(MEM_CAIR_AT.face[0], 0, MEM_CAIR_AT.face[1]).normalize();
    const fx = new Vector3(-fz.z, 0, fz.x);
    const yaw = Math.atan2(fz.x, fz.z);
    youDesk.root.rotation.y = yaw;
    youDesk.root.position.set(0, 0, 0);
    youDesk.update(0, { lamp: new Vector3(), lampOn: 0, book: null, motion: false });
    const headOff = youDesk.head(new Vector3());
    const eye = wv(MEM_CAIR_AT.seat[0], 0, MEM_CAIR_AT.seat[1]).setY(F + headOff.y + 0.03);
    const R = eye.clone().sub(headOff.clone().setY(0)).addScaledVector(fz, -0.07).setY(F);
    youDesk.root.position.copy(R);
    const P3 = (x: number, y: number, z: number) => R.clone().addScaledVector(fx, x).addScaledVector(fz, z).setY(F + y);
    const ob = (x: number, y: number, z: number, sx: number, sy: number, sz: number, k: number, w = 0, X = fx, Y = UP, Z = fz) => geo.obox(P3(x, y, z), X, Y, Z, sx, sy, sz, k, w, 0.6);
    const D = DESK_Y;
    // The desk: a wood top on a dark frame.
    geo.box(P3(0, 0, 0.78), fx, fz, 1.6, 0.74, F + D - 0.035, F + D, K.wood, 0, 0.6);
    for (const [du, dv] of [[-0.76, -0.33], [0.76, -0.33], [-0.76, 0.33], [0.76, 0.33]] as const) geo.box(P3(du, 0, 0.78 + dv), fx, fz, 0.04, 0.04, F, F + D - 0.035, K.metal, 0, 0.6, false);
    geo.box(P3(0, 0, 1.12), fx, fz, 1.5, 0.02, F + 0.35, F + D - 0.04, K.metal, 0, 0.55);
    // The office chair: five legs on casters, a gas column, the seat, a tilted back, arm rests.
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const dir = fx.clone().multiplyScalar(Math.cos(a)).addScaledVector(fz, Math.sin(a));
      const side = new Vector3(-dir.z, 0, dir.x);
      geo.obox(R.clone().addScaledVector(dir, 0.16).setY(F + 0.07), dir, UP, side, 0.32, 0.03, 0.04, K.metal, 0, 0.55);
      geo.cyl(R.clone().addScaledVector(dir, 0.31), 0.025, 0.025, F, F + 0.05, K.metal, 6, 0, 0.5);
    }
    geo.cyl(R.clone(), 0.025, 0.025, F + 0.08, F + SEAT_Y - 0.08, K.metal, 8, 0, 0.6);
    ob(0, SEAT_Y - 0.045, 0.02, 0.5, 0.07, 0.48, K.metal);
    {
      const back = UP.clone().multiplyScalar(Math.cos(0.18)).addScaledVector(fz, -Math.sin(0.18));
      const bn = new Vector3().crossVectors(fx, back);
      geo.obox(P3(0, SEAT_Y + 0.38, -0.3), fx, back, bn, 0.46, 0.55, 0.06, K.metal, 0, 0.55);
      geo.obox(P3(0, SEAT_Y + 0.08, -0.24), fx, UP, fz, 0.06, 0.2, 0.04, K.metal, 0, 0.55);
    }
    for (const s of [-1, 1]) {
      ob(s * 0.27, SEAT_Y + 0.2, 0.0, 0.05, 0.03, 0.28, K.metal);
      ob(s * 0.27, SEAT_Y + 0.08, -0.08, 0.03, 0.22, 0.03, K.metal);
    }
    // The laptop (as at the library: its base, the lid tilted back, the screen plane), the keys (`keys`, a lit grid).
    const hingeZ = 0.76;
    geo.box(P3(0, 0, hingeZ - 0.12), fx, fz, 0.35, 0.24, F + D, F + D + 0.016, K.metal, 0, 0.6);
    // The lid opened so the screen faces your eyes square on: its normal through its centre passes through them (the
    // first-person view then looks straight along it: a rectangle, level, no keystone).
    const lidH = 0.222;
    const ez = eye.clone().sub(R).dot(fz);
    const ey = eye.y - F;
    let tilt = 0.6;
    for (let k = 0; k < 30; k++) tilt = Math.atan2(ey - (D + 0.016 + (lidH / 2) * Math.cos(tilt)), hingeZ + (lidH / 2) * Math.sin(tilt) - ez);
    const lid = (z: number, y: number) => [z + y * Math.sin(tilt), D + 0.016 + y * Math.cos(tilt)] as const;
    {
      const [z0, y0] = lid(hingeZ + 0.006, 0);
      const [z1, y1] = lid(hingeZ + 0.006, lidH);
      geo.quad(P3(-0.175, y0, z0), P3(0.175, y0, z0), P3(0.175, y1, z1), P3(-0.175, y1, z1), K.metal, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.6);
    }
    const keys = { c: P3(0, D + 0.02, hingeZ - 0.075), w: 0.3, d: 0.11 };
    // The second monitor on its stand, left, turned to you; a desk lamp (right, its arm up and over, the shade warm); a
    // notebook and a pen; a plant in a pot; the mug (round, a handle; its steam: `mug`).
    {
      const mc = P3(-0.52, D + 0.36, 0.98);
      const toEye = eye.clone().sub(mc).setY(0).normalize();
      const mx = new Vector3(toEye.z, 0, -toEye.x).negate();
      geo.obox(mc, mx, UP, toEye, 0.56, 0.34, 0.025, K.metal, 0, 0.6);
      geo.obox(mc.clone().addScaledVector(toEye, 0.014), mx, UP, toEye, 0.52, 0.3, 0.004, K.screen, 1, 0.6);
      geo.obox(P3(-0.52, D + 0.12, 0.99), mx, UP, toEye, 0.05, 0.24, 0.03, K.metal, 0, 0.6);
      geo.obox(P3(-0.52, D + 0.008, 0.99), mx, UP, toEye, 0.24, 0.016, 0.18, K.metal, 0, 0.6);
    }
    const lampBase = P3(0.62, D, 1.02);
    geo.cyl(lampBase, 0.07, 0.065, F + D, F + D + 0.02, K.metal, 10, 0, 0.6);
    const elbow = P3(0.66, D + 0.42, 1.06);
    const head = P3(0.5, D + 0.44, 0.86);
    for (const [a, b] of [[lampBase.clone().setY(F + D + 0.02), elbow], [elbow, head]] as const) {
      const d = new Vector3().subVectors(b, a);
      const l = d.length();
      d.normalize();
      const sx = new Vector3().crossVectors(d, UP).normalize();
      geo.obox(a.clone().lerp(b, 0.5), sx, d, new Vector3().crossVectors(sx, d), 0.018, l, 0.018, K.metal, 0, 0.6);
    }
    geo.cyl(head.clone(), 0.04, 0.085, head.y - 0.11, head.y - 0.01, K.metal, 10, 0, 0.6, false);
    const bulb = head.clone().setY(head.y - 0.08);
    geo.box(P3(-0.3, 0, 0.62), fx, fz, 0.21, 0.28, F + D, F + D + 0.012, K.paper, 0, 0.6);
    ob(-0.24, D + 0.017, 0.62, 0.012, 0.01, 0.15, K.book, 1);
    {
      const pot = P3(-0.76, D, 0.6);
      geo.cyl(pot, 0.06, 0.07, F + D, F + D + 0.11, K.concrete, 10, 0, 0.6);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.4;
        const out = new Vector3(Math.cos(a), 0, Math.sin(a));
        const d = out.clone().multiplyScalar(0.55).setY(1).normalize();
        const side = new Vector3().crossVectors(d, out).normalize();
        geo.obox(pot.clone().setY(F + D + 0.11 + 0.08).addScaledVector(out, 0.04), side, d, new Vector3().crossVectors(side, d), 0.045, 0.17 + 0.06 * h01(i, 61), 0.006, K.grass, 0, 0.5);
      }
    }
    const mug = P3(0.36, D, 0.6);
    geo.cyl(mug, 0.04, 0.042, F + D, F + D + 0.095, K.book, 14, 0, 0.6, false);
    geo.cyl(mug, 0.037, 0.037, F + D + 0.01, F + D + 0.08, K.metal, 14, 0, 0.3);
    {
      const hx = fx.clone();
      const seg = 6;
      for (let i = 0; i < seg; i++) {
        const a0 = -Math.PI / 2 + (i / seg) * Math.PI;
        const a1 = -Math.PI / 2 + ((i + 1) / seg) * Math.PI;
        const p = (a: number) => mug.clone().addScaledVector(hx, 0.042 + 0.028 * Math.cos(a)).setY(F + D + 0.05 + 0.028 * Math.sin(a));
        const a = p(a0);
        const b = p(a1);
        const d = new Vector3().subVectors(b, a);
        const l = d.length();
        d.normalize();
        geo.obox(a.clone().lerp(b, 0.5), new Vector3().crossVectors(d, fz).normalize(), d, fz, 0.012, l + 0.004, 0.012, K.book, 0, 0.6);
      }
    }
    // The screen: a plane in the lid (memorial.ts draws a canvas on it).
    const [sz, sy] = lid(hingeZ, lidH / 2);
    const screenC = P3(0, sy, sz);
    const sUp = new Vector3(0, Math.cos(tilt), 0).addScaledVector(fz, Math.sin(tilt));
    const SW = 0.33;
    const SH = 0.206;
    const sCorner = (x: number, y: number) => screenC.clone().addScaledVector(fx, (x * SW) / 2).addScaledVector(sUp, (y * SH) / 2);
    return {
      F,
      top,
      roof,
      fx,
      fz,
      R,
      eye,
      /** Your head's middle (the dissolve's distance is measured to it). */
      headC: eye.clone().addScaledVector(fz, -0.07).setY(eye.y - 0.03),
      screenC,
      sUp,
      /** The screen's normal (towards your eyes, through them). */
      sN: fz.clone().multiplyScalar(-Math.cos(tilt)).setY(Math.sin(tilt)),
      SW,
      SH,
      box: [sCorner(-1, -1), sCorner(1, -1), sCorner(1, 1), sCorner(-1, 1)],
      keys,
      mug: mug.clone().setY(F + D + 0.095),
      bulb,
      banner,
      leds,
      /** The server room's glass (a sheen: memorial.ts). */
      glass: { c: U((SV.t0 + SV.t1) / 2, H.back, F + H.h / 2), x: toT.clone(), w: SV.t1 - SV.t0, h: H.h },
      /** The office's lights (pools: the ceiling's panels), the desk lamp's. */
      room: [U(3, -2.5, F + 2), U(8.5, -2.2, F + 2), U(8.5, -6.5, F + 2), U(3.2, -6.8, F + 2), U(12, -4, F + 2)],
      desk: bulb.clone().setY(F + D + 0.25),
      /** The near-plane check: what stands closest (the desk's front edge, the keys, the screen). */
      near: [P3(0, D, 0.41), keys.c, screenC],
      /** The city cuts (city.ts): the office, the server room and a little past their walls (out past the window's
       * wall at the building's corner), and the light well up through the roof. */
      cutA: { c: U((0.45 + 13.6) / 2, (SV.back - 0.2 + 0.35) / 2, (F - 3 + top + 0.3) / 2), h: new Vector3((13.6 - 0.45) / 2, (0.35 - SV.back + 0.2) / 2, (top + 0.3 - (F - 3)) / 2) },
      cutB: { c: U(lt, lo, (top - 0.3 + roof + 2) / 2), h: new Vector3(wh + 0.1, wh + 0.1, (roof + 2 - (top - 0.3)) / 2) },
    };
  })();

  // (The route's keys aim at the screen where route.ts MEM_CAIR_SCREEN puts it: the two must agree.)
  if (Math.abs(cair.screenC.clone().sub(cair.eye).setY(0).length() - MEM_CAIR_SCREEN.dist) > 0.02 || Math.abs(cair.eye.y - cair.screenC.y - MEM_CAIR_SCREEN.drop) > 0.02)
    console.warn('memorial: the CAIR screen is not where route.ts MEM_CAIR_SCREEN says');

  if (sl.due()) await sl.pause();
  // ── Plaza furniture: picnic tables (OSM benches), planters, bike stands, lamp posts. ──
  const tables = MEMORIAL.benches.map((p) => wv(p[0], PY, p[1]));
  tables.forEach((c, i) => {
    const yaw = h01(i, 3) * Math.PI;
    const ux = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const uz = new Vector3(-ux.z, 0, ux.x);
    geo.box(c.clone(), ux, uz, 1.8, 0.75, PY + 0.7, PY + 0.76, K.wood, 0, 0.6);
    for (const s of [-1, 1]) geo.box(c.clone().addScaledVector(uz, s * 0.72), ux, uz, 1.8, 0.3, PY + 0.4, PY + 0.45, K.wood, 0, 0.6);
    geo.box(c.clone(), ux, uz, 0.12, 1.6, PY, PY + 0.7, K.metal, 0, 0.5, false);
  });
  // Planters (reference 08): square concrete boxes along the walk's line across the plaza, shrubs dark in them.
  const planters = [
    [6.5, -4.6],
    [-4.8, -2.2],
    [12.5, -9.5],
    [3, -12],
    [18.5, -12.5],
    [24.5, -17],
  ].map(([x, z]) => wv(x!, PY, z!));
  for (const c of planters) {
    geo.box(c.clone(), ax, bx, 1.3, 1.3, PY, PY + 0.75, K.concrete, 0, 0.62);
    geo.box(c.clone(), ax, bx, 1.0, 1.0, PY + 0.75, PY + 1.25, K.grass, 0, 0.45);
  }
  const bikes = MEMORIAL.bikes.map((p) => wv(p[0], PY, p[1]));
  for (const c of bikes)
    for (let k = 0; k < 4; k++) {
      const p = c.clone().addScaledVector(bx, (k - 1.5) * 0.8);
      geo.box(p, bx, ax, 0.06, 0.7, PY, PY + 0.8, K.metal, 0, 0.5);
    }
  // Lamp posts: double-headed (reference 08) on the plaza and along the walk; single on the road.
  const lampPts = MEMORIAL.lamps.map((p) => {
    const [x, z] = W(p);
    return new Vector3(x, onPlaza(x, z) ? PY : g(x, z), z);
  });
  const heads: Vector3[] = [];
  lampPts.forEach((c, i) => {
    const hgt = onPlaza(c.x, c.z) ? 6.2 : 5.4;
    // (The post's top inside the crossbar, not on its top face.)
    geo.box(c.clone(), ax, bx, 0.16, 0.16, c.y - 0.3, c.y + hgt - 0.04, K.metal, 0, 0.5);
    const yaw = h01(i, 5) * Math.PI;
    const ux = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const uz = new Vector3(-ux.z, 0, ux.x);
    geo.box(c.clone(), ux, uz, 1.3, 0.1, c.y + hgt - 0.08, c.y + hgt, K.metal, 0, 0.5);
    for (const s of [-1, 1]) {
      const h = c.clone().addScaledVector(ux, s * 0.62).setY(c.y + hgt - 0.22);
      geo.box(h.clone().setY(0), ux, uz, 0.32, 0.32, c.y + hgt - 0.3, c.y + hgt - 0.08, K.metal, 0, 0.5);
      heads.push(h);
    }
  });

  /** The library station's detour (route.ts MEM_DETOUR_LINE), world metres, and how near a point is to it. */
  const detourLine = MEM_DETOUR_LINE.map((p) => wv(p[0], 0, p[1]));
  const detourDist = (x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i + 1 < detourLine.length; i++) d = Math.min(d, segDist(x, z, [detourLine[i]!.x, detourLine[i]!.z], [detourLine[i + 1]!.x, detourLine[i + 1]!.z]));
    return d;
  };
  /**
   * The junction (the detour off the walkway to the study's window and back onto it): one paved surface, the detour's
   * width, the walkway's pieces beside it and the forecourt the two enclose in front of the window, as a field (< 0
   * paved: a signed distance, m). `core` is the detour and the forecourt; the paths' pieces near it join it (`rects`).
   */
  const PAVE_HALF = 1.1;
  const loop: V2[] = [...detourLine.map((p): V2 => [p.x, p.z])];
  for (let sw = MEM_DETOUR_WALK.sB; sw > MEM_DETOUR_WALK.sA; sw -= 0.5) {
    const [x, z] = memWalkAt(sw);
    const w = wv(x, 0, z);
    loop.push([w.x, w.z]);
  }
  const loopSigned = (x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i < loop.length; i++) d = Math.min(d, segDist(x, z, loop[i]!, loop[(i + 1) % loop.length]!));
    return inside(loop, x, z) ? -d : d;
  };
  const coreField = (x: number, z: number) => Math.min(detourDist(x, z) - PAVE_HALF, loopSigned(x, z));
  /** The paths' pieces taken into the junction's surface: [a, b] centre line, each PAVE_HALF either side. */
  const rects: [Vector3, Vector3][] = [];
  const rectField = (x: number, z: number) => {
    let d = Infinity;
    for (const [a, b] of rects) {
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const tx = (b.x - a.x) / L;
      const tz = (b.z - a.z) / L;
      const t = (x - a.x) * tx + (z - a.z) * tz;
      const sn = Math.abs(-(x - a.x) * tz + (z - a.z) * tx);
      d = Math.min(d, Math.max(sn - PAVE_HALF, -t, t - L));
    }
    return d;
  };
  const junction = (x: number, z: number) => Math.min(coreField(x, z), rectField(x, z));

  if (sl.due()) await sl.pause();
  // ── Paths: the walk and the campus footways near it, a pale strip on the ground (not on the deck or the steps). ──
  const pathLines: Vector3[][] = [];
  {
    const near = (x: number, z: number) => Math.hypot(x - T0.x - 30, z - T0.z - 20) < 150;
    const walkLine = MEMORIAL.walk.slice(1, MEMORIAL.at.foot + 1).map((p) => wv(p[0], 0, p[1]));
    pathLines.push(walkLine);
    // (The library station's detour is paved with the junction, below.)
    for (const r of data.paths ?? []) {
      if (r[1] === 3) continue;
      const pts: Vector3[] = [];
      for (let i = 2; i + 1 < r.length; i += 2) pts.push(new Vector3(r[i]! / 10, 0, r[i + 1]! / 10));
      if (pts.some((p) => near(p.x, p.z))) pathLines.push(pts);
    }
    const libRing = [P(0, 0, 0), P(La, 0, 0), P(La, Lb, 0), P(0, Lb, 0)].map((p): V2 => [p.x, p.z]);
    // The pieces laid so far (their centre lines): a piece whose ends both lie on one of them is already paved. (The
    // walk follows OSM's footways: laid twice, two strips a few cm apart, each on its own terrain samples, fought.)
    const laid: [V2, V2][] = [];
    const covered = (p: Vector3, q: Vector3) => laid.some(([a, b]) => segDist(p.x, p.z, a, b) < 0.9 && segDist(q.x, q.z, a, b) < 0.9);
    for (const line of pathLines) {
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i]!;
        const b = line[i + 1]!;
        const len = a.distanceTo(b);
        const n = Math.max(1, Math.ceil(len / 1.5));
        const d = b.clone().sub(a).normalize();
        const sd = new Vector3(-d.z, 0, d.x).multiplyScalar(1.1);
        for (let k = 0; k < n; k++) {
          if (sl.due()) await sl.pause();
          const p0 = a.clone().lerp(b, k / n);
          const p1 = a.clone().lerp(b, (k + 1) / n);
          const mid = p0.clone().lerp(p1, 0.5);
          if (onPlaza(mid.x, mid.z) || inside(ucRing, mid.x, mid.z) || inside(libRing, mid.x, mid.z) || segDist(mid.x, mid.z, [sFoot.x, sFoot.z], [sTop.x, sTop.z]) < STAIR_W / 2) continue;
          if (covered(p0, p1)) continue;
          laid.push([[p0.x, p0.z], [p1.x, p1.z]]);
          // Near the junction a piece is part of its one surface (laid below), not a strip of its own over it.
          if (coreField(mid.x, mid.z) < 1.5) {
            rects.push([p0.clone(), p1.clone()]);
            continue;
          }
          const q = [p0.clone().sub(sd), p1.clone().sub(sd), p1.clone().add(sd), p0.clone().add(sd)];
          for (const v of q) v.y = g(v.x, v.z) + 0.07;
          geo.quad(q[0]!, q[1]!, q[2]!, q[3]!, K.paving, q.map((v): V2 => [v.x, v.z]), 0, 0.6, [false, false, false, false]);
        }
      }
    }
    // The junction's surface: the field outlined by marching squares (cells of CELL m; each cell's paved part, its
    // corners interpolated onto the field's zero), on the ground; only the outline draws its edge.
    const CELL = 0.25;
    const xs = [...loop.map((p) => p[0]), ...rects.flatMap(([a, b]) => [a.x, b.x])];
    const zs = [...loop.map((p) => p[1]), ...rects.flatMap(([a, b]) => [a.z, b.z])];
    const x0 = Math.min(...xs) - 2;
    const z0 = Math.min(...zs) - 2;
    const nx = Math.ceil((Math.max(...xs) + 2 - x0) / CELL);
    const nz = Math.ceil((Math.max(...zs) + 2 - z0) / CELL);
    const F = new Float32Array((nx + 1) * (nz + 1));
    for (let j = 0; j <= nz; j++) {
      if (sl.due()) await sl.pause();
      for (let i = 0; i <= nx; i++) F[j * (nx + 1) + i] = junction(x0 + i * CELL, z0 + j * CELL);
    }
    const at = (x: number, z: number) => new Vector3(x, g(x, z) + 0.07, z);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        if (sl.due()) await sl.pause();
        // The cell's corners in order round it, and its paved polygon: inside corners and the crossings between.
        const cs: [number, number, number][] = [
          [i, j, F[j * (nx + 1) + i]!],
          [i + 1, j, F[j * (nx + 1) + i + 1]!],
          [i + 1, j + 1, F[(j + 1) * (nx + 1) + i + 1]!],
          [i, j + 1, F[(j + 1) * (nx + 1) + i]!],
        ];
        if (cs.every((c) => c[2] >= 0)) continue;
        const ring: { x: number; z: number; cross: boolean }[] = [];
        for (let k = 0; k < 4; k++) {
          const [ai, aj, fa] = cs[k]!;
          const [bi, bj, fb] = cs[(k + 1) % 4]!;
          if (fa < 0) ring.push({ x: x0 + ai * CELL, z: z0 + aj * CELL, cross: false });
          if (fa < 0 !== fb < 0) {
            const t = fa / (fa - fb);
            ring.push({ x: x0 + (ai + (bi - ai) * t) * CELL, z: z0 + (aj + (bj - aj) * t) * CELL, cross: true });
          }
        }
        // Fan from the first point; an edge between two crossings is the outline.
        const P0 = at(ring[0]!.x, ring[0]!.z);
        const n = ring.length;
        const edge = (a: number, b: number) => ring[a]!.cross && ring[b % n]!.cross;
        for (let k = 1; k + 1 < n; k++) {
          let B = at(ring[k]!.x, ring[k]!.z);
          let C = at(ring[k + 1]!.x, ring[k + 1]!.z);
          let eAB = k === 1 && edge(0, 1);
          let eBC = edge(k, k + 1);
          let eCA = k + 2 === n && edge(k + 1, 0);
          // (Facing up: the builder takes the face's normal from its winding.)
          if (new Vector3().subVectors(B, P0).cross(new Vector3().subVectors(C, P0)).y < 0) {
            [B, C] = [C, B];
            [eAB, eCA] = [eCA, eAB];
          }
          // (No outline, as the paths' strips have none: one surface with the walkway's.)
          void eAB, eBC, eCA;
          geo.tri(P0, B, C, K.paving, [P0.x, P0.z], [B.x, B.z], [C.x, C.z], 0, 0.6, false, false, false);
        }
      }
  }

  if (sl.due()) await sl.pause();
  // ── Snowbanks: along the road's edges, by the sign, and in stretches along the walk's paths. ──
  const ROAD_PTS: V2[] = [
    [111.9, 7.8],
    [111.6, 10],
    [101.5, 32],
    [95.1, 45.9],
    [92.3, 49],
    [83.4, 54.3],
    [78, 57.4],
  ].map((p) => W(p));
  {
    /**
     * A bank `off` metres beside a line (+ left), in pieces of about 1.2 m. A piece is left out where the junction's
     * paving reaches it (the eye walks there), or where it folds over itself on the inside of a bend (nearer the line
     * elsewhere than its offset: inside out, it drew a dark fan); where a run of pieces ends, the last tapers to the
     * ground over its length, so a cut bank ends cleanly, never in an open cross-section.
     */
    const bank = (line: Vector3[], off: number, wid: number, hgt: number, salt: number, every = 0) => {
      const lineDist = (x: number, z: number) => {
        let d = Infinity;
        for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, segDist(x, z, [line[i]!.x, line[i]!.z], [line[i + 1]!.x, line[i + 1]!.z]));
        return d;
      };
      type Piece = { a: Vector3; b: Vector3; sd: Vector3; t0: number; t1: number; seed: number; keep: boolean };
      const pieces: Piece[] = [];
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i]!;
        const b = line[i + 1]!;
        const len = a.distanceTo(b);
        const d = b.clone().sub(a).normalize();
        const sd = new Vector3(-d.z, 0, d.x);
        const n = Math.max(1, Math.ceil(len / 1.2));
        for (let k = 0; k < n; k++) {
          const t0 = k / n;
          const t1 = (k + 1) / n;
          const seed = i * 100 + k + salt;
          let keep = !(every && Math.floor((i * 37 + k) / 6) % every !== 0);
          const mid = a.clone().lerp(b, (t0 + t1) / 2).addScaledVector(sd, off);
          const ends = [t0, t1].map((t) => a.clone().lerp(b, t).addScaledVector(sd, off));
          if (junction(mid.x, mid.z) < 0.4 + wid / 2) keep = false;
          if ([mid, ...ends].some((q) => lineDist(q.x, q.z) < Math.abs(off) - 0.25)) keep = false;
          pieces.push({ a, b, sd, t0, t1, seed, keep });
        }
      }
      pieces.forEach((pc, idx) => {
        if (!pc.keep) return;
        const { a, b, sd, t0, t1, seed } = pc;
        // Tapered to nothing at an end with no piece beyond it.
        const open0 = !pieces[idx - 1]?.keep;
        const open1 = !pieces[idx + 1]?.keep;
        const prof = (t: number, end: number) => {
          const p = a.clone().lerp(b, t).addScaledVector(sd, off);
          const hh = hgt * (0.85 + 0.3 * h01(Math.round(seed / 4), 9)) * end;
          const ww = wid * (0.4 + 0.6 * end);
          return [-1, -0.5, 0, 0.5, 1].map((sx) => {
            const q = p.clone().addScaledVector(sd, (sx * ww) / 2);
            q.y = g(q.x, q.z) + hh * Math.sqrt(Math.max(0, 1 - sx * sx)) - 0.05;
            if (onPlaza(q.x, q.z)) q.y = PY + 0.02;
            return q;
          });
        };
        // (A tapered piece in two halves, so its slope is a curve, not one long wedge.)
        const ts = open0 || open1 ? [t0, (t0 + t1) / 2, t1] : [t0, t1];
        const endOf = (t: number) => Math.min(open0 ? smooth(t0, t1, t) * (open1 ? 2 : 1) : 1, open1 ? smooth(t1, t0, t) * (open0 ? 2 : 1) : 1, 1);
        for (let m = 0; m + 1 < ts.length; m++) {
          const A = prof(ts[m]!, endOf(ts[m]!));
          const Bq = prof(ts[m + 1]!, endOf(ts[m + 1]!));
          for (let j = 0; j < 4; j++) geo.quad(A[j]!, Bq[j]!, Bq[j + 1]!, A[j + 1]!, K.snow, [[0, 0], [1, 0], [1, 1], [0, 1]], 0, 0.75, [false, false, false, false]);
        }
      });
    };
    const road = ROAD_PTS.map(([x, z]) => new Vector3(x, 0, z));
    bank(road, 4.8, 1.6, 0.6, 1);
    bank(road, -4.8, 1.6, 0.55, 2);
    const walkLine = MEMORIAL.walk.slice(4, MEMORIAL.at.foot - 1).map((p) => wv(p[0], 0, p[1]));
    bank(walkLine, 2.0, 0.9, 0.35, 3, 2);
    bank(walkLine, -2.0, 0.9, 0.3, 4, 3);
  }

  if (sl.due()) await sl.pause();
  // ── The entrance sign (illustrative placement): maroon, "MEMORIAL UNIVERSITY" in plain type, on two posts. ──
  const signC = wv(MEMORIAL.sign.at[0], 0, MEMORIAL.sign.at[1]);
  signC.y = g(signC.x, signC.z);
  const sN = new Vector3(MEMORIAL.sign.face[0], 0, MEMORIAL.sign.face[1]).normalize();
  const sA = new Vector3(sN.z, 0, -sN.x);
  const SIGN = { w: 4.4, h: 2.5, y: 1.15, t: 0.16 } as const;
  for (const s of [-1, 1]) geo.box(signC.clone().addScaledVector(sA, s * (SIGN.w / 2 - 0.35)), sA, sN, 0.18, 0.18, signC.y - 0.3, signC.y + SIGN.y + SIGN.h + 0.1, K.trim, 0, 0.6);
  geo.box(signC.clone().addScaledVector(sN, -SIGN.t), sA, sN, SIGN.w, SIGN.t, signC.y + SIGN.y, signC.y + SIGN.y + SIGN.h, K.metal, 0, 0.5);
  const signTex = textTexture(1024, 580, (c) => {
    c.fillStyle = '#6b1d2a';
    c.fillRect(0, 0, 1024, 580);
    c.fillStyle = '#f2ece4';
    c.textAlign = 'center';
    c.font = '600 142px "Helvetica Neue", Helvetica, Arial, sans-serif';
    c.fillText('MEMORIAL', 512, 230);
    c.font = '400 118px "Helvetica Neue", Helvetica, Arial, sans-serif';
    c.fillText('UNIVERSITY', 512, 380);
    c.fillStyle = 'rgba(242,236,228,0.55)';
    c.fillRect(312, 440, 400, 6);
  });
  const libTex = textTexture(2048, 160, (c) => {
    c.fillStyle = 'rgba(0,0,0,0)';
    c.clearRect(0, 0, 2048, 160);
    c.fillStyle = '#d8d2c8';
    c.textAlign = 'center';
    c.font = '500 104px "Helvetica Neue", Helvetica, Arial, sans-serif';
    c.fillText('QUEEN ELIZABETH II LIBRARY', 1024, 115);
  });
  const textMat = (tex: CanvasTexture, transparent: boolean) =>
    new ShaderMaterial({
      uniforms: { uTex: { value: tex }, uLight: { value: 0 }, uInk: shared.uInk },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        uniform float uLight;
        uniform vec3 uInk;
        varying vec2 vUv;
        void main() {
          vec4 t = texture2D(uTex, vUv);
          ${transparent ? 'if (t.a < 0.4) discard;' : ''}
          // Lit by a ground light from below (brighter low down), dark otherwise.
          float l = uLight * mix(1.0, 0.7, vUv.y);
          gl_FragColor = vec4(mix(uInk, t.rgb, l), 1.0);
          #include <colorspace_fragment>
        }`,
      transparent: false,
      toneMapped: false,
    });
  const signMat = textMat(signTex, false);
  const libTextMat = textMat(libTex, true);
  const quadMesh = (c: Vector3, across: Vector3, w: number, h: number, mat: ShaderMaterial) => {
    const gq = new BufferGeometry();
    const a = c.clone().addScaledVector(across, -w / 2);
    const b = c.clone().addScaledVector(across, w / 2);
    const p = [a, b, b.clone().setY(b.y + h), a, b.clone().setY(b.y + h), a.clone().setY(a.y + h)];
    gq.setAttribute('position', new BufferAttribute(new Float32Array(p.flatMap((v) => [v.x, v.y, v.z])), 3));
    gq.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
    const m = new Mesh(gq, mat);
    m.frustumCulled = false;
    root.add(m);
    return m;
  };
  const signMesh = quadMesh(signC.clone().addScaledVector(sN, 0.01).setY(signC.y + SIGN.y), sA, SIGN.w, SIGN.h, signMat);
  // The library's name on the south-east fascia, over the main entrance (reference 07).
  const entP = P(La, 0, 0);
  const tName = wv(44.1, 0, 98.4).sub(entP).dot(bAx);
  const libName = quadMesh(P(La + 0.06, tName, G0 + 3.5), bAx, 13, 1.0, libTextMat);
  libName.renderOrder = 2;

  if (sl.due()) await sl.pause();
  // ── The clock and the shield: glowing face, working hands (St. John's time), on both broad faces. ──
  const CLOCK = { r: 1.55, y: S.h - 4.6 } as const;
  const SHIELD = { w: 2.1, h: 2.5, y: S.h - 9.6 } as const;
  const faceGeo = new BufferGeometry();
  {
    const pos: number[] = [];
    const uv: number[] = [];
    const kind: number[] = [];
    for (const side of [-1, 1]) {
      const n = ax.clone().multiplyScalar(side);
      // The viewer's right on this face (facing it, looking along −n).
      const r = new Vector3(n.z, 0, -n.x);
      const quad = (cy: number, hw: number, hh: number, k: number) => {
        const c = TC.clone().addScaledVector(n, S.d / 2 + 0.04).setY(PY + cy);
        const corners = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, -1],
          [1, 1],
          [-1, 1],
        ] as const;
        for (const [i, j] of corners) {
          const p = c.clone().addScaledVector(r, i * hw).setY(c.y + j * hh);
          pos.push(p.x, p.y, p.z);
          uv.push(i * hw, j * hh);
          kind.push(k);
        }
      };
      quad(CLOCK.y, CLOCK.r + 0.12, CLOCK.r + 0.12, 0);
      quad(SHIELD.y, SHIELD.w / 2 + 0.1, SHIELD.h / 2 + 0.1, 1);
    }
    faceGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    faceGeo.setAttribute('aUv', new BufferAttribute(new Float32Array(uv), 2));
    faceGeo.setAttribute('aKind', new BufferAttribute(new Float32Array(kind), 1));
  }
  const faceMat = new ShaderMaterial({
    uniforms: { uHour: { value: 0 }, uMin: { value: 0 }, uOn: { value: 0 }, uWarm: { value: warm }, uInk: shared.uInk, uGlow: { value: 0.9 }, uShield: { value: 0 }, uShieldGlow: { value: 0 }, uFaceWarm: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec2 aUv;
      attribute float aKind;
      varying vec2 vP;
      varying float vKind;
      void main() { vP = aUv; vKind = aKind; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uHour, uMin, uOn, uGlow, uShield, uShieldGlow, uFaceWarm;
      uniform vec3 uWarm, uInk;
      varying vec2 vP;
      varying float vKind;
      float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
      void main() {
        vec2 p = vP;
        float aa = fwidth(p.x) * 1.2;
        vec3 col;
        if (vKind < 0.5) {
          // The clock: a dark ring, a glowing face, twelve ticks, the hour and minute hands.
          float r = length(p);
          if (r > ${(CLOCK.r + 0.1).toFixed(2)}) discard;
          float face = 1.0 - smoothstep(${(CLOCK.r - 0.2).toFixed(2)} - aa, ${(CLOCK.r - 0.2).toFixed(2)} + aa, r);
          // (Graduation turns it warm yellow: uFaceWarm.)
          vec3 glow = mix(mix(vec3(0.95, 0.92, 0.84), uWarm, 0.3), vec3(1.0, 0.8, 0.36), uFaceWarm) * uGlow * uOn;
          col = mix(uInk * 1.3, glow + uInk, face);
          float ang = atan(p.x, p.y);
          float tick = abs(fract(ang / 6.2831853 * 12.0 + 0.5) - 0.5) * 2.0;
          float ticks = (1.0 - smoothstep(0.06, 0.1, tick)) * smoothstep(${(CLOCK.r - 0.55).toFixed(2)}, ${(CLOCK.r - 0.45).toFixed(2)}, r) * face;
          vec2 hd = vec2(sin(uHour), cos(uHour));
          vec2 md = vec2(sin(uMin), cos(uMin));
          float hands = min(seg(p, -hd * 0.15, hd * 0.78) - 0.075, seg(p, -md * 0.2, md * 1.12) - 0.05);
          float ink = max(ticks, 1.0 - smoothstep(-aa, aa, hands));
          ink = max(ink, 1.0 - smoothstep(0.1 - aa, 0.1 + aa, r));
          col = mix(col, uInk * 0.6, ink * face);
        } else {
          // The shield: a plain heater shape, muted maroon with a gold border and one gold band (not the crest).
          vec2 q = p / vec2(${(SHIELD.w / 2).toFixed(2)}, ${(SHIELD.h / 2).toFixed(2)});
          float top = q.y - 1.0;
          float sides = abs(q.x) - 1.0;
          float bottom = length(vec2(q.x, max(0.0 - q.y, 0.0) * 0.9 + (q.y < 0.0 ? 0.0 : 0.0))) - 1.0;
          float lower = q.y < 0.0 ? length(vec2(q.x * 1.0, q.y)) - 1.0 + 0.0 : -1.0;
          float d = max(max(top, sides), lower);
          if (d > 0.02) discard;
          float edge = smoothstep(-0.14, -0.1, d);
          float band = 1.0 - smoothstep(0.07, 0.1, abs(q.y - 0.32));
          vec3 maroon = vec3(0.34, 0.06, 0.1);
          vec3 gold = vec3(0.62, 0.47, 0.18);
          col = mix(maroon, gold, max(edge, band));
          col = mix(uInk * 1.4, col, 0.25 + 0.75 * uShield) * (0.45 + 0.55 * uOn);
          // Graduation: it glows (gold strongest, the maroon warm).
          col += mix(maroon * 2.2, vec3(1.0, 0.8, 0.42), max(edge, band)) * uShieldGlow * 0.9;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const faces = new Mesh(faceGeo, faceMat);
  faces.frustumCulled = false;
  root.add(faces);
  /** The tower station's box on each broad face (−ax, +ax): the clock and the shield, with a margin (its button). */
  const gradFace = [-1, 1].map((side) => {
    const n = ax.clone().multiplyScalar(side);
    const r = new Vector3(n.z, 0, -n.x);
    const c = TC.clone().addScaledVector(n, S.d / 2 + 0.05);
    return [-1, 1].flatMap((i) => [PY + SHIELD.y - SHIELD.h / 2 - 0.4, PY + CLOCK.y + CLOCK.r + 0.4].map((yy) => c.clone().addScaledVector(r, i * 1.9).setY(yy)));
  });
  const gradBox = [0, 1, 2, 3].map(() => new Vector3());
  /** The clock's turns from the story (added to the real time's). */
  const story = { minute: 0, hour: 0 };

  if (sl.due()) await sl.pause();
  // ── The AWS banner's place (BANNER) and its two arms off the post. ──
  const bannerLamp = lampPts[BANNER.lamp]!;
  const bannerN = wv(BANNER.face[0], 0, BANNER.face[1]).sub(bannerLamp).setY(0).normalize();
  // (Its text reads left to right from the side it faces: across = the viewer's right.)
  const bannerA = new Vector3(bannerN.z, 0, -bannerN.x);
  // On the side away from the walk (its nearest point: the vertex past the lamp).
  const wNear = wv(MEMORIAL.walk[22]![0], 0, MEMORIAL.walk[22]![1]);
  const bannerSide = wNear.sub(bannerLamp).setY(0).dot(bannerA) > 0 ? -1 : 1;
  const bannerC = bannerLamp.clone().addScaledVector(bannerA, bannerSide * (BANNER.gap + BANNER.w / 2)).setY(bannerLamp.y + BANNER.y);
  for (const yy of [BANNER.y + BANNER.h + 0.05, BANNER.y + 0.25]) {
    const mid = bannerLamp.clone().addScaledVector(bannerA, (bannerSide * (BANNER.gap + BANNER.w)) / 2).setY(0);
    geo.box(mid, bannerA, bannerN, BANNER.gap + BANNER.w + 0.06, 0.05, bannerLamp.y + yy - 0.03, bannerLamp.y + yy + 0.03, K.metal, 0, 0.5);
  }
  /** The banner's corners (world): its button's box. */
  const bannerPts = [0, 1].flatMap((i) => [0, 1].map((j) => bannerC.clone().addScaledVector(bannerA, (i - 0.5) * BANNER.w).setY(bannerC.y + j * BANNER.h)));

  if (sl.due()) await sl.pause();
  // ── The structures' mesh. ──
  const mainGeo = geo.geometry();
  const mainMat = withCampus(withEdges(nanSafe(structureMaterial(shared, tokens.stone, { vertical: true, shade: true })), { fill: 0.22, rim: 0.55, wire: 0.4 }), warm);
  mainMat.uniforms.uDraw!.value = mainMat.uniforms.uScan!.value = mainMat.uniforms.uBuild!.value = 1e5;
  mainMat.uniforms.uSoft!.value = 3;
  mainMat.uniforms.uNoiseAmp!.value = 3;
  const mainMesh = new Mesh(mainGeo, mainMat);
  mainMesh.frustumCulled = false;
  root.add(mainMesh);
  const rowLit = mainMat.uniforms.uRowLit!.value as number[];

  if (sl.due()) await sl.pause();
  // ── Light pools (lamps, the canopy, the lobbies, the sign's ground light): the material's uPool and the city's paint. ──
  const pools: [Vector3, number][] = [];
  lampPts.forEach((c) => pools.push([c.clone().setY(c.y + 1.2), 5.2]));
  pools.push([door.clone().addScaledVector(fN, 3).setY(PY + 1.5), 7]);
  pools.push([door.clone().addScaledVector(fN, 6).setY(PY + 0.5), 5]);
  pools.push([signC.clone().addScaledVector(sN, 1.4).setY(signC.y + 1.6), 3.2]);
  pools.push([P(La + 3, tName, G0 + 1.5), 6]);
  // The study room's ceiling light (its shelves and floor in their colours); the CAIR hall's, and its desk's.
  pools.push([study.room, 3.2]);
  for (const p of cair.room) pools.push([p, 2.8]);
  pools.push([cair.desk, 1.1]);
  const poolU = mainMat.uniforms.uPool!.value as Vector4[];
  pools.slice(0, POOLS).forEach(([p, r], i) => poolU[i]!.set(p.x, p.y, p.z, r));
  mainMat.uniforms.uPoolN!.value = Math.min(POOLS, pools.length);

  // (No wet road: George Street's sheen without its reflections read as a black puddle on the service road by the sign,
  // fading in and out as the walk passed. The road is the ground's own, between its snowbanks.)

  if (sl.due()) await sl.pause();
  // ── Glow: lamp heads (a hot core and a halo), the canopy's downlights, the sign's ground light. Late layer. ──
  const glowPts: { p: Vector3; c: number; size: number; core: number; gate?: number }[] = [
    ...heads.map((p) => ({ p, c: 0.5, size: 0.5, core: 1 })),
    ...heads.map((p) => ({ p: p.clone().setY(p.y - 0.3), c: 0.06, size: 4.5, core: 0 })),
    ...[-4, 0, 4].map((s) => ({ p: door.clone().addScaledVector(fDir, s).addScaledVector(fN, 3.2).setY(PY + CAN.y - 0.1), c: 0.45, size: 0.4, core: 1 })),
    { p: door.clone().addScaledVector(fN, 4).setY(PY + 2.4), c: 0.07, size: 9, core: 0 },
    { p: signC.clone().addScaledVector(sN, 1.2).setY(signC.y + 0.25), c: 0.3, size: 0.3, core: 1 },
    // The study's desk lamp (on with the library station's moment).
    { p: study.bulb, c: 0.5, size: 0.12, core: 1, gate: 1 },
    { p: study.bulb.clone().setY(study.bulb.y - 0.15), c: 0.05, size: 1.6, core: 0, gate: 1 },
  ];
  // (Camera-facing quads, not point sprites: a point is clipped whole once its centre leaves the frame, so a lamp's
  // halo near the edge vanished at once; a quad is clipped per pixel.)
  const glowGeo = new BufferGeometry();
  {
    const CORNERS = [-1, -1, 1, -1, 1, 1, -1, 1];
    const per = <T,>(f: (q: (typeof glowPts)[number]) => T[]) => glowPts.flatMap((q) => [0, 1, 2, 3].flatMap(() => f(q)));
    glowGeo.setAttribute('position', new BufferAttribute(new Float32Array(per((q) => [q.p.x, q.p.y, q.p.z])), 3));
    glowGeo.setAttribute('aCorner', new BufferAttribute(new Float32Array(glowPts.flatMap(() => CORNERS)), 2));
    glowGeo.setAttribute('aCol', new BufferAttribute(new Float32Array(per((q) => [warm.r * q.c, warm.g * q.c, warm.b * q.c])), 3));
    glowGeo.setAttribute('aSize', new BufferAttribute(new Float32Array(per((q) => [q.size])), 1));
    glowGeo.setAttribute('aCore', new BufferAttribute(new Float32Array(per((q) => [q.core])), 1));
    glowGeo.setAttribute('aGate', new BufferAttribute(new Float32Array(per((q) => [q.gate ?? 0])), 1));
    glowGeo.setIndex(glowPts.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)));
  }
  const glowMat = new ShaderMaterial({
    uniforms: { uPx: { value: 1 }, uH: { value: 800 }, uW: { value: 1280 }, uOn: { value: 0 }, uStudy: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec2 aCorner;
      attribute vec3 aCol;
      attribute float aSize, aCore, aGate;
      uniform float uPx, uH, uW, uOn, uStudy;
      varying vec3 vCol;
      varying float vCore;
      varying vec2 vQ;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec4 clip = projectionMatrix * mv;
        // Its diameter (px), as the point sprites had it; the quad's corners that far out on screen.
        float px0 = aSize * projectionMatrix[1][1] * uH * 0.5 / max(1.0, -mv.z);
        float px = clamp(px0, (aCore > 0.5 ? 3.0 : 1.0) * uPx, 0.45 * uH);
        // A lamp the walk passes close by: its halo thins out as it grows past a quarter of the screen, before it
        // reaches its size cap (else it stayed whole, at its largest, until the head passed behind the lens, then was
        // gone); the hot core as its head comes up beside the lens.
        float near = aCore > 0.5 ? smoothstep(1.0, 5.0, -mv.z) : 1.0 - smoothstep(0.25 * uH, 0.6 * uH, px0);
        vCol = aCol * uOn * near * mix(1.0, uStudy, aGate);
        vCore = aCore;
        vQ = aCorner;
        clip.xy += aCorner * px / vec2(uW, uH) * clip.w;
        // Behind the lens (or on it): nothing.
        gl_Position = mv.z < -0.05 ? clip : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      varying float vCore;
      varying vec2 vQ;
      void main() {
        float r = dot(vQ, vQ);
        if (r > 1.0) discard;
        float a = vCore > 0.5 ? exp(-r * 26.0) * 1.3 + exp(-r * 4.5) * 0.22 : exp(-r * 3.2) * (1.0 - r);
        gl_FragColor = vec4(vCol * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const glow = late(new Mesh(glowGeo, glowMat));
  glow.frustumCulled = false;
  glow.renderOrder = 11;
  root.add(glow);

  if (sl.due()) await sl.pause();
  // ── Graduation's beam (BEAM): a vertical shaft of gold light from the tower's roof, a ribbon turned to face the camera
  // about its axis. A hot core and a soft halo, fading towards its top; while rising, a bright head climbs; risen, a
  // slow pulse. Never narrower than a couple of pixels. Additive, no depth written: the late layer. ──
  const beamBase = TC.clone().setY(PY + S.h + 0.05);
  const beamGeo = new BufferGeometry();
  beamGeo.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  beamGeo.setAttribute('aQ', new BufferAttribute(new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]), 2));
  beamGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const beamMat = new ShaderMaterial({
    uniforms: {
      uGold: { value: new Color(1.0, 0.76, 0.34) },
      uBase: { value: beamBase },
      uH: { value: BEAM.h },
      uCore: { value: BEAM.core },
      uHalo: { value: BEAM.halo },
      uResH: { value: 800 },
      uRise: { value: 0 },
      uOn: { value: 0 },
      uHead: { value: 0 },
      uPulse: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aQ;
      uniform vec3 uBase;
      uniform float uH, uCore, uHalo, uResH;
      varying vec2 vQ;
      varying float vCore, vHalo;
      void main() {
        vec3 toCam = cameraPosition - uBase;
        toCam.y = 0.0;
        float d = length(toCam);
        vec3 dir = d > 1e-3 ? toCam / d : vec3(0.0, 0.0, 1.0);
        vec3 right = vec3(dir.z, 0.0, -dir.x);
        // Metres per pixel at the beam's distance: the core at least 1.5 px across, the halo at least 8.
        float mpp = max(d, 1.0) * 2.0 / max(1.0, projectionMatrix[1][1] * uResH);
        vCore = max(uCore, 0.75 * mpp);
        vHalo = max(uHalo, 4.0 * mpp);
        vQ = vec2(aQ.x * vHalo, aQ.y * uH);
        vec3 w = uBase + right * aQ.x * vHalo + vec3(0.0, aQ.y * uH, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uGold;
      uniform float uH, uRise, uOn, uHead, uPulse;
      varying vec2 vQ;
      varying float vCore, vHalo;
      void main() {
        float x = abs(vQ.x);
        float y = vQ.y;
        float top = uRise * uH;
        // Below the rising head only (a soft edge); brightest at the roof, fading out towards its top.
        float shown = 1.0 - smoothstep(top - 2.0, top + 0.5, y);
        float fade = (0.55 + 0.45 * exp(-y / 10.0)) * smoothstep(0.0, 0.6, y) * (1.0 - smoothstep(0.5 * uH, uH, y));
        float core = exp(-(x * x) / (vCore * vCore));
        float halo = exp(-3.2 * x / vHalo) * max(0.0, 1.0 - x / vHalo) * 0.3;
        float hd = (y - top) / 3.0;
        float head = uHead * exp(-hd * hd) * (core * 2.4 + halo * 1.5) * (1.0 - smoothstep(0.7 * uH, uH, y));
        float I = ((core * 1.9 + halo) * fade * shown * uPulse + head) * uOn;
        gl_FragColor = vec4(uGold * I, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const beam = late(new Mesh(beamGeo, beamMat));
  beam.frustumCulled = false;
  beam.renderOrder = 12;
  beam.visible = false;
  root.add(beam);

  if (sl.due()) await sl.pause();
  // ── The AWS banner (BANNER): dark fabric, lit from within as its station plays; its text from the yaml (the
  // certification's date and title: JourneyStage's data-memorial). Both sides (the back mirrored back to reading). ──
  const awsMark = (JSON.parse(document.querySelector<HTMLElement>('.stage')?.dataset.memorial ?? '[]') as { id: string; which: string; date: string; title?: string; badge?: string }[]).find((m) => m.id === 'aws-solutions-architect' && m.which === 'start');
  const accentHex = getComputedStyle(document.documentElement).getPropertyValue('--signal-accent').trim() || '#ffb547';
  const BW = 512;
  const BH = Math.round((BW * BANNER.h) / BANNER.w);
  const bannerTex = textTexture(BW, BH, (c) => {
    c.clearRect(0, 0, BW, BH);
    c.strokeStyle = 'rgba(231,229,224,0.55)';
    c.lineWidth = 4;
    c.strokeRect(26, 26, BW - 52, BH - 52);
    c.textAlign = 'center';
    c.fillStyle = accentHex;
    c.font = '500 58px ui-monospace, "SF Mono", Menlo, monospace';
    c.fillText(awsMark?.date ?? '', BW / 2, 132);
    c.fillRect(BW / 2 - 60, 168, 120, 4);
    c.fillStyle = '#efece6';
    c.font = '600 54px "Helvetica Neue", Helvetica, Arial, sans-serif';
    // The title, wrapped to the banner's width.
    const words = (awsMark?.title ?? '').split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    for (const w of words) {
      const cur = lines.at(-1);
      if (cur && c.measureText(`${cur} ${w}`).width <= BW - 110) lines[lines.length - 1] = `${cur} ${w}`;
      else lines.push(w);
    }
    lines.forEach((l, i) => c.fillText(l, BW / 2, 252 + i * 64));
  });
  const bannerMat = new ShaderMaterial({
    uniforms: { uTex: { value: bannerTex }, uOn: { value: 0 }, uText: { value: 0 }, uInk: shared.uInk },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uOn, uText;
      uniform vec3 uInk;
      varying vec2 vUv;
      void main() {
        vec2 uv = gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y);
        vec4 t = texture2D(uTex, uv);
        // The fabric: near the night's ink unlit; lit from within, a warm dark glow, brightest in its middle.
        float mid = 1.0 - 0.35 * length((uv - 0.5) * vec2(1.6, 1.0));
        vec3 fab = mix(uInk * 1.8 + 0.035, vec3(0.13, 0.1, 0.085) * mid, uOn);
        vec3 col = mix(fab, t.rgb * mix(0.14, 1.45, uText), t.a);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: DoubleSide,
    toneMapped: false,
  });
  const bannerMesh = new Mesh(
    (() => {
      const gq = new BufferGeometry();
      const a = bannerC.clone().addScaledVector(bannerA, -BANNER.w / 2);
      const b = bannerC.clone().addScaledVector(bannerA, BANNER.w / 2);
      const pts = [a, b, b.clone().setY(b.y + BANNER.h), a, b.clone().setY(b.y + BANNER.h), a.clone().setY(a.y + BANNER.h)];
      gq.setAttribute('position', new BufferAttribute(new Float32Array(pts.flatMap((q) => [q.x, q.y, q.z])), 3));
      gq.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
      return gq;
    })(),
    bannerMat,
  );
  bannerMesh.frustumCulled = false;
  root.add(bannerMesh);

  if (sl.due()) await sl.pause();
  // ── The AWS badge (BADGE): the image as issued, on both faces of the banner under its text (the back mirrored back,
  // as the banner's), drawn exactly (its own colours, alpha blended); a soft glow of its own shape behind it. Lit with
  // the banner's text (its opacity). ──
  const badgeTex = new TextureLoader().load(withBase(awsMark?.badge ?? ''), () => journey.invalidate());
  badgeTex.colorSpace = SRGBColorSpace;
  badgeTex.anisotropy = 4;
  const badgeUni = { uTex: { value: badgeTex }, uOn: { value: 0 } };
  const badgeVert = /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const badgeMat = new ShaderMaterial({
    uniforms: badgeUni,
    vertexShader: badgeVert,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uOn;
      varying vec2 vUv;
      void main() {
        vec2 uv = gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y);
        vec4 t = texture2D(uTex, uv);
        gl_FragColor = vec4(t.rgb, t.a * uOn);
        #include <colorspace_fragment>
      }`,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const badgeGlowMat = new ShaderMaterial({
    uniforms: badgeUni,
    vertexShader: badgeVert,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uOn;
      varying vec2 vUv;
      void main() {
        // The badge's own shape, blurred (its mipmaps, sampled round): a soft cool halo spilling past its edge.
        vec2 uv = (vUv - 0.5) * ${BADGE.glow.toFixed(2)} + 0.5;
        float a = 0.0;
        for (int i = 0; i < 12; i++) {
          float an = float(i) * 0.5236;
          vec2 q = uv + vec2(cos(an), sin(an)) * 0.07;
          a += texture2D(uTex, clamp(q, 0.0, 1.0), 4.0).a * step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
        }
        a /= 12.0;
        vec2 e = abs(vUv - 0.5) * 2.0;
        a *= 1.0 - smoothstep(0.75, 1.0, max(e.x, e.y));
        gl_FragColor = vec4(vec3(0.42, 0.55, 1.0) * a * 0.55 * uOn, 1.0);
      }`,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  /** The badge's centre on the banner: under the title (the texture's layout: bannerTex). */
  const badgeC = bannerC.clone().setY(bannerC.y + BANNER.h * (1 - BADGE_V));
  const quadAt = (c: Vector3, w: number, off: number) => {
    const gq = new BufferGeometry();
    const o = bannerN.clone().multiplyScalar(off);
    const a = c.clone().addScaledVector(bannerA, -w / 2).add(o).setY(c.y - w / 2);
    const b = c.clone().addScaledVector(bannerA, w / 2).add(o).setY(c.y - w / 2);
    const pts = [a, b, b.clone().setY(c.y + w / 2), a, b.clone().setY(c.y + w / 2), a.clone().setY(c.y + w / 2)];
    gq.setAttribute('position', new BufferAttribute(new Float32Array(pts.flatMap((q) => [q.x, q.y, q.z])), 3));
    gq.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
    return gq;
  };
  // (One quad just off each face: from either side the other is behind the banner.)
  const badges = [1, -1].flatMap((sd) => [
    Object.assign(new Mesh(quadAt(badgeC, BADGE.w * BADGE.glow, sd * 0.008), badgeGlowMat), { renderOrder: 13 }),
    Object.assign(new Mesh(quadAt(badgeC, BADGE.w, sd * 0.014), badgeMat), { renderOrder: 14 }),
  ]);
  for (const m of badges) {
    m.frustumCulled = false;
    root.add(m);
  }

  if (sl.due()) await sl.pause();
  // ── The CAIR station, first person: the laptop's screen (a canvas texture: an editor typing, a terminal's counters,
  // notifications stacking at its top-right), the keys lighting as you type, a mug's steam (late layer). ──
  const cairStats = (JSON.parse(document.querySelector<HTMLElement>('.stage')?.dataset.memorial ?? '[]') as { id: string; stats?: { prsMerged?: number; testsFrom?: number; testsTo?: number } }[]).find((m) => m.id === 'cair-memorial')?.stats ?? {};
  const STAT = { prs: cairStats.prsMerged ?? 0, from: cairStats.testsFrom ?? 0, to: cairStats.testsTo ?? 0 };
  // Illustrative code only: a generic Django task list (a model, a serializer, a view set, a test), not from CAIR or any
  // real project; its first line says so on the screen too.
  const CODE = `# Illustrative code: not from any real project.
from django.db import models
from rest_framework import serializers
from rest_framework import viewsets


class Task(models.Model):
    title = models.CharField(max_length=200)
    done = models.BooleanField(default=False)
    created = models.DateTimeField(
        auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class TaskSerializer(
        serializers.ModelSerializer):
    class Meta:
        model = Task
        fields = ["id", "title", "done"]


class TaskViewSet(viewsets.ModelViewSet):
    queryset = Task.objects.all()
    serializer_class = TaskSerializer


def test_create_task(client):
    data = {"title": "Write tests"}
    resp = client.post("/tasks/", data)
    assert resp.status_code == 201
    assert Task.objects.count() == 1
`;
  const accentCss = () => getComputedStyle(document.documentElement).getPropertyValue('--signal-accent').trim() || '#ffb454';
  const screenCv = document.createElement('canvas');
  screenCv.width = SCREEN.w;
  screenCv.height = SCREEN.h;
  const sc2 = screenCv.getContext('2d')!;
  const screenTex = new CanvasTexture(screenCv);
  screenTex.colorSpace = SRGBColorSpace;
  screenTex.anisotropy = 8;
  const KW = /\b(from|import|class|def|assert|return|True|False|None)\b/g;
  /** Draws the screen: `chars` of the code typed, the counters, the notifications (alpha and slide, 0..1 each). */
  const monoOf = (px: number, wt = '') => `${wt}${px}px "IBM Plex Mono", ui-monospace, Menlo, monospace`;
  /** The largest size (≤ base) at which every string fits in maxW (px): no line is ever cut at the screen's edge. */
  const fitFont = (strs: string[], maxW: number, base: number, wt = '') => {
    sc2.font = monoOf(base, wt);
    const w = Math.max(...strs.map((x) => sc2.measureText(x).width));
    return w <= maxW ? base : Math.floor((base * maxW) / w);
  };
  const CODE_LINES = CODE.split('\n');
  const CMD = { tests: '$ pytest -q', prs: '$ gh pr list -s merged' };
  const drawScreen = (o: { chars: number; caret: boolean; tests: number; prs: number; notes: { a: number; in: number; k: number; slot: number }[]; phone: boolean; top: boolean }) => {
    const c = sc2;
    const Wc = SCREEN.w;
    const Hc = SCREEN.h;
    const acc = accentCss();
    const base = SCREEN.font[o.phone ? 1 : 0];
    const edW = o.phone ? Wc : 850;
    const fs = fitFont(CODE_LINES.map((l) => `${l} `), edW - Math.round(base * 2.4) - 30, base);
    const lh = Math.round(fs * 1.36);
    const mono = monoOf(fs);
    c.fillStyle = '#0b0e13';
    c.fillRect(0, 0, Wc, Hc);
    // The title bar.
    c.fillStyle = '#151a22';
    c.fillRect(0, 0, Wc, 46);
    ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => {
      c.fillStyle = col;
      c.globalAlpha = 0.7;
      c.beginPath();
      c.arc(26 + i * 24, 23, 7, 0, Math.PI * 2);
      c.fill();
    });
    c.globalAlpha = 1;
    c.fillStyle = '#8b949e';
    c.font = `${Math.round(fs * 0.8)}px "IBM Plex Mono", ui-monospace, Menlo, monospace`;
    c.textBaseline = 'middle';
    c.fillText('tasks.py', 110, 24);
    // The editor (phones: the top, full width; desktop: the left) and the terminal.
    const ed = o.phone ? { x: 0, y: 46, w: Wc, h: 430 } : { x: 0, y: 46, w: edW, h: Hc - 46 };
    const tm = o.phone ? { x: 0, y: 480, w: Wc, h: Hc - 480 } : { x: 856, y: 46, w: Wc - 856, h: Hc - 46 };
    const text = CODE.slice(0, o.chars);
    const lines = text.split('\n');
    const rows = Math.floor((ed.h - 16) / lh);
    const first = o.top ? 0 : Math.max(0, lines.length - rows + 1);
    c.font = mono;
    c.textBaseline = 'alphabetic';
    const gut = Math.round(fs * 2.4);
    for (let r = 0; r < rows && first + r < lines.length; r++) {
      const ln = lines[first + r]!;
      const y = ed.y + 12 + (r + 1) * lh - Math.round(lh * 0.25);
      c.fillStyle = '#3d444d';
      c.fillText(String(first + r + 1).padStart(2, ' '), ed.x + 10, y);
      let x = ed.x + gut + 12;
      const draw = (s: string, col: string) => {
        c.fillStyle = col;
        c.fillText(s, x, y);
        x += c.measureText(s).width;
      };
      if (ln.trimStart().startsWith('#')) draw(ln, '#6e7681');
      else {
        // Strings, keywords, the rest.
        const parts = ln.split(/("[^"]*"?)/);
        for (const p of parts) {
          if (p.startsWith('"')) draw(p, '#a5d6a7');
          else {
            let last = 0;
            for (const m of p.matchAll(KW)) {
              draw(p.slice(last, m.index), '#c9d1d9');
              draw(m[0], acc);
              last = m.index! + m[0].length;
            }
            draw(p.slice(last), '#c9d1d9');
          }
        }
      }
      if (o.caret && first + r === lines.length - 1) {
        c.fillStyle = acc;
        c.fillRect(x + 2, y - fs * 0.8, Math.max(2, fs * 0.12), fs);
      }
    }
    // The terminal: the test run and the merged pull requests, counting.
    c.fillStyle = '#080a0e';
    c.fillRect(tm.x, tm.y, tm.w, tm.h);
    c.fillStyle = '#1f2630';
    c.fillRect(tm.x, tm.y, o.phone ? tm.w : 2, o.phone ? 2 : tm.h);
    const tx = tm.x + 24;
    // (The terminal's own size: its commands and labels fitted to its column.)
    const colW = (o.phone ? Wc / 2 : tm.w) - 48;
    const tf = fitFont([CMD.tests, CMD.prs, 'tests passed', 'PRs merged'], colW, base);
    const tlh = Math.round(tf * 1.36);
    const tmono = monoOf(tf);
    // (Desktop: below the notifications' two slots, which stack over the terminal's top.)
    let ty = o.phone ? tm.y + tlh + 10 : 300;
    c.font = tmono;
    c.fillStyle = '#8b949e';
    c.fillText(CMD.tests, tx, ty);
    const big = monoOf(fitFont(['1,579'], colW, Math.round(tf * 2.1), '600 '), '600 ');
    const fmt = (n: number) => n.toLocaleString('en-US');
    const block = (x: number, y: number, n: string, label: string) => {
      c.font = big;
      c.fillStyle = acc;
      c.fillText(n, x, y);
      c.font = tmono;
      c.fillStyle = '#c9d1d9';
      c.fillText(label, x, y + tlh);
    };
    if (o.phone) {
      ty += Math.round(tf * 2.4);
      block(tx, ty, fmt(o.tests), 'tests passed');
      block(tx + Wc / 2, ty, fmt(o.prs), 'PRs merged');
      c.font = tmono;
      c.fillStyle = '#8b949e';
      c.fillText(CMD.prs, tx + Wc / 2, tm.y + tlh + 10);
    } else {
      // A row of passing dots (filling as the count climbs; as many as the column holds).
      const span = STAT.to - STAT.from || 1;
      const most = Math.floor(colW / c.measureText('.').width);
      const dots = Math.round(Math.min(28, most) * (o.tests - STAT.from) / span);
      c.fillStyle = acc;
      c.fillText('.'.repeat(Math.max(0, dots)), tx, ty + tlh);
      ty += tlh + Math.round(tf * 2.6);
      block(tx, ty, fmt(o.tests), 'tests passed');
      ty += tlh + Math.round(tf * 2.0);
      c.font = tmono;
      c.fillStyle = '#8b949e';
      c.fillText(CMD.prs, tx, ty);
      ty += Math.round(tf * 2.6);
      block(tx, ty, fmt(o.prs), 'PRs merged');
    }
    // Notifications at the top-right, a stack: the newest slides in on top from the right, pushing the older ones down a
    // slot (`slot`, continuous); the one pushed into the third slot fades as it goes. Never two in one place.
    const nw = o.phone ? 560 : 400;
    const nh = o.phone ? 112 : 92;
    const fsN = base;
    o.notes.forEach((n) => {
      if (n.a <= 0) return;
      const x = Wc - nw - 18 + (1 - n.in) * (nw * 0.6);
      const y = 60 + n.slot * (nh + 12);
      c.globalAlpha = n.a;
      c.fillStyle = '#1b222c';
      c.strokeStyle = '#3a4350';
      c.lineWidth = 2;
      c.beginPath();
      c.roundRect(x, y, nw, nh, 12);
      c.fill();
      c.stroke();
      c.fillStyle = acc;
      c.font = `600 ${Math.round(fsN * 1.1)}px "IBM Plex Mono", ui-monospace, Menlo, monospace`;
      c.fillText('✓', x + 18, y + nh * 0.6);
      c.fillStyle = '#e6edf3';
      c.font = `500 ${Math.round(fsN * 0.92)}px system-ui, -apple-system, sans-serif`;
      c.fillText(MEM_TOASTS.events[n.k]!, x + 56, y + nh * 0.45);
      c.fillStyle = '#8b949e';
      c.font = `${Math.round(fsN * 0.72)}px system-ui, -apple-system, sans-serif`;
      c.fillText('just now', x + 56, y + nh * 0.78);
      c.globalAlpha = 1;
    });
    screenTex.needsUpdate = true;
  };
  const screenMat = new ShaderMaterial({
    uniforms: { uTex: { value: screenTex }, uOn: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uOn;
      varying vec2 vUv;
      void main() {
        vec3 col = texture2D(uTex, vUv).rgb;
        // (A screen's glow: a touch brighter in its middle.)
        float v = 1.0 - 0.12 * length((vUv - 0.5) * vec2(1.4, 1.0));
        gl_FragColor = vec4(col * 0.92 * v * uOn, 1.0);
        #include <colorspace_fragment>
      }`,
    toneMapped: false,
  });
  const screenMesh = new Mesh(new PlaneGeometry(cair.SW, cair.SH), screenMat);
  {
    const zAx = new Vector3().crossVectors(cair.fx, cair.sUp).normalize();
    screenMesh.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(cair.fx, cair.sUp, zAx));
    screenMesh.position.copy(cair.screenC).addScaledVector(zAx, 0.002);
  }
  screenMesh.frustumCulled = false;
  root.add(screenMesh);
  let screenKey = '';
  // The keys: a lit grid over the laptop's keyboard, keys lighting as you type (time-based; none under reduced motion).
  const keysMat = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOn: { value: 0 }, uAcc: { value: new Color(accentCss()) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uOn;
      uniform vec3 uAcc;
      varying vec2 vUv;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        // 14 × 5 keys (the space bar the bottom row's middle), each a soft square; a key lights when the typing's step
        // picks it and fades over the next steps.
        vec2 g = vUv * vec2(14.0, 5.0);
        vec2 id = floor(g);
        if (id.y < 0.5 && id.x > 3.5 && id.x < 9.5) id = vec2(6.0, 0.0);
        vec2 f = fract(g) - 0.5;
        float key = 1.0 - smoothstep(0.34, 0.42, max(abs(f.x), abs(f.y)));
        if (id == vec2(6.0, 0.0)) key = 1.0 - smoothstep(0.34, 0.42, abs(f.y));
        float glow = 0.0;
        for (int k = 0; k < 4; k++) {
          float n = floor(uTime * 9.0) - float(k);
          vec2 pick = floor(vec2(h(vec2(n, 1.3)) * 14.0, h(vec2(n, 7.9)) * 5.0));
          if (pick.y < 0.5 && pick.x > 3.5 && pick.x < 9.5) pick = vec2(6.0, 0.0);
          float age = uTime * 9.0 - n;
          glow += step(distance(pick, id), 0.1) * exp(-age * 1.1);
        }
        vec3 col = vec3(0.05, 0.055, 0.065) * key + uAcc * key * min(glow, 1.0) * 0.9 * uOn;
        gl_FragColor = vec4(col, key * 0.92);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const keysMesh = new Mesh(new PlaneGeometry(cair.keys.w, cair.keys.d), keysMat);
  {
    const B = new Matrix4().makeBasis(cair.fx, cair.fz, new Vector3().crossVectors(cair.fx, cair.fz));
    keysMesh.quaternion.setFromRotationMatrix(B);
    keysMesh.position.copy(cair.keys.c);
  }
  keysMesh.frustumCulled = false;
  root.add(keysMesh);
  // You at the desk (you.ts: typing), dissolving as the camera comes into your eyes (`fade`).
  root.add(youDesk.root);
  // The server room's status lights: small points, green with a few amber and blue, each blinking on its own beat.
  const ledGeo = new BufferGeometry();
  ledGeo.setAttribute('position', new BufferAttribute(new Float32Array(cair.leds.flatMap((q) => [q.x, q.y, q.z])), 3));
  ledGeo.setAttribute('aSeed', new BufferAttribute(new Float32Array(cair.leds.map((_, i) => h01(i, 71))), 1));
  const ledMat = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOn: { value: 0 }, uPx: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime, uPx;
      varying float vSeed;
      varying float vBlink;
      void main() {
        vSeed = aSeed;
        float r = fract(aSeed * 7.31);
        float beat = floor(uTime * (1.2 + 3.0 * r) + aSeed * 11.0);
        vBlink = r < 0.55 ? 1.0 : step(0.35, fract(sin(beat * 12.9898 + aSeed * 78.233) * 43758.5453));
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uPx * 0.012 / max(-mv.z, 0.05), 1.5, 9.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOn;
      varying float vSeed;
      varying float vBlink;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = (1.0 - smoothstep(0.35, 1.0, d)) * vBlink * uOn;
        vec3 c = vSeed < 0.72 ? vec3(0.35, 1.0, 0.55) : vSeed < 0.88 ? vec3(1.0, 0.7, 0.25) : vec3(0.35, 0.65, 1.0);
        gl_FragColor = vec4(c * a * 1.6, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const ledPts = new Points(ledGeo, ledMat);
  ledPts.frustumCulled = false;
  root.add(ledPts);
  // The server room's glass: a faint sheen (the room seen clearly through it).
  const glassMat = new MeshBasicMaterial({ color: new Color(0.55, 0.65, 0.75), transparent: true, opacity: 0.05, depthWrite: false, side: DoubleSide });
  const glassMesh = new Mesh(new PlaneGeometry(cair.glass.w, cair.glass.h), glassMat);
  glassMesh.position.copy(cair.glass.c);
  glassMesh.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(cair.glass.x, new Vector3(0, 1, 0), new Vector3().crossVectors(cair.glass.x, new Vector3(0, 1, 0))));
  root.add(glassMesh);
  // The roll-up banner's print (plain type, maroon and grey; no logo): CAIR and the centre's line.
  const bannerCv = document.createElement('canvas');
  bannerCv.width = 512;
  bannerCv.height = Math.round((512 * cair.banner.h) / cair.banner.w);
  {
    const c = bannerCv.getContext('2d')!;
    const W = bannerCv.width;
    const Hb = bannerCv.height;
    c.fillStyle = '#e4e2de';
    c.fillRect(0, 0, W, Hb);
    c.fillStyle = '#7a1f2b';
    c.fillRect(0, 0, W, 26);
    c.fillRect(0, Hb - 210, W, 210);
    c.fillStyle = '#7a1f2b';
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.font = '700 168px system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
    c.fillText('CAIR', W / 2, 330);
    c.fillStyle = '#5b5e63';
    c.fillRect(W * 0.3, 372, W * 0.4, 5);
    c.font = '500 40px system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
    ['High-performance', 'research computing', 'centre'].forEach((l, i) => c.fillText(l, W / 2, 450 + i * 52));
  }
  const rollTex = new CanvasTexture(bannerCv);
  rollTex.colorSpace = SRGBColorSpace;
  rollTex.anisotropy = 8;
  const bannerPrintMat = new ShaderMaterial({
    uniforms: { uTex: { value: rollTex }, uOn: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uOn;
      varying vec2 vUv;
      void main() {
        // (Printed, lit by the office's ceiling: darker towards its foot.)
        vec3 col = texture2D(uTex, vUv).rgb * mix(0.22, 0.4, vUv.y) * uOn;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: DoubleSide,
    toneMapped: false,
  });
  const bannerPrint = new Mesh(new PlaneGeometry(cair.banner.w, cair.banner.h), bannerPrintMat);
  bannerPrint.position.copy(cair.banner.c);
  bannerPrint.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(cair.banner.x, new Vector3(0, 1, 0), cair.banner.n));
  root.add(bannerPrint);
  // The mug's steam: a few soft puffs rising, widening and fading, looping (late layer, additive; still under reduced
  // motion).
  const STEAM = { n: 7, rise: 0.22, period: 3.4 } as const;
  const steamGeo = new BufferGeometry();
  {
    const CORN = [-1, -1, 1, -1, 1, 1, -1, 1];
    const pos: number[] = [];
    const corner: number[] = [];
    const seed: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < STEAM.n; i++) {
      for (let k = 0; k < 4; k++) {
        pos.push(cair.mug.x, cair.mug.y, cair.mug.z);
        corner.push(CORN[k * 2]!, CORN[k * 2 + 1]!);
        seed.push(i / STEAM.n + 0.07 * h01(i, 31), h01(i, 32) - 0.5);
      }
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    steamGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    steamGeo.setAttribute('aCorner', new BufferAttribute(new Float32Array(corner), 2));
    steamGeo.setAttribute('aSeed', new BufferAttribute(new Float32Array(seed), 2));
    steamGeo.setIndex(idx);
  }
  const steamMat = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOn: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec2 aCorner;
      attribute vec2 aSeed;
      uniform float uTime;
      varying float vA;
      varying vec2 vQ;
      void main() {
        float ph = fract(uTime / ${STEAM.period.toFixed(1)} + aSeed.x);
        vec3 p = position + vec3(0.0, ph * ${STEAM.rise.toFixed(2)}, 0.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        mv.x += sin(uTime * 0.9 + aSeed.y * 6.28 + ph * 3.0) * 0.012 * ph + aSeed.y * 0.01;
        float r = 0.018 + 0.05 * ph;
        mv.xy += aCorner * r;
        vA = smoothstep(0.0, 0.2, ph) * (1.0 - smoothstep(0.35, 1.0, ph));
        vQ = aCorner;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOn;
      varying float vA;
      varying vec2 vQ;
      void main() {
        float e = exp(-dot(vQ, vQ) * 2.6);
        gl_FragColor = vec4(vec3(0.75, 0.75, 0.72) * 0.07 * e * vA * uOn, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const steam = late(new Mesh(steamGeo, steamMat));
  steam.frustumCulled = false;
  steam.renderOrder = 12;
  root.add(steam);

  if (sl.due()) await sl.pause();
  // ── Snow falling: flakes in a box round the camera, wrapped (late layer, additive, tiny). ──
  const NS = SNOW.n[phone ? 1 : 0];
  const snowGeo = new BufferGeometry();
  {
    // (Each flake's coordinates from a proper PRNG, independent of each other: a multiplicative hash of the index, as
    // h01, steps every axis by the same constant from one flake to the next and lines the flakes up into strings.)
    const rnd = mulberry32(0x5eed1e5);
    const p = new Float32Array(NS * 3);
    const seed = new Float32Array(NS);
    for (let i = 0; i < NS; i++) {
      p[i * 3] = rnd() * SNOW.box[0];
      p[i * 3 + 1] = rnd() * SNOW.box[1];
      p[i * 3 + 2] = rnd() * SNOW.box[2];
      seed[i] = rnd();
    }
    snowGeo.setAttribute('position', new BufferAttribute(p, 3));
    snowGeo.setAttribute('aSeed', new BufferAttribute(seed, 1));
  }
  const snowMat = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uCam: { value: new Vector3() }, uPx: { value: 1 }, uH: { value: 800 }, uOn: { value: 0 }, uAmount: { value: 0 }, uWire: shared.uWire },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime, uPx, uH, uAmount;
      uniform vec3 uCam;
      varying float vA;
      void main() {
        vec3 box = vec3(${SNOW.box.map((x) => x.toFixed(1)).join(', ')});
        float fall = 0.7 + 0.5 * aSeed;
        vec3 p = position + vec3(sin(uTime * 0.4 + aSeed * 30.0) * 0.6 + uTime * 0.25, -uTime * fall, cos(uTime * 0.33 + aSeed * 17.0) * 0.5);
        p = mod(p - uCam + box * 0.5, box) - box * 0.5 + uCam;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = max(0.5, -mv.z);
        vA = smoothstep(0.6, 2.5, d) * (1.0 - smoothstep(10.0, 18.0, d));
        // How much is falling (uAmount, 0..1): each flake has its own threshold, so the snow thickens and thins a few
        // flakes at a time rather than all of it brightening at once.
        float key = fract(aSeed * 7.31 + 0.13);
        vA *= clamp((uAmount * 1.06 - key) / 0.06, 0.0, 1.0);
        gl_PointSize = clamp(0.045 * projectionMatrix[1][1] * uH * 0.5 / d, 1.0 * uPx, 4.0 * uPx);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOn;
      uniform vec3 uWire;
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r = dot(q, q);
        if (r > 1.0) discard;
        gl_FragColor = vec4(mix(uWire, vec3(0.9), 0.5) * 0.32 * vA * uOn * (1.0 - r), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const snow = late(new Points(snowGeo, snowMat));
  snow.frustumCulled = false;
  snow.renderOrder = 13;
  root.add(snow);

  if (sl.due()) await sl.pause();
  // ── Life: students walking both ways on the walk and the paths (some with backpacks), groups talking on the plaza and
  // at the University Centre's door, people at the picnic tables. Dim, unlit; capped on phones. ──
  const nW = LIFE.walkers[phone ? 1 : 0];
  const nS = LIFE.standing[phone ? 1 : 0];
  const nT = LIFE.seated[phone ? 1 : 0];
  const FIGS = nW + nS + nT;
  const figs = createFigures(shared, FIGS, { edge: 0.32, rim: 0.3, fade: FIG_FADE });
  root.add(figs.fill, figs.edges);
  /** The ground a figure stands on: the deck, the steps, or the terrain. */
  const stand = (x: number, z: number) => {
    if (onPlaza(x, z)) return PY;
    const along = (x - sFoot.x) * stairDir.x + (z - sFoot.z) * stairDir.z;
    const across = Math.abs((x - sFoot.x) * stairSide.x + (z - sFoot.z) * stairSide.z);
    if (across < STAIR_W / 2 && along > 0 && along < stairRun) return footY + Math.ceil((along / stairRun) * RISERS) * ((PY - footY) / RISERS);
    return g(x, z);
  };
  interface Route {
    pts: Vector3[];
    cum: number[];
    L: number;
  }
  const routeOf = (pts: Vector3[]): Route => {
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1]! + pts[k]!.distanceTo(pts[k - 1]!));
    return { pts, cum, L: cum.at(-1)! };
  };
  const at = (r: Route, d: number, out: Vector3, dir: Vector3) => {
    const x = MathUtils.clamp(d, 0, r.L);
    let k = 1;
    while (k < r.cum.length - 1 && r.cum[k]! < x) k++;
    const a = r.pts[k - 1]!;
    const b = r.pts[k]!;
    out.copy(a).lerp(b, (x - r.cum[k - 1]!) / Math.max(1e-6, r.cum[k]! - r.cum[k - 1]!));
    dir.copy(b).sub(a).setY(0).normalize();
  };
  // Routes: the walk itself (people pass the camera both ways), across the plaza, round the library's corner.
  const walkRoute = routeOf(MEMORIAL.walk.map((p) => wv(p[0], 0, p[1])));
  const plazaRoutes = [
    [
      [-6, 5],
      [6, -8],
      [16, -19],
      [26, -26],
    ],
    [
      [36, 4],
      [22, -5],
      [8, -14],
      [-3, -22],
    ],
    [
      [42, -40],
      [30, -30],
      [12, -4],
      [8, 2],
    ],
  ].map((r) => routeOf(r.map(([x, z]) => wv(x!, 0, z!))));
  const pathRoutes = pathLines.slice(1).filter((l) => l.length >= 2).slice(0, 6).map(routeOf);
  const routes = [walkRoute, walkRoute, ...plazaRoutes, ...pathRoutes];
  const walkers = Array.from({ length: nW }, (_, i) => ({
    r: routes[i % routes.length]!,
    s0: h01(i, 11),
    speed: 1.15 + 0.4 * h01(i, 12),
    dir: h01(i, 13) < 0.5 ? 1 : -1,
    lane: (h01(i, 14) - 0.5) * 1.4,
    pack: h01(i, 15) < 0.55 ? 1 : 0,
    size: 0.92 + 0.14 * h01(i, 16),
  }));
  // Groups standing: on the plaza (near the tables and the tower), by the University Centre's front (one along it, clear
  // of the CAIR detour), at its door.
  const groupAt = [wv(12, 0, -2), wv(28, 0, -20), wv(-2, 0, -12), door.clone().addScaledVector(fN, 2.0).addScaledVector(fDir, -12.9), door.clone().addScaledVector(fN, 3.6).addScaledVector(fDir, 4.5)];
  const standing: { p: Vector3; yaw: number; phase: number; pack: number }[] = [];
  for (let i = 0; standing.length < nS; i++) {
    const c = groupAt[i % groupAt.length]!;
    const k = standing.length;
    const a = h01(k, 21) * Math.PI * 2;
    const p = c.clone().add(new Vector3(Math.cos(a) * 0.85, 0, Math.sin(a) * 0.85));
    p.y = stand(p.x, p.z);
    standing.push({ p, yaw: Math.atan2(c.x - p.x, c.z - p.z) + (h01(k, 22) - 0.5) * 0.6, phase: h01(k, 23) * 6, pack: h01(k, 24) < 0.4 ? 1 : 0 });
  }
  const seated: { p: Vector3; yaw: number }[] = [];
  for (let i = 0; seated.length < nT && i < tables.length * 2; i++) {
    const c = tables[(i * 3) % tables.length]!;
    const yaw = h01((i * 3) % tables.length, 3) * Math.PI;
    const ux = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const uz = new Vector3(-ux.z, 0, ux.x);
    const s = i % 2 ? 1 : -1;
    const p = c.clone().addScaledVector(uz, s * 0.72).addScaledVector(ux, (h01(i, 31) - 0.5) * 1.0).setY(PY - 0.42);
    seated.push({ p, yaw: Math.atan2(-uz.x * s, -uz.z * s) });
  }

  /** Where the eye looks while it stands at the study's window: you, between the face and the chest. */
  const studyAim = study.O.clone().setY(study.floor + 1.0);

  if (sl.due()) await sl.pause();
  // ── You (you.ts), at the study's desk. ──
  const you = createYou(shared, warm);
  you.root.position.copy(study.O);
  you.root.rotation.y = study.yaw;
  root.add(you.root);

  if (sl.due()) await sl.pause();
  // ── The stations (route.ts stations): their moments (scrubbed by scroll between their cues; phones may use their own
  // cues), their labels (the experience yaml's dates: JourneyStage's data-memorial), and the box each puts on the page
  // for its button. ──
  const memStop = ROUTE.find((r) => r.id === 'memorial-university');
  const STATIONS: readonly Station[] = (memStop?.kind === 'stop' && memStop.stations) || [];
  const marks: { id: string; which: string; date: string; label: string }[] = JSON.parse(document.querySelector<HTMLElement>('.stage')?.dataset.memorial ?? '[]');
  const labelOf = (s: Station) => {
    const m = marks.find((x) => x.id === s.content && x.which === s.which);
    return m ? `${m.date} · ${m.label}` : '';
  };
  for (const id of ['study', 'grad', 'aws', 'cair']) if (!STATIONS.some((x) => x.id === id)) throw new Error(`memorial: route.ts has no station '${id}'`);
  const rigs = STATIONS.map((st, i) => ({ st, i }));
  /** A station's moment at journey position u: 0 before its first cue, 1 from its second, the scroll's share between. */
  const momentOf = (id: string, f: { u: number; entry: { cues: Record<string, number> } }, phone: boolean) => {
    const st = STATIONS.find((x) => x.id === id)!;
    const [a, b] = phone ? st.cues.phone : st.cues.desktop;
    const ca = f.entry.cues[a];
    const cb = f.entry.cues[b];
    if (ca === undefined || cb === undefined) throw new Error(`memorial: route.ts has no cue '${ca === undefined ? a : b}'`);
    return MathUtils.clamp((f.u - ca) / (cb - ca), 0, 1);
  };
  const LABELS = STATIONS.map(labelOf);
  const tags = new TagLayer(shared, STATIONS.length, LABELS.map((l) => l || ' '));
  for (const m of tags.meshes) root.add(m);
  /** Tags: the active station's label full-strength accent; a station done at DONE. */
  const DONE = 0.5;
  /** A station tag's lock and typing, scrubbed by scroll: seconds of its animation per vh past its cue. */
  const TAG_S = 0.25;

  if (sl.due()) await sl.pause();
  // ── State. ──
  const keep = new Set<number>();
  for (const r of data.buildings) {
    const x = r[3]! / 10;
    const z = r[4]! / 10;
    if (Math.hypot(x - T0.x, z - T0.z) < KEEP) keep.add(r[0]!);
  }
  const hidden = new Set<number>([MEMORIAL.libraryCity]);
  const st = { staged: false, on: 0, switchAt: 0, terms: false };
  // (Where the night ends for the terrain's wire: the night sky's end, when it is built; else 120 vh into the end move.)
  const nightOut = ctx.timeline.entries.find((x) => x.entry.id === 'night-sky')?.end ?? ctx.timeline.entries.find((x) => x.entry.id === 'memorial-university')!.end + 120;
  const look = new Vector3();
  const v = new Vector3();
  const dir = new Vector3();
  const cam3 = new Vector3();
  const tgt3 = new Vector3();
  const lit = new Map<number, { lit: number; gain: number }>();
  const nearIds = data.buildings.filter((r) => keep.has(r[0]!) && !hidden.has(r[0]!)).map((r) => r[0]!);
  // The University Centre is staged brighter than the city's base; the switcher steps round that, not the base (round
  // the base, picking it dropped a whole facade of lit panes at once, and evicting it lit them all again: the flicker).
  const UC_LIGHTS = { lit: 0.55, gain: 0.55 };
  const ownLights = (id: number) => (id === MEMORIAL.osm.universityCentre ? UC_LIGHTS : baseLights(id));

  // On screen, the campus's state is asserted every frame (whatever another stop or a jump left in the shared layer);
  // off, it is undone once.
  const stage = (on: boolean) => {
    if (!on && !st.staged) return;
    st.staged = on;
    if (on) {
      layer.setFlags((id) => keep.has(id), { recede: false });
      layer.setFlags((id) => hidden.has(id), { hidden: true });
      layer.setWindows((id) => id === MEMORIAL.osm.universityCentre, UC_LIGHTS);
      for (const [id, l] of lit) layer.setWindows((x) => x === id, l);
      // The University Centre cut open on the CAIR hall and its light well.
      const u = layer.material.uniforms;
      (u.uCutC!.value as Vector3).copy(cair.cutA.c);
      (u.uCutH!.value as Vector3).copy(cair.cutA.h);
      (u.uCut2C!.value as Vector3).copy(cair.cutB.c);
      (u.uCut2H!.value as Vector3).copy(cair.cutB.h);
      (u.uCutA!.value as Vector3).copy(fDir);
      (u.uCutB!.value as Vector3).copy(fN);
    } else {
      (layer.material.uniforms.uCutH!.value as Vector3).set(0, 0, 0);
      (layer.material.uniforms.uCut2H!.value as Vector3).set(0, 0, 0);
      layer.setFlags(() => true, { recede: true });
      layer.setFlags((id) => hidden.has(id), { hidden: false });
      layer.setWindows(() => true, baseLights);
    }
  };

  if (sl.due()) await sl.pause();
  // ── The walk (first person): route.ts MEM_PACE, eye level over the ground, the steps and the deck. ──
  const sTopM = (() => {
    let c = 0;
    for (let k = 1; k <= MEMORIAL.at.top; k++) c += Math.hypot(MEMORIAL.walk[k]![0] - MEMORIAL.walk[k - 1]![0], MEMORIAL.walk[k]![1] - MEMORIAL.walk[k - 1]![1]);
    return c;
  })();
  const sFootM = sTopM - Math.hypot(top[0] - foot[0], top[1] - foot[1]) - Math.hypot(MEMORIAL.walk[MEMORIAL.at.top - 1]![0] - foot[0], MEMORIAL.walk[MEMORIAL.at.top - 1]![1] - foot[1]) + Math.hypot(top[0] - MEMORIAL.walk[MEMORIAL.at.top - 1]![0], top[1] - MEMORIAL.walk[MEMORIAL.at.top - 1]![1]);
  /** The walk's ground (m above the sea) at arc length s: the terrain, then up the steps, then the deck. */
  const groundAtS = (s: number, x: number, z: number) => {
    if (s >= sTopM) return PY;
    if (s > sFootM) return MathUtils.lerp(footY, PY, (s - sFootM) / (sTopM - sFootM));
    return g(x, z);
  };
  /**
   * The eye at σ along its path (route.ts memEyeAt: the walk, with the library station's detour): the walk's corners
   * rounded by an average along it, as before; on the detour and within the average's reach of it, the curve itself
   * (smooth already; there the walk is straight, so the two agree).
   */
  const eyeAt = (sig: number, out: Vector3) => {
    const e = memEyeAt(sig);
    out.set(T0.x + e.x, 0, T0.z + e.z);
    // Off the detour the walk's corners rounded (an average along it); blended in over 1.8–3.6 m from the detour, so
    // a corner near where it leaves or rejoins the walk never makes a step.
    const round = memNearDetour(sig, 1.8) ? 0 : memNearDetour(sig, 3.6) ? 0.5 : 1;
    if (round > 0) {
      let d = 3.6;
      if (round < 1) for (d = 1.8; d < 3.6 && memNearDetour(sig, d); d += 0.05);
      const w = round === 1 ? 1 : smooth(1.8, 3.6, d);
      let ax = 0;
      let az = 0;
      const n = 5;
      for (let i = 0; i < n; i++) {
        const q = memEyeAt(sig + (i - 2) * 0.9);
        ax += q.x;
        az += q.z;
      }
      out.x = MathUtils.lerp(out.x, T0.x + ax / n, w);
      out.z = MathUtils.lerp(out.z, T0.z + az / n, w);
    }
    out.y = groundAtS(e.s, out.x, out.z) + MEMORIAL.eye;
    return out;
  };
  const towerAim = wv(0, PY + 19, 0);
  /** The CAIR lean back: where the eye leans back to (over the floor's height: set in camera()), and the way the gaze
   * lifts (up the light well, tipped towards the desk's side). */
  const leanAt = wv(MEM_CAIR_AT.lean[0], 0, MEM_CAIR_AT.lean[1]);
  const leanUp = cair.fz.clone().multiplyScalar(1).setY(1.4).normalize();
  /** How far right of the way the eye comes up behind you (m: over your right shoulder). */
  const CAIR_SIDE = 0.3;
  const sqPos = new Vector3();
  const sqDir = cair.sN.clone().negate();
  /** The seated view's fit from the eye at p: the direction to the screen's middle as the frame sees it, and the
   * vertical fov (degrees) at which the screen fills 76% of the frame's height (or 82% of its width, if that binds),
   * leaving room over its top-left corner for its tag's label (tags.ts hides one within EDGE of the frame). */
  const screenFit = (() => {
    const fw = new Vector3();
    const rt = new Vector3();
    const up = new Vector3();
    const q = new Vector3();
    return (p: Vector3, aspect: number) => {
      fw.copy(cair.screenC).sub(p).normalize();
      for (let it = 0; it < 2; it++) {
        rt.crossVectors(fw, new Vector3(0, 1, 0)).normalize();
        up.crossVectors(rt, fw);
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const c of cair.box) {
          q.copy(c).sub(p);
          const z = q.dot(fw);
          x0 = Math.min(x0, q.dot(rt) / z);
          x1 = Math.max(x1, q.dot(rt) / z);
          y0 = Math.min(y0, q.dot(up) / z);
          y1 = Math.max(y1, q.dot(up) / z);
        }
        const mx = (x0 + x1) / 2;
        const my = (y0 + y1) / 2;
        if (it === 1) {
          // (Portrait screens: JourneyScene widens the lens by kk (the lab's rule), so the fit asks for that much less.)
          const kk = aspect < 1.6 ? 1.6 / Math.max(aspect, 0.78) : 1;
          const tv = Math.max((y1 - y0) / 2 / 0.76, (x1 - x0) / 2 / 0.82 / aspect) / kk;
          return { dir: fw.clone(), fov: (2 * Math.atan(tv) * 180) / Math.PI };
        }
        fw.addScaledVector(rt, mx).addScaledVector(up, my).normalize();
      }
      return { dir: fw.clone(), fov: 40 };
    };
  })();
  /** Graduation's gaze: between the clock and the shield. */
  const gradAim = wv(0, PY + (CLOCK.y + SHIELD.y) / 2, 0);
  let arrive: { aspect: number; pos: Vector3; target: Vector3 } | null = null;
  const pickOff = 31;
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  const picks = [
    { c: TC.clone().setY(PY + S.h / 2), w: S.w, h: S.h, d: S.d },
    { c: P(La / 2, Lb / 2, (G0 + TOP) / 2), w: La * 0.8, h: TOP - G0, d: Lb * 0.8 },
  ].map(({ c, w, h, d }) => {
    const m = new Mesh(pickGeo, pickMat);
    m.position.copy(c);
    m.scale.set(w, h, d);
    root.add(m);
    return m;
  });

  return {
    root,
    picks,
    camera(f0, cam) {
      const e = f0.entry;
      if (f0.u < e.dwellStart || f0.u > e.end) return;
      const pc = f0.camera as PerspectiveCamera;
      // (Scroll-driven: the camera is exactly the scroll's, never held for a moment.)
      const f = f0;
      const vh = f.u - e.dwellStart;
      // Held on the sign under the teaser: the route's spline (a slow drift on). Then the walk, blending in from there.
      if (vh >= MEM_CLEAR) {
        if (!arrive || arrive.aspect !== pc.aspect) {
          const A = ctx.shotAt(e.dwellStart + MEM_CLEAR, pc.aspect < 0.9);
          arrive = { aspect: pc.aspect, pos: A.pos.clone(), target: A.target.clone() };
        }
        // σ: along the eye's path (the walk with the study's detour); vb: the walk's own timeline (MEM_SHIFT vh earlier
        // after the detour), which every vh below is written in.
        const sig = memEyeSigma(vh);
        const vb = memBaseVh(vh);
        const s = memEyeAt(sig).s;
        const s0 = memEyeSigma(MEM_CLEAR);
        eyeAt(sig, cam3);
        // The fitted arrival's offset from the walk fades over its first 14 m.
        eyeAt(s0, v);
        const off = arrive.pos.clone().sub(v);
        cam3.addScaledVector(off, 1 - smooth(s0, s0 + 14, sig));
        // Looking on along the path, 9 m ahead (past the CAIR hold, on along the way it arrives); up at the tower from the
        // foot of the steps.
        if (sig + 9 <= MEM_EYE_LENGTH) eyeAt(sig + 9, tgt3);
        else {
          eyeAt(MEM_EYE_LENGTH, tgt3);
          eyeAt(MEM_EYE_LENGTH - 0.5, v);
          tgt3.addScaledVector(tgt3.clone().sub(v).setY(0).normalize(), sig + 9 - MEM_EYE_LENGTH);
        }
        const up = smooth(152, 168, vb) * (1 - smooth(182, 198, vb));
        tgt3.lerp(towerAim, up * 0.32);
        // Graduation (station 'grad'): as the walk climbs the steps the gaze rises to the clock and the shield (and with
        // the beam), and levels out again onto the plaza at the top (turned evenly, eased both ways).
        const cg = e.cues;
        // (Cues are journey positions: f.u, not the dwell's vh.)
        // (On the climb up the steps: rising as it climbs from the foot to `grad`, held through graduation, levelling
        // out onto the plaza and the arch by the top. The walk never stops.)
        const wg = smooth(cg.foot! - 4, cg.grad!, f.u) * (1 - smooth(cg.gradDone!, cg.top! + 2, f.u));
        const phoneCam = pc.aspect < 0.9;
        if (wg > 0) {
          const len = tgt3.distanceTo(cam3);
          const dWalk = tgt3.clone().sub(cam3).normalize();
          const dUp = gradAim.clone().sub(cam3).normalize();
          // As the beam rises the gaze rises with it, to the middle (in angle) of the shield's foot and the beam's top:
          // the shield, the clock and the whole beam in frame.
          const lift = gradOf(momentOf('grad', f, phoneCam)).lift;
          if (lift > 0) {
            const dist = Math.hypot(TC.x - cam3.x, TC.z - cam3.z);
            const eB = Math.atan2(PY + SHIELD.y - SHIELD.h / 2 - 0.8 - cam3.y, dist);
            const eT = Math.atan2(PY + S.h + BEAM.h - cam3.y, dist);
            const hi = TC.clone().setY(cam3.y + dist * Math.tan((eB + eT) / 2)).sub(cam3).normalize();
            turnTowards(dUp, hi, lift);
          }
          tgt3.copy(cam3).addScaledVector(turnTowards(dWalk, dUp, wg), len);
        }
        // (Over 14 vh: the walk to the detour is 1.6× as fast as it was since round 3's pacing, 22 before.)
        const k = smooth(MEM_CLEAR, MEM_CLEAR + 14, vh);
        const from = arrive.target.clone().sub(arrive.pos).add(cam3);
        tgt3.lerp(from, 1 - k);
        // The study's window (route.ts MEM_DETOUR): the eyes turn onto you as the detour slows towards the glass, stay
        // there through the moment and the first part of the pull-back (backing away, still facing you), and turn onto
        // the walkway as it curves onto it (eased both ways, turned evenly: turnTowards).
        const pullEnd = e.cues.spin! - e.dwellStart;
        const ws = smooth(MEM_DETOUR.study - 8, MEM_DETOUR.study, vh) * (1 - smooth(MEM_DETOUR.studyDone + 0.45 * (pullEnd - MEM_DETOUR.studyDone), pullEnd + 4, vh));
        if (ws > 0) {
          const len = tgt3.distanceTo(cam3);
          const dPath = tgt3.clone().sub(cam3).normalize();
          const dYou = studyAim.clone().sub(cam3).normalize();
          tgt3.copy(cam3).addScaledVector(turnTowards(dPath, dYou, ws), len);
        }
        // The CAIR station (route.ts MEM_CAIR), first person: through the University Centre's door onto the hall's floor
        // (stepping up to it at the threshold where it stands higher), the eye lowering to seated over the way's last
        // `sit` vh as it stops at the desk, the gaze turning down onto the laptop's screen; seated, on the screen; then
        // the lean back (`cairDone` to the dwell's end): back a little and up, the gaze lifting to the light well. The
        // near plane comes in with the desk (hands and keys at arm's length).
        const C = MEM_CAIR;
        const vSeat = MEM_CAIR_AT.seated;
        let sit = 0;
        if (vh > MEM_CAIR_AT.door - 3) {
          const inside = smooth(MEM_CAIR_AT.door - 0.5, MEM_CAIR_AT.door + 1.5, vh);
          sit = smooth(vSeat - C.sit, vSeat, vh);
          const lean = smooth(e.cues.cairDone!, e.end, f.u);
          const floorY = MathUtils.lerp(PY, cair.F, inside);
          if (lean > 0) cam3.copy(cair.eye).lerp(leanAt, lean);
          // Coming up behind you: over your right shoulder (`side`, back onto the way by 0.25 m from your eyes) and above
          // your head until the last metre, then down into your eyes (your own height as you.ts poses you: cair.eye),
          // you dissolving as it goes in (update()).
          const dh = Math.hypot(cam3.x - cair.eye.x, cam3.z - cair.eye.z);
          const down = lean > 0 ? 1 : 1 - smooth(0.04, 1.0, dh);
          const side = (1 - lean) * smooth(0.25, 0.95, dh) * (1 - smooth(1.9, 3.2, dh));
          cam3.addScaledVector(cair.fx, CAIR_SIDE * side);
          cam3.y = floorY + MathUtils.lerp(MEMORIAL.eye, cair.eye.y - cair.F, down) + (C.eyeLean - (cair.eye.y - cair.F)) * lean;
          const len = Math.max(2, tgt3.distanceTo(cam3));
          const dPath = tgt3.clone().sub(cam3).normalize();
          const dScreen = cair.screenC.clone().sub(cam3).normalize();
          // (The way in's last 14 vh: it is 53 vh since round 3's pacing, 86 before, when this was 22.)
          const toScreen = smooth(vSeat - 14, vSeat - 1, vh);
          // Seated, the gaze on the screen's middle as the frame sees it (the middle of its corners' angular extent),
          // and the lens fitted so the screen fills the frame (76% of its height, or 82% of its width on phones).
          const fit = screenFit(cam3, pc.aspect);
          // Seated (`square`): on the screen's normal through its centre, at the eye's distance, looking straight along it
          // (zero roll: the screen's edges are level), so the screen is an exact rectangle in the frame's middle.
          const square = smooth(vSeat - 3, vSeat, vh) * (1 - lean);
          if (square > 0) cam3.lerp(sqPos.copy(cair.screenC).addScaledVector(cair.sN, cair.screenC.distanceTo(cair.eye)), square);
          const d = turnTowards(dPath, toScreen >= 1 ? fit.dir : dScreen, toScreen);
          // (Turning onto the screen: aim at the fitted middle once the turn is nearly done.)
          if (toScreen > 0 && toScreen < 1) turnTowards(d, fit.dir, smooth(0.6, 1, toScreen));
          if (square > 0) turnTowards(d, sqDir, square);
          cam.still = Math.max(cam.still ?? 0, smooth(vSeat - 6, vSeat, vh) * (1 - lean));
          if (lean > 0) turnTowards(d, leanUp, lean);
          // (Seated, the target is the screen itself: JourneyScene's pointer parallax scales with the distance to it,
          // which at this long a lens would swing the screen across the frame.)
          const look = MathUtils.lerp(len, cam3.distanceTo(cair.screenC), smooth(vSeat - 6, vSeat, vh) * (1 - lean));
          tgt3.copy(cam3).addScaledVector(d, look);
          const zoom = smooth(vSeat - 9, vSeat, vh) * (1 - smooth(e.cues.cairDone!, e.end, f.u));
          cam.fov = MathUtils.lerp(cam.fov, fit.fov, zoom);
          let dmin = cair.headC.distanceTo(cam3) - 0.16;
          for (const q of cair.near) dmin = Math.min(dmin, q.distanceTo(cam3));
          cam.near = MathUtils.clamp((dmin - 0.25) * 0.8, 0.05, 1);
        }
        // Into the end move's first key over the last two vh (the spline takes over after the dwell: the end move rises
        // up the light well).
        const out = smooth(MEM_DWELL_LENGTH - 2, MEM_DWELL_LENGTH, vh);
        cam.pos.copy(cam3).lerp(cam.pos, out);
        cam.target.copy(tgt3).lerp(cam.target, out);
        look.copy(cam.target);
        // A slight natural sway and a step's bob while walking (never along the view).
        if (!f.reduced) {
          const fwd = cam.target.clone().sub(cam.pos).setY(0).normalize();
          const right = new Vector3(-fwd.z, 0, fwd.x);
          const t = f.time;
          const walking = smooth(MEM_CLEAR, MEM_CLEAR + 8, vh) * (1 - out) * (1 - sit);
          cam.pos.addScaledVector(right, SWAY.side * Math.sin(t * 0.6) * walking);
          cam.pos.y += (SWAY.up * Math.sin(t * 0.45 + 1) + SWAY.bob * Math.sin((s / (STEP * 2)) * Math.PI * 2)) * walking;
          cam.target.addScaledVector(right, SWAY.look * Math.sin(t * 0.5 + 0.5) * walking);
        }
      }
    },
    update(f) {
      const e = f.entry;
      city.frame(f, TC, 3);
      const span = e.dwellStart - e.start;
      // On screen from the approach's start through the end marker: with the campus's city layer (route.ts CITY_REGIONS,
      // from the same point), while the camera is still down in George Street and none of it is in view. (Switching on
      // part-way, the tower, the library and the lamps appeared at once a kilometre out; the night's light still comes
      // up with st.on.)
      const near = f.u >= e.start - 1 && f.u < e.end + 400;
      stage(near);
      st.on = smooth(e.start + span * 0.4, e.dwellStart - 20, f.u);
      const rc = layer.material.uniforms.uRecede as { value: number };
      rc.value = Math.max(rc.value, RECEDE * st.on);
      (layer.material.uniforms.uKeepDim as { value: number }).value = KEEP_DIM * st.on;
      if (f.u >= e.start && f.u < e.end) layer.material.uniforms.uNear!.value = 0;
      // The ground at night: the terrain's wire thins to a fine trace round the campus, and stays thin under the night
      // sky that follows (until 100 vh past its end, beyond the temporary end's hold).
      ctx.terrain.land.uniforms.uLineWidth!.value = MathUtils.lerp(LAND_WIRE, LAND_WIRE_NIGHT, st.on * (1 - smooth(nightOut, nightOut + 100, f.u)));
      root.visible = near;
      if (!near) return;
      const motion = !f.reduced;
      const time = f.time;
      const cam = f.camera as PerspectiveCamera;
      const res = shared.uResolution.value;
      mainMat.uniforms.uNight!.value = st.on;
      mainMat.uniforms.uCTime!.value = motion ? time : 0;
      for (let k = 0; k < TERRACE.rows; k++) rowLit[k] = ROW_LIT;
      signMat.uniforms.uLight!.value = 0.25 + 0.75 * st.on;
      libTextMat.uniforms.uLight!.value = 0.2 + 0.6 * st.on;
      glowMat.uniforms.uOn!.value = st.on;
      glowMat.uniforms.uPx!.value = f.pixelRatio;
      glowMat.uniforms.uH!.value = res.y;
      glowMat.uniforms.uW!.value = res.x;
      // The clock: St. John's time (the hands still under reduced motion: set once a minute).
      const now = new Date(Date.now());
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/St_Johns', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(now);
      const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 12;
      const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0) + (motion ? now.getSeconds() / 60 : 0);
      faceMat.uniforms.uMin!.value = (mm / 60) * Math.PI * 2;
      faceMat.uniforms.uHour!.value = ((hh + mm / 60) / 12) * Math.PI * 2;
      faceMat.uniforms.uOn!.value = 0.35 + 0.65 * st.on;
      faceMat.uniforms.uShield!.value = 0.5;
      // Snow.
      snowMat.uniforms.uTime!.value = motion ? time : 0;
      (snowMat.uniforms.uCam!.value as Vector3).copy(cam.position);
      snowMat.uniforms.uPx!.value = f.pixelRatio;
      snowMat.uniforms.uH!.value = res.y;
      snowMat.uniforms.uOn!.value = near ? 1 : 0;
      snowMat.uniforms.uAmount!.value = snowAmount(f.u, e) * snowSeason(f.u, e);
      // A few of the campus's windows switch on and off now and then: one building's lit fraction steps a little
      // round its own (a few panes; the window shader lights panes by threshold), its brightness its own. (Not the whole
      // building at once: a facade flipping between lit and dark read as a black box appearing.)
      if (motion && time > st.switchAt && nearIds.length) {
        st.switchAt = time + 2.5 + 4 * Math.random();
        const id = nearIds[Math.floor(Math.random() * nearIds.length)]!;
        const base = ownLights(id);
        const cur = lit.get(id)?.lit ?? base.lit;
        const next = MathUtils.clamp(cur + (Math.random() < 0.5 ? -1 : 1) * (0.03 + 0.04 * Math.random()), Math.max(0, base.lit - 0.08), base.lit + 0.1);
        lit.set(id, { lit: next, gain: base.gain });
        if (lit.size > 12) {
          const old = lit.keys().next().value!;
          lit.delete(old);
          layer.setWindows((x) => x === old, ownLights(old));
        }
      }
      // The city's kept buildings take their colour where the lamps' light lands on them.
      const pu = layer.material.uniforms;
      const PL = pu.uPaintL!.value as Vector4[];
      pools.slice(0, PAINT_MAX).forEach(([p, r], i) => PL[i]!.set(p.x, p.y, p.z, r));
      pu.uPaintN!.value = Math.min(PAINT_MAX, pools.length);
      pu.uPaintOn!.value = st.on;

      // ── Life. ──
      let k = 0;
      for (let i = 0; i < nW; i++, k++) {
        const w = walkers[i]!;
        const d = (((w.s0 * w.r.L + (motion ? time : 7) * w.speed * w.dir) % w.r.L) + w.r.L) % w.r.L;
        at(w.r, d, v, dir);
        if (w.dir < 0) dir.negate();
        v.addScaledVector(new Vector3(-dir.z, 0, dir.x), w.lane);
        v.y = stand(v.x, v.z);
        // (Nobody walks through or right beside the lens, where a figure would fill the frame in black: within
        // FIG_FADE they dissolve, gone by its near end; the figures' shader, so never a pop.)
        figs.place(k, v, Math.atan2(dir.x, dir.z), motion ? (d / STEP) * Math.PI * w.dir : 0, w.size, 0, 0, w.pack);
      }
      for (let i = 0; i < nS; i++, k++) {
        const s = standing[i]!;
        figs.place(k, s.p, s.yaw + (motion ? Math.sin(time * 0.4 + s.phase) * 0.15 : 0), motion ? time * 0.9 + s.phase : 0, 0.95, 0, 0.6, s.pack);
      }
      for (let i = 0; i < nT; i++, k++) {
        const s = seated[i]!;
        figs.place(k, s.p, s.yaw, 0, 0.95, 0, 0.7, 0);
      }
      figs.commit(FIGS, true);

      for (const pk of picks) pk.layers.set(f.active && f.u >= e.dwellStart - 5 ? 0 : pickOff);

      // ── The library station (scrubbed by scroll): the lamp comes on, the label types on, the courses pop up one by one
      // (the page's course pops, StationCards.astro), a page turns; you study the whole time. ──
      const phoneCam = cam.aspect < 0.9;
      const c = e.cues;
      const sp = momentOf('study', f, phoneCam);
      const lampOn = f.reduced ? (sp > 0 ? 1 : 0) : smooth(c.study!, c.lamp!, f.u);
      mainMat.uniforms.uStudy!.value = lampOn;
      (mainMat.uniforms.uStudyL!.value as Vector4).set(study.bulb.x, study.bulb.y, study.bulb.z, 1.5);
      glowMat.uniforms.uStudy!.value = lampOn;
      const playing = motion && sp > 0 && sp < 1;
      you.update(time, { lamp: study.bulb, lampOn, book: study.book, motion, moment: playing ? sp : undefined, screen: study.screen, screenOn: 0.6 + 0.4 * st.on });
      cam.updateMatrixWorld();
      const frozen = !motion;

      // ── The tower station (graduation, scrubbed by scroll): the hands spin on the way (slowly, then faster), freeze at
      // the foot of the steps, the face flares warm, the shield glows, the tower floodlit; the hands ease back to real
      // time. Reduced motion: no spin; past the cue, the final state. ──
      const gp = momentOf('grad', f, phoneCam);
      const G = gradOf(f.reduced ? (gp > 0 ? 1 : 0) : gp);
      const y = MathUtils.clamp((f.u - c.spin!) / (c.grad! - c.spin!), 0, 1);
      const spinT = f.reduced ? 0 : GRAD.turns * (0.25 * y + 0.75 * y * y);
      story.minute = f.reduced ? 0 : gp > 0 ? MathUtils.lerp(GRAD.turns, Math.ceil(GRAD.turns), G.back) : spinT;
      story.hour = f.reduced ? 0 : gp > 0 ? MathUtils.lerp(GRAD.turns / 12, Math.ceil(GRAD.turns / 12), G.back) : spinT / 12;
      faceMat.uniforms.uMin!.value += story.minute * Math.PI * 2;
      faceMat.uniforms.uHour!.value += story.hour * Math.PI * 2;
      faceMat.uniforms.uGlow!.value = 0.9 * (1 + 2.6 * G.flare + 0.35 * G.shield);
      faceMat.uniforms.uFaceWarm!.value = G.warm;
      faceMat.uniforms.uShield!.value = 0.5 + 0.5 * G.shield;
      faceMat.uniforms.uShieldGlow!.value = G.shield * (0.75 + 0.5 * G.flare);
      mainMat.uniforms.uTowerLit!.value = G.tower * 0.6;
      // The beam: on, rising (its head climbing), then a slow pulse; it stays.
      beamMat.uniforms.uOn!.value = G.beamOn;
      beamMat.uniforms.uRise!.value = G.rise;
      beamMat.uniforms.uHead!.value = f.reduced ? 0 : G.beamOn * (1 - smooth(0.9, 1, G.rise));
      beamMat.uniforms.uPulse!.value = f.reduced ? 1 : 1 + 0.14 * Math.sin(time * 1.3) * smooth(0.9, 1, G.rise);
      beamMat.uniforms.uResH!.value = res.y;
      beam.visible = G.beamOn > 0;

      // ── The AWS station (scrubbed by scroll): the banner's fabric lights from within, then its text and the badge. ──
      const ap = momentOf('aws', f, phoneCam);
      bannerMat.uniforms.uOn!.value = f.reduced ? (ap > 0 ? 1 : 0) : smooth(0, 0.5, ap);
      bannerMat.uniforms.uText!.value = f.reduced ? (ap > 0 ? 1 : 0) : smooth(0.25, 0.75, ap);
      badgeUni.uOn.value = bannerMat.uniforms.uText!.value as number;
      for (const m of badges) m.visible = badgeUni.uOn.value > 0;

      // ── The CAIR station, first person: the screen (scrubbed by scroll: the counters climbing, the notifications one
      // after another; the typing ambient, time-based), the hands typing, the mug's steam. ──
      const cp = momentOf('cair', f, phoneCam);
      const atDesk = f.u > c.cairDepart! - 2 && f.u < e.end + 40;
      screenMesh.visible = steam.visible = atDesk;
      keysMesh.visible = ledPts.visible = glassMesh.visible = bannerPrint.visible = atDesk;
      // You: whole as the way in comes up behind you, dissolving as the camera reaches your head (from 0.55 m to its
      // back's surface), and gone once it is in your eyes (to the end: it would stand in the leaning-back view).
      const dHead = cam.position.distanceTo(cair.headC);
      const youFade = Math.max(1 - smooth(0.17, 0.55, dHead), smooth(MEM_CAIR_AT.seated - 4, MEM_CAIR_AT.seated - 2, f.u - e.dwellStart));
      youDesk.root.visible = atDesk && youFade < 0.999;
      if (atDesk) {
        const notesAt = f.u - c.notes!;
        const k = f.reduced ? (f.u >= c.notes! ? 1 : 0) : smooth(c.notes!, c.cairDone!, f.u);
        const tests = Math.round(STAT.from + (STAT.to - STAT.from) * k);
        const prs = Math.round(STAT.prs * k);
        const T = MEM_TOASTS;
        const nN = T.events.length;
        // A stack: each notification comes in on top over `fade` from its share's start; every later arrival pushes it
        // down one slot (continuously, as that one slides in); pushed into the third slot it fades out on the way, so
        // at most two show, never two in one place. Reduced motion: the last two, still.
        const arr = T.events.map((_, j) => (f.reduced ? (notesAt >= 0 && j >= nN - 2 ? 1 : 0) : MathUtils.clamp((notesAt - j * T.share) / T.fade, 0, 1)));
        const notes: { a: number; in: number; k: number; slot: number }[] = [];
        for (let j = 0; j < nN; j++) {
          if (arr[j]! <= 0) continue;
          let slot = 0;
          for (let i = j + 1; i < nN; i++) slot += arr[i]!;
          const a = Math.min(1, arr[j]! * 1.4) * (1 - MathUtils.clamp(slot - 1, 0, 1));
          if (a > 0.003) notes.push({ a, in: arr[j]!, k: j, slot });
        }
        // Typing: a character every 1/16 s, a pause at the end of the file, again (reduced motion: the file, still).
        const total = CODE.length;
        const chars = f.reduced ? total : Math.floor((time * 16) % (total + 48));
        const caret = !f.reduced && Math.floor(time * 2) % 2 === 0;
        const key = `${chars}|${caret}|${tests}|${prs}|${notes.map((n) => `${n.k}:${n.a.toFixed(2)}:${n.slot.toFixed(2)}`).join(',')}|${phone}`;
        if (key !== screenKey) {
          screenKey = key;
          drawScreen({ chars, caret, tests, prs, notes, phone, top: f.reduced });
        }
        screenMat.uniforms.uOn!.value = 0.75 + 0.25 * st.on;
        if (youDesk.root.visible) youDesk.update(time, { lamp: cair.bulb, lampOn: 1, book: null, motion, screen: cair.screenC, screenOn: 0.6 + 0.4 * st.on, fade: youFade });
        keysMat.uniforms.uTime!.value = motion ? time : 0;
        keysMat.uniforms.uOn!.value = motion ? 1 : 0;
        ledMat.uniforms.uTime!.value = motion ? time : 0;
        ledMat.uniforms.uOn!.value = 1;
        ledMat.uniforms.uPx!.value = shared.uResolution.value.y / (2 * Math.tan(((cam as PerspectiveCamera).fov * Math.PI) / 360));
        bannerPrintMat.uniforms.uOn!.value = 0.6 + 0.4 * st.on;
        steamMat.uniforms.uTime!.value = motion ? time : 1.4;
        steamMat.uniforms.uOn!.value = 1;
      }

      // ── The stations' tags and their boxes on the page (buttons). ──
      const side = v.copy(cam.position).sub(TC).dot(ax) > 0 ? 1 : -1;
      for (let k = 0; k < 4; k++) gradBox[k]!.copy(gradFace[side > 0 ? 1 : 0]![k]!);
      const stationOf = (id: string) => {
        if (id === 'study') return { pts: study.box, p: sp, start: c.study!, from: MEM_CLEAR, to: c.corner! - e.dwellStart };
        if (id === 'aws') return { pts: bannerPts, p: ap, start: c.aws!, from: c.aws! - e.dwellStart, to: c.arch! + 9 - e.dwellStart };
        if (id === 'cair') return { pts: cair.box, p: cp, start: c.cair!, from: c.cair! - e.dwellStart, to: e.end - e.dwellStart };
        return { pts: gradBox, p: gp, start: c.grad!, from: c.grad! - e.dwellStart, to: c.arch! - e.dwellStart };
      };
      /** A station tag's label (CSS px): over its brackets' top-left corner. */
      const labelRect = (i: number, b: { x0: number; y0: number }) => {
        const ls = tags.labelSize(i, f.pixelRatio, phone ? 0.8 : 1);
        const lw = ls.w / f.pixelRatio;
        const lh = ls.h / f.pixelRatio;
        return { x0: b.x0 - 8, x1: b.x0 + lw + 8, y0: b.y0 - lh - 12, y1: b.y0 + 6 };
      };
      for (const r of rigs) {
        const S0 = stationOf(r.st.id);
        const box = projectBox(S0.pts, cam, res);
        const show = f.active && S0.p > 0;
        const active = !frozen && S0.p < 1;
        // The tag's lock and its label typing on follow scroll too (TAG_S seconds of its animation per vh).
        const age = frozen ? 9 : Math.max(0, f.u - S0.start) * TAG_S;
        // (Ongoing (CAIR): its label pulses, still under reduced motion.)
        const level = r.st.ongoing ? (frozen ? 1 : 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(time * 2.4))) : active ? 1 : DONE;
        // (CAIR seated: the screen fills the frame, so brackets round it (and their lock's pop) would reach the frame's
        // edge and hide the tag: the label alone instead, just over the screen's top-left corner.)
        const big = r.st.id === 'cair' && (box.hy > 0.28 * res.y || box.hx > 0.3 * res.x);
        const lhDev = tags.labelSize(r.i, f.pixelRatio, phone ? 0.8 : 1).h;
        const place = big ? { ...box, cx: box.cx - box.hx, hx: 0, cy: box.cy + box.hy + lhDev + 8 * f.pixelRatio, hy: 0, bracket: false } : box;
        // (Phones: no tags while a card's sheet is open; the sheet is the label then.)
        tags.set(r.i, show && !r.st.untagged && !(phone && journey.card) ? { ...place, age, row: r.i, altRow: r.i, altAge: active || frozen ? age : -1, level, priority: 3, hidden: box.behind, canFlip: !big, scale: phone ? 0.8 : 1 } : null);
        if (f.live) {
          const x0 = ((box.cx - box.hx) / res.x) * innerWidth;
          const x1 = ((box.cx + box.hx) / res.x) * innerWidth;
          const y0 = (1 - (box.cy + box.hy) / res.y) * innerHeight;
          const y1 = (1 - (box.cy - box.hy) / res.y) * innerHeight;
          const vhNow = f.u - e.dwellStart;
          const on = f.active && !box.behind && vhNow >= S0.from && vhNow < S0.to && x0 > 0 && x1 < innerWidth && y0 > 0 && y1 < innerHeight && y1 - y0 > 24;
          // (CAIR: its label is clickable too: the button covers the screen and reaches up over the tag's label.)
          const lab = r.st.id === 'cair' && show ? labelRect(r.i, { x0, y0 }) : null;
          // (No brackets in the scene (the AWS banner, untagged; CAIR's screen filling the frame): the button draws its own.)
          const hint = !!r.st.untagged || big;
          journey.stations[r.st.id] = lab
            ? { x0: Math.min(x0, lab.x0), y0: Math.min(y0, lab.y0), x1: Math.max(x1, lab.x1), y1, on, label: LABELS[r.i]!, hint }
            : { x0, y0, x1, y1, on, label: LABELS[r.i]!, hint };
        }
      }
      tags.end(f.dt, f.pixelRatio, frozen);

      // The stations' sequences (the page shows them beside the box, one entry at a time: StationCards.astro): the
      // study's course box (from `courses`, each its share; the last goes over the pull-back) and the clock's dates
      // (from `spin`, each MEM_DATES.step; the last, the BSc's end, goes as graduation's tag types on). Scrolled; under
      // reduced motion, no fades.
      if (f.live) {
        const D = MEM_DETOUR;
        const vhNow = f.u - e.dwellStart;
        const css = (b: { cx: number; cy: number; hx: number; hy: number }) => ({
          x0: ((b.cx - b.hx) / res.x) * innerWidth,
          x1: ((b.cx + b.hx) / res.x) * innerWidth,
          y0: (1 - (b.cy + b.hy) / res.y) * innerHeight,
          y1: (1 - (b.cy - b.hy) / res.y) * innerHeight,
        });
        const sb = projectBox(study.box, cam, res);
        const so = smooth(c.studyDone!, c.studyDone! + D.popOut, f.u);
        // The course boxes' spots round you (each entry its own: StationCards.astro), and what they must never cover
        // (you and the laptop).
        const spots = study.spots.map((q) => {
          const b = projectBox([q], cam, res);
          return { x: (b.cx / res.x) * innerWidth, y: (1 - b.cy / res.y) * innerHeight };
        });
        journey.pops.study = {
          ...css(sb),
          at: vhNow - D.courses,
          share: MEM_COURSES.share,
          fade: f.reduced ? 1e-3 : MEM_COURSES.fade,
          overlap: f.reduced ? 0 : MEM_COURSES.overlap,
          out: f.reduced ? (so > 0 ? 1 : 0) : so,
          on: f.active && !sb.behind && vhNow >= D.study - 1 && vhNow < D.studyDone + D.popOut,
          spots,
          // (You and the laptop; and the station tag's label over its brackets' top-left corner.)
          avoid: [
            css(projectBox(study.keep, cam, res)),
            labelRect(rigs.find((r) => r.st.id === 'study')!.i, css(sb)),
          ],
        };
        // CAIR: no boxes round the station (its notifications are on the laptop's screen); what the toasts beside its open
        // card keep clear of (stations.ts): the screen and the tag's label.
        const cb = projectBox(cair.box, cam, res);
        journey.pops.cair = {
          ...css(cb),
          at: 0,
          share: 1,
          fade: 1,
          out: 1,
          on: false,
          avoid: [css(cb), labelRect(rigs.find((r) => r.st.id === 'cair')!.i, css(cb))],
        };
        // The terms' line in the HUD (HudPlace.astro): from `spin` to graduation, gold with the tower.
        const tIn = smooth(c.spin!, c.spin! + 3, f.u) * (1 - smooth(c.gradDone!, c.gradDone! + 5, f.u));
        const tOn = f.active && tIn > 0;
        if (tOn || st.terms) {
          st.terms = tOn;
          journey.emit('terms', tOn ? { at: f.u - c.spin!, step: MEM_DATES.step, alpha: f.reduced ? (tIn > 0 ? 1 : 0) : tIn, gold: f.reduced ? (gp > 0 ? 1 : 0) : G.warm } : null);
        }
      }

      // ?debug: what the walk looks at (fitCheck: in frame, clear of the teaser), the eye's height, the life.
      if (journey.traceShot && f.active) {
        const inDwell = f.u >= e.dwellStart && f.u <= e.end;
        const vh = f.u - e.dwellStart;
        const s = memEyeAt(memEyeSigma(vh)).s;
        const aim = vh < MEM_CLEAR ? signC.clone().setY(signC.y + SIGN.y + SIGN.h / 2) : look;
        cam.updateMatrixWorld();
        const pp = projectBox([aim], cam, res);
        const sx = pp.cx / res.x;
        const sy = 1 - pp.cy / res.y;
        const av = journey.avoid;
        const px = sx * innerWidth;
        const py = sy * innerHeight;
        const under = !!av && px > av.x0 && px < av.x1 && py > av.y0 && py < av.y1;
        const inFrame = sx > 0.03 && sx < 0.97 && sy > 0.03 && sy < 0.97 && !pp.behind;
        (journey as unknown as { __action: unknown }).__action = () => (inDwell ? { x: +sx.toFixed(3), y: +sy.toFixed(3), required: false, ok: inFrame && !under } : null);
        (journey as unknown as { __mem: unknown }).__mem = {
          s: +s.toFixed(2),
          eye: +(cam.position.y - (vh >= MEM_CLEAR ? groundAtS(s, cam.position.x, cam.position.z) : g(cam.position.x, cam.position.z))).toFixed(2),
          life: { walkers: nW, standing: nS, seated: nT, snow: NS },
          triangles: mainGeo.attributes.position!.count / 3,
          clock: [hh, Math.floor(mm)],
          moments: { study: +sp.toFixed(3), grad: +gp.toFixed(3), aws: +ap.toFixed(3) },
          turns: [+story.minute.toFixed(2), +story.hour.toFixed(2)],
          /** The library's frame (u along its north-east side from the north corner, v inwards, y): world metres. */
          lib: { La, Lb, floor: G0, at: (u: number, v: number, y: number) => P(u, v, y).toArray() },
          /** Tower metres (x, z) and a height above the sea: world metres. */
          tw: (x: number, z: number, y: number) => wv(x, y, z).toArray(),
          /** The library station's box (you, the chair, the desk set): world corners. */
          study: study.box.map((q) => q.toArray()),
          /** The CAIR hall: its floor, its ceiling, the University Centre's roof (m above the sea); the camera's near plane. */
          cair: { floor: +cair.F.toFixed(2), top: +cair.top.toFixed(2), roof: +cair.roof.toFixed(2), near: +(f.camera as PerspectiveCamera).near.toFixed(3), eye: cair.eye.toArray(), mug: cair.mug.toArray(), keys: cair.keys.c.toArray(), fx: cair.fx.toArray(), fz: cair.fz.toArray() },
        };
      }
    },
    dispose() {
      stage(false);
      for (const m of [glow, snow, beam, steam]) unlate(m);
      tags.dispose();
      you.dispose();
      youDesk.dispose();
      keysMat.dispose();
      keysMesh.geometry.dispose();
      ledGeo.dispose();
      ledMat.dispose();
      glassMat.dispose();
      glassMesh.geometry.dispose();
      rollTex.dispose();
      bannerPrintMat.dispose();
      bannerPrint.geometry.dispose();
      screenTex.dispose();
      delete journey.pops.cair;
      for (const r of rigs) delete journey.stations[r.st.id];
      delete journey.pops.study;
      if (st.terms) journey.emit('terms', null);
      figs.dispose();
      for (const x of [mainGeo, faceGeo, glowGeo, snowGeo, pickGeo, beamGeo, steamGeo, screenMesh.geometry, bannerMesh.geometry, signMesh.geometry, libName.geometry, ...badges.map((m) => m.geometry)]) x.dispose();
      for (const m of [mainMat, faceMat, glowMat, snowMat, pickMat, beamMat, steamMat, screenMat, badgeMat, badgeGlowMat, bannerMat, signMat, libTextMat]) m.dispose();
      badgeTex.dispose();
      signTex.dispose();
      bannerTex.dispose();
      libTex.dispose();
    },
  };
}

import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  EdgesGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineSegments,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Points,
  ShaderMaterial,
  Vector3,
  Vector4,
  type PerspectiveCamera,
} from 'three';
import { GEORGE, GS_CLEAR } from '../../../../journey/route';
import { journey } from '../../../journey/state';
import { baseLights, loadCity, PAINT_MAX, windowCentre, windowSequence } from '../city/city';
import type { SharedCity } from '../city/shared';
import { late, unlate } from '../late-pass';
import { createBeats } from './beats';
import { createNight, type NightLight, type NightWall } from './george-night';
import { projectBox, TagLayer } from './tags';
import type { Landmark, LandmarkContext } from './types';

/**
 * George Street (a passing moment, OSM way 154420813) → Playlist Migrator, a Python script that moves playlists from
 * Anghami to Spotify. A night out: a wet street, string lights, bar signs, a crowd at the doors, a beat.
 *
 * The story: people walk out of one bar's doorway, across the street and into the bar facing it, each carrying a small
 * glowing light over them: the songs. Each one who leaves darkens one window of the sender (on its wall facing down
 * the street, toward the camera), each one who goes in lights one window of the receiver (on its wall facing the
 * sender), through the city layer's setWindows (`ordered`, so a lit fraction lights an exact count). By the end the
 * sender is dark and the receiver full, its pulse strongest. The pair (route.ts GEORGE.sender, GEORGE.receiver), their
 * doorways and signs are illustrative: two buildings that face each other across the street, no claim about any real
 * bar. Each doorway is centred on a bay boundary of its wall, where no window pane is (the panes fill 24–76% of a
 * bay), so a doorway never covers a window that lights.
 *
 * The beat (100 bpm): the bars' windows, doorways and signs breathe, and a ring runs across the wet road from each door
 * on each beat; the crowd bobs to it. Subtle. Staging: the street's other buildings keep their panes dark (a few dim
 * shopfronts at street level), they and the blocks round the street stay out of the city's recede (charcoal, fine
 * edges), and the city beyond sinks into the haze. The walkers' lights are the brightest thing on screen; the crowd
 * (groups at both doors, a few leaning on walls) is darker and unlit. The night itself (road, strands, signs, haze) is
 * george-night.ts.
 *
 * One beat (route.ts cues flow → done, beats.ts: a real-time minimum, the 0.5 s catch-up; no parked loop: parked, the
 * finished state holds; the camera waits for it, at eye level, swaying very slightly). One label, from the project's
 * tagline: ANGHAMI → SPOTIFY. Reduced motion: nobody walking, no pulse, no ripples, no sway; the final state, the
 * sender dark, every receiving window lit, two people standing at the receiver's door with their lights.
 */

const CUES = ['flow', 'done'] as const;
/** Seconds the crossing takes at least (the last walker goes in at the beat's end). */
const MIN_S = [12];
/** Walkers (one window each, at each bar): desktop at most, phones. */
const WALKERS = { desktop: 12, phone: 6 } as const;
/** The crowd (standing at the doors, leaning on walls): desktop, phones. */
const CROWD = { desktop: 10, phone: 5 } as const;
/** Each walker's crossing, as a fraction of the beat: between these, by walker (so no two keep step). */
const WALK = [0.5, 0.62] as const;
/** One step (m): the legs' cadence follows the distance walked, so a walker never slides. */
const STEP = 0.74;
/** The figure's height (m), its walking bob (m) and its limbs' swing (radians). */
const FIG_H = 1.76;
const BOB = 0.035;
const SWING = { leg: 0.42, arm: 0.3 } as const;
/** A walker's light: its centre over the head (m), and its size (m across). */
const LIGHT_UP = 0.55;
const LIGHT = 0.38;
/** The doorways (m). */
const DOOR = { w: 1.2, h: 2.35 } as const;
/** Inside a doorway (m): where a walker appears from and goes to (the wall hides it there). */
const INSIDE = 0.8;
/** Out from a doorway (m) before turning across the street. */
const OUT = 1.6;
/** Buildings round the street that stay out of the recede (a corner within this of the street, m). */
const KEEP = 70;
/** How far the kept buildings' lit fill darkens (city.ts uKeepDim). */
const KEEP_DIM = 0.66;
/** The shopfronts: at most this many, on street walls within `near` of the street (m), dim. */
const SHOPS = { max: 26, near: 14, gain: 0.2 } as const;
/** The bars' windows (gain) and doorways (warmth) at full. */
const GAIN = { sender: 0.6, receiver: 0.85 } as const;
const DOOR_GAIN = 0.62;
/** The beat. */
const BPM = 100;
/** How deep the bars breathe: the sender while full (less as it empties), the receiver from empty to full. */
const PULSE = { sender: 0.22, receiver: [0.06, 0.3] } as const;
/** The camera's sway at eye level (m, radians per second). */
const SWAY = { side: 0.05, up: 0.03, look: 0.08 } as const;
/** The window grid's bay (city.ts WINDOW.bay). */
const BAY = 3.4;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
/** A stable 0..1 hash. */
const h01 = (n: number, salt = 0) => ((((Math.round(n) + salt * 7919) * 2654435761) >>> 0) % 100000) / 100000;

interface Wall extends NightWall {}

interface Walker {
  pts: Vector3[];
  cum: number[];
  L: number;
  /** Its start and length in the beat (fractions). */
  start: number;
  dur: number;
  /** When (fraction of the beat) it leaves the sender's doorway, and passes the receiver's. */
  depart: number;
  arrive: number;
}

export async function createGeorgeStreet(ctx: LandmarkContext, city: SharedCity): Promise<Landmark> {
  return build(ctx, city, await loadCity('downtown'));
}

function build(ctx: LandmarkContext, city: SharedCity, data: Awaited<ReturnType<typeof loadCity>>): Landmark {
  const { shared } = ctx;
  const root = new Group();
  const layer = city.layer;
  const g = (x: number, z: number) => Math.max(0, ctx.groundAt(x, z));
  const rec = (id: number) => {
    const r = data.buildings.find((b) => b[0] === id);
    if (!r) throw new Error(`george-street: OSM way ${id} is not in the city data`);
    return r;
  };
  const ringOf = (r: number[]) => {
    const out: [number, number][] = [];
    for (let i = 3; i + 1 < r.length; i += 2) out.push([r[i]! / 10, r[i + 1]! / 10]);
    return out;
  };
  /** A building as the city layer builds it: its walls (window coordinates as withWindows reads them), centre, roof. */
  const shape = (r: number[]) => {
    const ring = ringOf(r);
    let lo = Infinity;
    let hi = -Infinity;
    for (const [x, z] of ring) {
      lo = Math.min(lo, g(x, z));
      hi = Math.max(hi, g(x, z));
    }
    const top = (lo + hi) / 2 + r[1]! / 10;
    const c = new Vector3(ring.reduce((t, p) => t + p[0], 0) / ring.length, lo, ring.reduce((t, p) => t + p[1], 0) / ring.length);
    const walls: Wall[] = [];
    for (let k = 0; k < ring.length; k++) {
      const [ax, az] = ring[k]!;
      const [bx, bz] = ring[(k + 1) % ring.length]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) continue;
      const dir = new Vector3((bx - ax) / len, 0, (bz - az) / len);
      // Outward: away from the centre.
      const mid = new Vector3((ax + bx) / 2, 0, (az + bz) / 2);
      const out = new Vector3(-dir.z, 0, dir.x);
      if (out.dot(mid.clone().sub(c).setY(0)) < 0) out.negate();
      walls.push({ a: new Vector3(ax, lo, az), dir, out, len, base: lo, h: top - lo });
    }
    const corners = [lo, top].flatMap((y) => ring.map(([x, z]) => new Vector3(x, y, z)));
    return { c, top, walls, corners };
  };
  const sender = shape(rec(GEORGE.sender));
  const receiver = shape(rec(GEORGE.receiver));
  /** The wall of `b` that faces `other` most squarely (and is long enough for windows). */
  const facing = (b: ReturnType<typeof shape>, to: Vector3) =>
    b.walls.filter((w) => windowSequence(w.len, w.h).length > 0).sort((p, q) => q.out.dot(to) * Math.min(q.len, 12) - p.out.dot(to) * Math.min(p.len, 12))[0]!;
  const toOther = (a: Vector3, b: Vector3) => b.clone().sub(a).setY(0).normalize();
  const rWall = facing(receiver, toOther(receiver.c, sender.c));
  const sWall = facing(sender, toOther(sender.c, receiver.c));

  // The street (OSM way 154420813) in world coordinates, and the nearest point on it.
  const street = GEORGE.street.map(([x, z]) => [x + ctx.anchor.x, z + ctx.anchor.z] as const);
  const nearest = (x: number, z: number) => {
    let d = Infinity;
    let px = 0;
    let pz = 0;
    let tx = 0;
    let tz = 0;
    for (let i = 0; i + 1 < street.length; i++) {
      const [ax, az] = street[i]!;
      const [bx, bz] = street[i + 1]!;
      const ex = bx - ax;
      const ez = bz - az;
      const t = MathUtils.clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez), 0, 1);
      const dd = Math.hypot(x - ax - ex * t, z - az - ez * t);
      if (dd < d) {
        d = dd;
        px = ax + ex * t;
        pz = az + ez * t;
        const L = Math.hypot(ex, ez);
        tx = ex / L;
        tz = ez / L;
      }
    }
    return { d, px, pz, tx, tz };
  };
  const toStreet = (x: number, z: number) => nearest(x, z).d;
  const pairMid = sender.c.clone().lerp(receiver.c, 0.5);
  // Up the street, toward the camera (the polyline runs from the south-west end; the camera is north-east of the pair).
  const camWard = (() => {
    const n = nearest(pairMid.x, pairMid.z);
    return new Vector3(n.tx, 0, n.tz);
  })();
  // The sender's windows that empty: on its wall facing up the street (toward the camera), the most of them.
  const sShow = sender.walls
    .filter((w) => w.out.dot(camWard) > 0.4)
    .sort((a, b) => windowSequence(b.len, b.h).length - windowSequence(a.len, a.h).length)[0] ?? sWall;

  /** A doorway on a wall: on the bay boundary nearest `along` (no pane there), on the ground at that point. */
  const doorOn = (w: Wall, along: number) => {
    const bays = Math.floor(w.len / BAY);
    const a = bays >= 2 ? MathUtils.clamp(Math.round(along / BAY), 1, bays - 1) * BAY : w.len / 2;
    const p = w.a.clone().addScaledVector(w.dir, a);
    p.y = g(p.x, p.z);
    return { p, w, out: w.out, dir: w.dir };
  };
  const project = (w: Wall, q: Vector3) => q.clone().sub(w.a).dot(w.dir);
  // Each doorway as near the other building's as its wall allows.
  const sDoor = doorOn(sWall, project(sWall, rWall.a.clone().addScaledVector(rWall.dir, rWall.len / 2)));
  const rDoor = doorOn(rWall, project(rWall, sDoor.p));

  // Each bar's windows, in the order they light (ordered): the receiver's on its wall facing the sender, the sender's
  // on its wall facing up the street. One walker each.
  const seqR = windowSequence(rWall.len, rWall.h);
  const seqS = windowSequence(sShow.len, sShow.h);
  const NMAX = Math.min(WALKERS.desktop, seqR.length, seqS.length);
  const winAt = (w: Wall, c: { bay: number; floor: number }, out: number) => {
    const wc = windowCentre(c.bay, c.floor);
    return w.a.clone().addScaledVector(w.dir, wc.along).setY(w.base + wc.up).addScaledVector(w.out, out);
  };
  const rWin = seqR.map((c) => winAt(rWall, c, 0.5));
  const sWin = seqS.map((c) => winAt(sShow, c, 0.5));

  // ── The walkers' plans (per count: phones have fewer). ──
  const plans = new Map<number, { walkers: Walker[]; arrivals: number[]; departures: number[] }>();
  const planFor = (n: number) => {
    const known = plans.get(n);
    if (known) return known;
    const sOut = sDoor.out;
    const rOut = rDoor.out;
    const across = rDoor.p.clone().sub(sDoor.p).setY(0).normalize();
    const side = new Vector3(-across.z, 0, across.x);
    const walkers: Walker[] = [];
    // Staggered like a crowd, not a queue: uneven gaps (now and then two leave together, a step apart), each at its
    // own pace, on its own line across.
    const gaps: number[] = [];
    for (let i = 0; i < n; i++) gaps.push(i === 0 ? 0 : h01(i, 5) < 0.2 ? 0.3 : 0.55 + 1.3 * h01(i, 9));
    const total = gaps.reduce((a, b) => a + b, 0) || 1;
    let at = 0;
    for (let i = 0; i < n; i++) {
      const dur = MathUtils.lerp(WALK[0], WALK[1], h01(i, 3));
      at += gaps[i]!;
      const start = MathUtils.clamp((1 - WALK[1]) * (at / total), 0, 1 - dur);
      const bow = (h01(i, 7) - 0.5) * 5;
      const lane = (h01(i, 11) - 0.5) * 1.6;
      const p0 = sDoor.p.clone().addScaledVector(sOut, -INSIDE).addScaledVector(sDoor.dir, lane * 0.25);
      const p1 = sDoor.p.clone().addScaledVector(sOut, OUT).addScaledVector(side, lane);
      const p2 = rDoor.p.clone().addScaledVector(rOut, OUT).addScaledVector(side, lane * 0.6);
      const p3 = rDoor.p.clone().addScaledVector(rOut, -INSIDE).addScaledVector(rDoor.dir, lane * 0.2);
      const ctl = p1.clone().lerp(p2, 0.5).addScaledVector(side, bow);
      const pts: Vector3[] = [p0];
      const SEG = 24;
      for (let k = 0; k <= SEG; k++) {
        const t = k / SEG;
        pts.push(
          new Vector3()
            .addScaledVector(p1, (1 - t) ** 2)
            .addScaledVector(ctl, 2 * (1 - t) * t)
            .addScaledVector(p2, t * t),
        );
      }
      pts.push(p3);
      for (const p of pts) p.y = g(p.x, p.z);
      const cum = [0];
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1]! + pts[k]!.distanceTo(pts[k - 1]!));
      const L = cum.at(-1)!;
      // It leaves as it passes the sender's doorway, goes in as it passes the receiver's (the walls' lines).
      walkers.push({ pts, cum, L, start, dur, depart: start + dur * (INSIDE / L), arrive: start + dur * ((L - INSIDE) / L) });
    }
    const plan = { walkers, arrivals: walkers.map((w) => w.arrive).sort((a, b) => a - b), departures: walkers.map((w) => w.depart).sort((a, b) => a - b) };
    plans.set(n, plan);
    return plan;
  };
  const along = (wk: Walker, d: number, out: Vector3, dir: Vector3) => {
    const x = MathUtils.clamp(d, 0, wk.L);
    let k = 1;
    while (k < wk.cum.length - 1 && wk.cum[k]! < x) k++;
    const a = wk.pts[k - 1]!;
    const b = wk.pts[k]!;
    const t = (x - wk.cum[k - 1]!) / Math.max(1e-6, wk.cum[k]! - wk.cum[k - 1]!);
    out.copy(a).lerp(b, t);
    dir.copy(b).sub(a).setY(0).normalize();
    return out;
  };

  // ── The figures: low-poly silhouettes (boxes), dark fill and fine edges, legs and arms swinging; instanced.
  // Walkers first (NMAX), then the crowd (darker, still, bobbing to the beat, some leaning on walls). ──
  // [centre x, y, z, size x, y, z, swing (signed, radians), pivot y]
  const PARTS: number[][] = [
    [-0.11, 0.44, 0, 0.17, 0.88, 0.19, SWING.leg, 0.88],
    [0.11, 0.44, 0, 0.17, 0.88, 0.19, -SWING.leg, 0.88],
    [0, 1.17, 0, 0.44, 0.62, 0.26, 0, 0],
    [0, 1.62, 0.01, 0.22, 0.26, 0.24, 0, 0],
    [-0.28, 1.14, 0, 0.1, 0.58, 0.11, -SWING.arm, 1.43],
    [0.28, 1.14, 0, 0.1, 0.58, 0.11, SWING.arm, 1.43],
  ];
  const figure = (lines: boolean) => {
    const pos: number[] = [];
    const swing: number[] = [];
    const pivot: number[] = [];
    for (const [cx, cy, cz, sx, sy, sz, sw, pv] of PARTS) {
      const box = new BoxGeometry(sx, sy, sz).translate(cx!, cy!, cz!);
      const part = lines ? new EdgesGeometry(box) : box.toNonIndexed();
      const a = part.getAttribute('position');
      for (let k = 0; k < a.count; k++) {
        pos.push(a.getX(k), a.getY(k), a.getZ(k));
        swing.push(sw!);
        pivot.push(pv!);
      }
      box.dispose();
      part.dispose();
    }
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('aSwing', new BufferAttribute(new Float32Array(swing), 1));
    geo.setAttribute('aPivot', new BufferAttribute(new Float32Array(pivot), 1));
    return geo;
  };
  const FIGS = NMAX + CROWD.desktop;
  const iPos = new InstancedBufferAttribute(new Float32Array(FIGS * 3), 3);
  const iRot = new InstancedBufferAttribute(new Float32Array(FIGS * 3), 3);
  const iVis = new InstancedBufferAttribute(new Float32Array(FIGS), 1);
  const iDim = new InstancedBufferAttribute(new Float32Array(FIGS), 1);
  const fillGeo = figure(false);
  const edgeGeo = figure(true);
  for (const geo of [fillGeo, edgeGeo]) {
    geo.setAttribute('iPos', iPos);
    geo.setAttribute('iRot', iRot);
    geo.setAttribute('iVis', iVis);
    geo.setAttribute('iDim', iDim);
    geo.instanceCount = 0;
  }
  const FIG_VERT = /* glsl */ `
    attribute float aSwing, aPivot;
    attribute vec3 iPos;
    attribute vec3 iRot;
    attribute float iVis, iDim;
    varying vec3 vWorld;
    varying float vDim;
    void main() {
      vDim = iDim;
      vec3 p = position;
      // Limbs swing about the hip / shoulder (forward is local +z) for a walker; the body bobs twice a stride
      // (the crowd: once a beat, less).
      float walk = 1.0 - step(0.01, iDim);
      float a = sin(iRot.y) * aSwing * walk;
      float yy = p.y - aPivot;
      if (aSwing != 0.0) p = vec3(p.x, aPivot + yy * cos(a) - p.z * sin(a), yy * sin(a) + p.z * cos(a));
      p.y += abs(cos(iRot.y)) * ${BOB.toFixed(3)} * mix(0.55, 1.0, walk);
      // A lean (back against a wall): about the feet.
      float t = iRot.z;
      p = vec3(p.x, p.y * cos(t) - p.z * sin(t), p.y * sin(t) + p.z * cos(t));
      float c = cos(iRot.x);
      float s = sin(iRot.x);
      vec3 w = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) * iVis + iPos;
      vWorld = w;
      gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
    }`;
  const fillMat = new ShaderMaterial({
    uniforms: { uInk: shared.uInk, uWire: shared.uWire, uHaze: shared.uHaze, uLightDir: shared.uLightDir },
    vertexShader: FIG_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk, uWire, uHaze, uLightDir;
      varying vec3 vWorld;
      varying float vDim;
      void main() {
        vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        vec3 V = normalize(cameraPosition - vWorld);
        if (dot(N, V) < 0.0) N = -N;
        // Dark fill, a little light on the shoulders, a fine rim against the street (the crowd: darker still).
        vec3 col = uInk * 1.5 + uHaze * 0.06 * max(dot(N, uLightDir), 0.0);
        col += mix(uHaze, uWire, 0.5) * 0.18 * pow(1.0 - abs(dot(N, V)), 3.0) * (1.0 - 0.6 * vDim);
        col *= 1.0 - 0.35 * vDim;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const edgeMat = new ShaderMaterial({
    uniforms: { uWire: shared.uWire },
    vertexShader: FIG_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uWire;
      varying float vDim;
      void main() {
        gl_FragColor = vec4(uWire * 0.2 * (1.0 - 0.6 * vDim), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const fill = new Mesh(fillGeo, fillMat);
  const edges = new LineSegments(edgeGeo, edgeMat);
  for (const m of [fill, edges]) {
    m.frustumCulled = false;
    root.add(m);
  }

  // ── The warm light on walls: the two doorways (they breathe with their bar), the shopfronts along the street. ──
  const warm = new Color(getComputedStyle(document.documentElement).getPropertyValue('--signal-fire').trim() || '#ff7a3d').lerp(new Color(1, 0.8, 0.5), 0.55);
  const uWarm = { value: warm };
  /** Lit openings on walls: bottom-left corner, along and out of the wall, size, warmth, bar (0 none, 1 sender, 2 receiver). */
  const quads: { p: Vector3; dir: Vector3; out: Vector3; w: number; h: number; gain: number; bar: number }[] = [];
  [sDoor, rDoor].forEach((d, k) =>
    quads.push({ p: d.p.clone().addScaledVector(d.dir, -DOOR.w / 2).addScaledVector(d.out, 0.04), dir: d.dir, out: d.out, w: DOOR.w, h: DOOR.h, gain: DOOR_GAIN, bar: k + 1 }),
  );
  const pair = new Set<number>([GEORGE.sender, GEORGE.receiver]);
  // (Not the blockers hidden while the moment is on screen: their shopfronts would stand on the road.)
  const fronting = data.buildings.filter((r) => !pair.has(r[0]!) && !GEORGE.clear.includes(r[0]!) && ringOf(r).some(([x, z]) => toStreet(x, z) < GEORGE.fronting));
  const frontIds = new Set<number>(fronting.map((r) => r[0]!));
  const keep = new Set<number>(data.buildings.filter((r) => ringOf(r).some(([x, z]) => toStreet(x, z) < KEEP)).map((r) => r[0]!));
  /** Walls that face the street (the strands hang from them, the signs and the leaners are on them). */
  const streetWalls: Wall[] = [];
  for (const r of [...fronting, rec(GEORGE.sender), rec(GEORGE.receiver)]) {
    const b = shape(r);
    for (const w of b.walls) {
      if (w.len < 4 || w.h < 4) continue;
      const mid = w.a.clone().addScaledVector(w.dir, w.len / 2);
      const n = nearest(mid.x, mid.z);
      if (n.d > SHOPS.near) continue;
      if (w.out.dot(new Vector3(n.px - mid.x, 0, n.pz - mid.z).normalize()) < 0.5) continue;
      streetWalls.push(w);
      if (pair.has(r[0]!)) continue;
      // Shopfronts: about half of them, one each (two on a long wall).
      if (quads.length >= SHOPS.max + 2) continue;
      const seed = r[0]! + Math.round(w.len * 10);
      if (h01(seed, 13) > 0.55) continue;
      const count = w.len > 11 ? 2 : 1;
      const width = Math.min(2.6, w.len * 0.3);
      for (let k = 0; k < count; k++) {
        const at = MathUtils.clamp(w.len * ((k + 0.5) / count) + (h01(seed, 17 + k) - 0.5) * w.len * 0.2, width / 2 + 0.3, w.len - width / 2 - 0.3);
        const c = w.a.clone().addScaledVector(w.dir, at);
        const p = w.a.clone().addScaledVector(w.dir, at - width / 2).addScaledVector(w.out, 0.04);
        p.y = g(c.x, c.z) + 0.55;
        quads.push({ p, dir: w.dir, out: w.out, w: width, h: 1.7, gain: SHOPS.gain * (0.6 + 0.6 * h01(seed, 19 + k)), bar: 0 });
      }
    }
  }
  const quadGeo = new BufferGeometry();
  {
    const pos: number[] = [];
    const uv: number[] = [];
    const gain: number[] = [];
    const bar: number[] = [];
    for (const q of quads) {
      const c0 = q.p;
      const c1 = c0.clone().addScaledVector(q.dir, q.w);
      const up = (c: Vector3) => c.clone().setY(c.y + q.h);
      for (const p of [c0, c1, up(c1), c0, up(c1), up(c0)]) pos.push(p.x, p.y, p.z);
      uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
      for (let k = 0; k < 6; k++) {
        gain.push(q.gain);
        bar.push(q.bar);
      }
    }
    quadGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    quadGeo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    quadGeo.setAttribute('aGain', new BufferAttribute(new Float32Array(gain), 1));
    quadGeo.setAttribute('aBar', new BufferAttribute(new Float32Array(bar), 1));
  }
  const quadMat = new ShaderMaterial({
    uniforms: { uWarm, uOn: { value: 0 }, uBar: { value: [1, 1] } },
    vertexShader: /* glsl */ `
      attribute float aGain, aBar;
      varying vec2 vUv;
      varying float vGain;
      varying float vBar;
      void main() {
        vUv = uv;
        vGain = aGain;
        vBar = aBar;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uWarm;
      uniform float uOn;
      uniform float uBar[2];
      varying vec2 vUv;
      varying float vGain;
      varying float vBar;
      void main() {
        // Lit from inside: warmest low down, a darker frame round the opening.
        vec2 e = min(vUv, 1.0 - vUv);
        float frame = smoothstep(0.0, 0.06, min(e.x * 1.6, e.y));
        float level = vBar < 0.5 ? 1.0 : (vBar < 1.5 ? uBar[0] : uBar[1]);
        vec3 col = uWarm * vGain * level * uOn * (0.7 + 0.3 * (1.0 - vUv.y)) * mix(0.35, 1.0, frame);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    toneMapped: false,
  });
  const quadMesh = new Mesh(quadGeo, quadMat);
  quadMesh.frustumCulled = false;
  root.add(quadMesh);

  // ── The night: the wet road, string lights, signs, haze (george-night.ts). ──
  const streetMid = sDoor.p.clone().lerp(rDoor.p, 0.5);
  const night = createNight({
    shared,
    root,
    g,
    street,
    walls: streetWalls,
    doors: [sDoor, rDoor],
    centre: streetMid,
    reach: 120,
    warm,
  });

  // ── The crowd: small groups at both doors (on the far side of each, out of the walk and the view), a few leaning on
  // walls past the crossing. Dim, unlit. ──
  interface Standing {
    p: Vector3;
    yaw: number;
    tilt: number;
    phase: number;
    scale: number;
  }
  const crowdFor = (n: number) => {
    const out: Standing[] = [];
    const group = (d: typeof sDoor, k: number, salt: number) => {
      const away = d.dir.dot(camWard) > 0 ? -1 : 1;
      const centre = d.p.clone().addScaledVector(d.dir, away * 3.4).addScaledVector(d.out, 1.9);
      for (let i = 0; i < k; i++) {
        const a = (i / k) * Math.PI * 2 + h01(salt + i, 3);
        const p = centre.clone().add(new Vector3(Math.cos(a) * 0.75, 0, Math.sin(a) * 0.75));
        p.y = g(p.x, p.z);
        const to = centre.clone().sub(p);
        out.push({ p, yaw: Math.atan2(to.x, to.z) + (h01(salt + i, 5) - 0.5) * 0.8, tilt: 0, phase: h01(salt + i, 7) * 0.5, scale: 0.92 + 0.14 * h01(salt + i, 9) });
      }
    };
    const phone = n < CROWD.desktop;
    group(sDoor, phone ? 2 : 3, 10);
    group(rDoor, phone ? 2 : 4, 20);
    // Leaners: on street walls a little past the crossing, back to the wall.
    const sMid = (w: Wall) => w.a.clone().addScaledVector(w.dir, w.len / 2);
    const lean = streetWalls
      .filter((w) => {
        const m = sMid(w);
        const ahead = m.clone().sub(streetMid).dot(camWard);
        return ahead < -6 && ahead > -26 && w !== sWall && w !== rWall;
      })
      .slice(0, n - out.length);
    lean.forEach((w, i) => {
      const p = w.a.clone().addScaledVector(w.dir, w.len * (0.3 + 0.4 * h01(i, 13))).addScaledVector(w.out, 0.45);
      p.y = g(p.x, p.z);
      out.push({ p, yaw: Math.atan2(w.out.x, w.out.z), tilt: -0.15, phase: h01(i, 15) * 0.5, scale: 0.94 + 0.1 * h01(i, 17) });
    });
    return out.slice(0, n);
  };
  const crowds = new Map<number, Standing[]>();

  // ── The songs: a soft light over each walker, on the late layer (unfogged, additive, depth-tested: a wall hides it). ──
  const lpos = new Float32Array(NMAX * 3);
  const lamp = new Float32Array(NMAX);
  const lgeo = new BufferGeometry();
  lgeo.setAttribute('position', new BufferAttribute(lpos, 3));
  lgeo.setAttribute('aAmp', new BufferAttribute(lamp, 1));
  const lightMat = new ShaderMaterial({
    uniforms: { uAccent: shared.uAccent, uWire: shared.uWire, uPx: { value: 1 }, uH: { value: 800 } },
    vertexShader: /* glsl */ `
      attribute float aAmp;
      uniform float uPx, uH;
      varying float vAmp;
      void main() {
        vAmp = aAmp;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // World size (metres) to pixels (the sprite holds the halo too), with a floor so a far light stays readable.
        float px = ${(LIGHT * 2.6).toFixed(2)} * projectionMatrix[1][1] * uH * 0.5 / max(1.0, -mv.z);
        gl_PointSize = aAmp > 0.0 ? max(px, 7.0 * uPx) : 0.0;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uWire;
      varying float vAmp;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r = dot(q, q);
        if (r > 1.0) discard;
        // A white-hot core (the light itself), the accent's halo round it.
        float core = exp(-r * 22.0);
        float halo = exp(-r * 4.0) * 0.55;
        vec3 col = mix(uAccent * 1.5, uWire * 1.4 + uAccent * 0.5, core);
        gl_FragColor = vec4(col * (core * 1.4 + halo) * vAmp, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const lights = late(new Points(lgeo, lightMat));
  lights.frustumCulled = false;
  lights.renderOrder = 12;
  root.add(lights);

  // ── The label. ──
  const LABEL = 'ANGHAMI → SPOTIFY';
  const tags = new TagLayer(shared, 1, [LABEL]);
  for (const m of tags.meshes) root.add(m);

  // ── Picks: the pair opens the chapter. ──
  const PICK_OFF = 31;
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  const picks = [sender, receiver].map((b) => {
    const m = new Mesh(pickGeo, pickMat);
    const xs = b.corners.map((p) => p.x);
    const zs = b.corners.map((p) => p.z);
    m.position.set((Math.min(...xs) + Math.max(...xs)) / 2, (b.c.y + b.top) / 2, (Math.min(...zs) + Math.max(...zs)) / 2);
    m.scale.set(Math.max(...xs) - Math.min(...xs), b.top - b.c.y + 2, Math.max(...zs) - Math.min(...zs));
    root.add(m);
    return m;
  });

  // ── State. ──
  const beats = createBeats({ name: 'george-street', cues: CUES, minS: MIN_S, loop: false });
  const clear = new Set<number>(GEORGE.clear);
  const mine = new Set<number>([...frontIds, ...pair]);
  const st = { staged: false, cleared: false, recede: 0 };
  const v = new Vector3();
  const dir = new Vector3();
  /** Where the action is (fitCheck): the middle of the crossing, between the walkers and the windows they light. */
  const middle = streetMid.clone().setY(streetMid.y + 3.5);
  /** The label: over the crossing, clear above the walkers' lights. */
  const labelAt = streetMid.clone().setY(streetMid.y + 6);

  // On screen, the moment's state is asserted every frame (whatever another stop or a jump left in the shared city
  // layer, it holds from either direction; the layer uploads nothing when no byte changes). Off, it is undone once.
  const stage = (on: boolean) => {
    if (!on && !st.staged) return;
    st.staged = on;
    if (on) layer.setWindows((id) => frontIds.has(id), { lit: 0, gain: 0 });
    else layer.setWindows((id) => mine.has(id), baseLights);
    // The street and the blocks round it keep their charcoal and edges; only the city beyond recedes.
    layer.setFlags((id) => keep.has(id), { recede: !on });
  };
  const place = (k: number, p: Vector3, yaw: number, phase: number, scale: number, tilt = 0, dim = 0) => {
    iPos.setXYZ(k, p.x, p.y, p.z);
    iRot.setXYZ(k, yaw, phase, tilt);
    iVis.setX(k, scale);
    iDim.setX(k, dim);
  };
  /** The bars' windows now (ordered: exactly `lit` of each wall's sequence). Every frame while on screen. */
  const setBars = (sLit: number, rLit: number, gs: number, gr: number) => {
    layer.setWindows((id) => id === GEORGE.sender, { lit: sLit <= 0 ? 0 : seqS[sLit - 1]!.lit, gain: gs, ordered: true });
    layer.setWindows((id) => id === GEORGE.receiver, { lit: rLit <= 0 ? 0 : seqR[rLit - 1]!.lit, gain: gr, ordered: true });
  };

  return {
    root,
    picks,
    camera(f, cam) {
      // The camera waits for the crossing (beats.ts): while it plays behind scroll, the route's camera stays where scroll
      // would show it.
      const e = f.entry;
      if (f.u < e.dwellStart || f.u > e.end) return;
      const u = beats.cameraU(f);
      if (u < f.u - 1e-3) {
        const held = ctx.shotAt(u, (f.camera as PerspectiveCamera).aspect < 0.9);
        cam.pos.copy(held.pos);
        cam.target.copy(held.target);
        cam.fov = held.fov;
      }
      // At eye level, a very slight slow sway: across the view and up, never along it.
      if (!f.reduced) {
        const fwd = cam.target.clone().sub(cam.pos).setY(0).normalize();
        const right = new Vector3(-fwd.z, 0, fwd.x);
        const t = f.time;
        const k = smooth(e.dwellStart, e.dwellStart + 6, f.u);
        cam.pos.addScaledVector(right, SWAY.side * Math.sin(t * 0.55) * k).setY(cam.pos.y + SWAY.up * Math.sin(t * 0.41 + 1) * k);
        cam.target.addScaledVector(right, SWAY.look * Math.sin(t * 0.47 + 0.5) * k);
      }
    },
    update(f) {
      const e = f.entry;
      city.frame(f, sender.c, 3);
      const span = e.dwellStart - e.start;
      // On screen from the approach's second half until the end move has carried the camera off.
      const near = f.u >= e.start + span * 0.3 && f.u < e.end + 60;
      stage(near);
      // The city beyond sinks into the haze round the street (Jellybean Row's own recede fades as this one comes up: the
      // city resets it each frame and the larger of the two holds).
      st.recede = smooth(e.start + span * 0.3, e.dwellStart - 5, f.u) * (1 - smooth(e.end, e.end + 100, f.u));
      const rc = layer.material.uniforms.uRecede as { value: number };
      rc.value = Math.max(rc.value, 0.78 * st.recede);
      // The street's own buildings: charcoal fill, fine edges (the sunward facades would read pale close up).
      (layer.material.uniforms.uKeepDim as { value: number }).value = KEEP_DIM * st.recede;
      quadMat.uniforms.uOn!.value = st.recede;
      quadMesh.visible = near;
      // Nothing between the camera and the crossing.
      const want = near && clear.size > 0;
      if (want || want !== st.cleared) {
        st.cleared = want;
        layer.setFlags((id) => clear.has(id), { hidden: want });
      }
      if (f.u >= e.start && f.u < e.end) layer.material.uniforms.uNear!.value = 0;

      const cam = f.camera as PerspectiveCamera;
      const phone = cam.aspect < 0.9;
      const count = phone ? Math.min(WALKERS.phone, NMAX) : NMAX;
      const { walkers, arrivals, departures } = planFor(count);
      const bs = beats.update(f);
      const motion = !f.reduced;
      // (Reduced motion: the final state from the landing on; ?stop= lands a hair short of the dwell.)
      const arrivedHere = f.u >= e.dwellStart - 1;
      const p = !motion ? (arrivedHere ? 1 : 0) : f.u < e.dwellStart ? 0 : bs.p;
      let arrived = 0;
      for (const a of arrivals) if (p >= a - 1e-4) arrived++;
      let departed = 0;
      for (const d of departures) if (p >= d - 1e-4) departed++;
      if (!motion) arrived = departed = arrivedHere ? count : 0;

      // ── The beat and the bars: the sender empties (one window per departure), the receiver fills (one per arrival),
      // each breathing on the beat, the receiver more as it fills. ──
      const beat = (f.time * BPM) / 60;
      const phase = beat - Math.floor(beat);
      const breath = 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
      const sLevel = (count - departed) / count;
      const rLevel = arrived / count;
      const pulseS = motion ? PULSE.sender * sLevel : 0;
      const pulseR = motion ? MathUtils.lerp(PULSE.receiver[0], PULSE.receiver[1], rLevel) : 0;
      const wave = (k: number) => 1 + k * (breath - 0.5) * 2;
      if (near) setBars(count - departed, arrived, GAIN.sender * wave(pulseS), GAIN.receiver * wave(pulseR));
      const doorS = (0.25 + 0.75 * sLevel) * wave(pulseS);
      const doorR = (0.35 + 0.65 * rLevel) * wave(pulseR);
      (quadMat.uniforms.uBar!.value as number[])[0] = doorS;
      (quadMat.uniforms.uBar!.value as number[])[1] = doorR;

      // ── The walkers. ──
      let shown = 0;
      const refl: NightLight[] = [];
      const accent = shared.uAccent.value;
      for (let i = 0; i < NMAX; i++) {
        const wk = walkers[i];
        const s = wk ? (p - wk.start) / wk.dur : -1;
        if (!wk || !near || !motion || s <= 0 || s >= 1) {
          place(i, v.set(0, -1e4, 0), 0, 0, 0);
          lamp[i] = 0;
          continue;
        }
        const d = s * wk.L;
        along(wk, d, v, dir);
        const ph = (d / STEP) * Math.PI + h01(i, 29) * 6.283;
        const size = 0.9 + 0.16 * h01(i, 31);
        place(i, v, Math.atan2(dir.x, dir.z), ph, size);
        // The light, over the head; it fades going through a doorway.
        lpos[i * 3] = v.x;
        lpos[i * 3 + 1] = v.y + (FIG_H + LIGHT_UP) * size + Math.abs(Math.cos(ph + 0.6)) * BOB * 0.6;
        lpos[i * 3 + 2] = v.z;
        lamp[i] = smooth(INSIDE * 0.5, INSIDE + 0.6, d) * smooth(INSIDE * 0.5, INSIDE + 0.6, wk.L - d);
        refl.push({ p: new Vector3(lpos[i * 3]!, lpos[i * 3 + 1]!, lpos[i * 3 + 2]!), r: accent.r * 1.3 * lamp[i]!, g: accent.g * 1.3 * lamp[i]!, b: accent.b * 1.3 * lamp[i]! });
        shown = i + 1;
      }
      // Reduced motion: two people standing at the receiver's door, facing it, their lights over them.
      if (!motion && near && arrivedHere) {
        const back = rDoor.out;
        const face = Math.atan2(-back.x, -back.z);
        const stand = [
          [1.5, -0.55, -0.15],
          [2.3, 0.6, 0.25],
        ] as const;
        stand.forEach(([o, sd, turn], k) => {
          v.copy(rDoor.p).addScaledVector(back, o).addScaledVector(rDoor.dir, sd);
          v.y = g(v.x, v.z);
          place(k, v, face + turn, 0, 1);
          lpos[k * 3] = v.x;
          lpos[k * 3 + 1] = v.y + FIG_H + LIGHT_UP;
          lpos[k * 3 + 2] = v.z;
          lamp[k] = 1;
          refl.push({ p: new Vector3(v.x, v.y + FIG_H + LIGHT_UP, v.z), r: accent.r * 1.3, g: accent.g * 1.3, b: accent.b * 1.3 });
        });
        shown = Math.max(shown, stand.length);
      }
      // The crowd (after the walkers' slots): bobbing on the beat, still under reduced motion.
      const nCrowd = phone ? CROWD.phone : CROWD.desktop;
      let crowd = crowds.get(nCrowd);
      if (!crowd) crowds.set(nCrowd, (crowd = crowdFor(nCrowd)));
      for (let k = 0; k < CROWD.desktop; k++) {
        const c = crowd[k];
        if (!c || !near) {
          place(NMAX + k, v.set(0, -1e4, 0), 0, 0, 0);
          continue;
        }
        place(NMAX + k, c.p, c.yaw, motion ? (beat + c.phase) * Math.PI : 0, c.scale, c.tilt, 1);
      }
      fillGeo.instanceCount = edgeGeo.instanceCount = near ? NMAX + crowd.length : 0;
      lgeo.setDrawRange(0, near ? shown : 0);
      iPos.needsUpdate = iRot.needsUpdate = iVis.needsUpdate = iDim.needsUpdate = true;
      lgeo.attributes.position!.needsUpdate = true;
      lgeo.attributes.aAmp!.needsUpdate = true;
      fill.visible = edges.visible = near;
      lights.visible = near && shown > 0;
      lightMat.uniforms.uPx!.value = f.pixelRatio;
      lightMat.uniforms.uH!.value = shared.uResolution.value.y;

      // ── The night: reflections (walkers, doors, the bars' lit windows, shopfronts), haze (doorways, lit windows). ──
      const res = shared.uResolution.value;
      const haze: { p: Vector3; c: [number, number, number]; size: number }[] = [];
      const on = st.recede;
      if (near) {
        const doors = [
          { d: sDoor, k: doorS },
          { d: rDoor, k: doorR },
        ];
        for (const { d, k } of doors) {
          const w = DOOR_GAIN * k * on;
          refl.push({ p: d.p.clone().addScaledVector(d.out, 0.1).setY(d.p.y + 1.3), r: warm.r * w, g: warm.g * w, b: warm.b * w });
          const h1 = 0.1 * k * on;
          const h2 = 0.05 * k * on;
          haze.push({ p: d.p.clone().addScaledVector(d.out, 1.3).setY(d.p.y + 1.3), c: [warm.r * h1, warm.g * h1, warm.b * h1], size: 3.6 });
          haze.push({ p: d.p.clone().addScaledVector(d.out, 3.2).setY(d.p.y + 0.9), c: [warm.r * h2, warm.g * h2, warm.b * h2], size: 5.5 });
        }
        const wins = [
          ...rWin.slice(0, arrived).map((p) => ({ p, k: GAIN.receiver * wave(pulseR) })),
          ...sWin.slice(0, count - departed).map((p) => ({ p, k: GAIN.sender * wave(pulseS) })),
        ];
        for (const { p: wp, k } of wins) {
          const r = 0.16 * k * on;
          refl.push({ p: wp, r: warm.r * r, g: warm.g * r, b: warm.b * r });
          const hz = 0.05 * k * on;
          haze.push({ p: wp, c: [warm.r * hz, warm.g * hz, warm.b * hz], size: 2.2 });
        }
        // Colour comes with light: the street's paints show where these warm lights reach (city.ts uPaintL: xyz, reach).
        const pl: [Vector3, number][] = [];
        for (const { d, k } of doors) pl.push([d.p.clone().addScaledVector(d.out, 0.8).setY(d.p.y + 1.5), 3.4 * (0.6 + 0.4 * k)]);
        for (const sg of night.signs) pl.push([sg.at.clone().addScaledVector(sg.out, 0.15 + sg.w / 2).setY(sg.at.y + sg.h / 2), 2.4]);
        for (const end of night.ends) pl.push([end, 2]);
        const byCam = (a: Vector3, b: Vector3) => a.distanceToSquared(cam.position) - b.distanceToSquared(cam.position);
        for (const q of [...quads.slice(2)].map((q) => q.p.clone().addScaledVector(q.dir, q.w / 2).addScaledVector(q.out, 0.4).setY(q.p.y + 0.9)).sort(byCam).slice(0, 8)) pl.push([q, 2.4]);
        for (const { p: wp, k } of [...wins].sort((a, b) => byCam(a.p, b.p))) {
          if (pl.length >= PAINT_MAX) break;
          pl.push([wp, 1.5 * Math.sqrt(k)]);
        }
        const pu = layer.material.uniforms;
        const L = pu.uPaintL!.value as Vector4[];
        pl.slice(0, PAINT_MAX).forEach(([q, r], i) => L[i]!.set(q.x, q.y, q.z, r));
        pu.uPaintN!.value = Math.min(PAINT_MAX, pl.length);
        pu.uPaintOn!.value = on;
        for (const q of quads.slice(2, 10)) {
          const r = q.gain * 0.8 * on;
          refl.push({ p: q.p.clone().addScaledVector(q.dir, q.w / 2).setY(q.p.y + q.h / 2), r: warm.r * r, g: warm.g * r, b: warm.b * r });
        }
      }
      night.update(
        { camera: cam, res, pixelRatio: f.pixelRatio, visible: near },
        { time: f.time, motion, on, breath: motion ? breath : 0.5, phase, sender: { level: sLevel, pulse: pulseS }, receiver: { level: rLevel, pulse: pulseR } },
        refl,
        haze,
      );

      // ── The label: over the crossing, full accent while it runs and in the finished state (the outcome). ──
      cam.updateMatrixWorld();
      const frozen = !motion;
      const show = near && f.u >= e.dwellStart - 5 && p > 0;
      const box = projectBox([labelAt], cam, res);
      tags.set(
        0,
        show ? { ...box, hx: 0, hy: 0, age: frozen ? 9 : p * 4 + 0.3, row: 0, altRow: 0, altAge: frozen ? 9 : p * 4, bracket: false, level: 1, priority: 3, hidden: box.behind } : null,
      );
      tags.end(f.dt, f.pixelRatio, frozen);
      for (const pk of picks) pk.layers.set(f.active && f.u >= e.dwellStart ? 0 : PICK_OFF);

      // ?debug: the crossing on screen and fitCheck's centring rule (from GS_CLEAR until `done`).
      if (journey.traceShot && f.active) {
        const ap = projectBox([middle], cam, res);
        const act = { x: ap.cx / res.x, y: 1 - ap.cy / res.y };
        const inDwell = f.u >= e.dwellStart && f.u <= e.end;
        const required = f.u >= e.dwellStart + GS_CLEAR && f.u < beats.cue(f, 'done');
        const av = journey.avoid;
        const px = act.x * innerWidth;
        const py = act.y * innerHeight;
        const under = !!av && px > av.x0 && px < av.x1 && py > av.y0 && py < av.y1;
        const centred = Math.abs(act.x - 0.5) <= 0.06 && Math.abs(act.y - 0.5) <= 0.12;
        const inFrame = act.x > 0.05 && act.x < 0.95 && act.y > 0.05 && act.y < 0.95;
        (journey as unknown as { __action: unknown }).__action = () =>
          inDwell ? { x: +act.x.toFixed(3), y: +act.y.toFixed(3), required, ok: required ? centred : inFrame && !under } : null;
        // A walker's height on screen (CSS px), at the crossing's middle; the camera's height over the street.
        const fig = projectBox([streetMid, streetMid.clone().setY(streetMid.y + FIG_H)], cam, res);
        (journey as unknown as { __gs: unknown }).__gs = {
          p,
          arrived,
          departed,
          walkers: count,
          walking: shown,
          crowd: crowd.length,
          figurePx: +((fig.hy * 2) / f.pixelRatio).toFixed(1),
          eye: +(cam.position.y - g(cam.position.x, cam.position.z)).toFixed(2),
          camU: beats.st.cam,
          tags: tags.boxes,
          edge: tags.edgeHidden.map(() => LABEL),
          teaser: tags.teaserHidden.map(() => LABEL),
          lost: tags.overlapHidden,
          doors: [sDoor.p, rDoor.p].map((q) => q.toArray().map((n) => +n.toFixed(1))),
          senderWindows: seqS.length,
          receiverWindows: seqR.length,
          strands: night.strands,
          bulbs: night.bulbs,
          signs: night.signs.length,
          shops: quads.length - 2,
        };
      }
    },
    dispose() {
      stage(false);
      layer.setFlags((id) => clear.has(id), { hidden: false });
      unlate(lights);
      night.dispose();
      tags.dispose();
      for (const x of [fillGeo, edgeGeo, quadGeo, lgeo, pickGeo]) x.dispose();
      for (const m of [fillMat, edgeMat, quadMat, lightMat, pickMat]) m.dispose();
    },
  };
}

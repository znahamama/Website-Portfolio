import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  Object3D,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import { PORT_CLEAR, PORT_LANE, PORT_TRACK } from '../../../../journey/route';
import { journey } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { withReveal } from '../city/city';
import type { SharedCity } from '../city/shared';
import { createRibbon, nanSafe, withEdges } from '../effects';
import { late, unlate } from '../late-pass';
import { createBeats } from './beats';
import { addShip } from './ship';
import { projectBox, TagLayer, type TagState } from './tags';

/** Beyond this distance from the lane (m) the station labels are not drawn. */
const TAG_FAR = 2000;
import type { Landmark, LandmarkContext, LandmarkFrame } from './types';

/**
 * Stop 3: the port (Berth 5, OSM way 119104089) at night → AWS Serverless Image Ingestion & OCR Pipeline.
 *
 * A visual metaphor for the pipeline's real flow, in its real order (it handles no cargo): one lane of stations
 * along Berth 5 (route.ts PORT_LANE), left to right as seen from the slip, joined by a thin amber track that lights
 * as the document card moves on:
 *  1. PRESIGNED PUT: an entry gate (booth and barrier arm); the arm lifts and the card passes.
 *  2. S3 · PRIVATE: a closed container; the card goes in, the doors seal, the padlock shows.
 *  3. OBJECTCREATED: a rail-mounted gantry's spreader lifts the container and sets it on along the lane.
 *  4. REKOGNITION: the card rises out and passes through a scanning arch; the scan line sweeps it, its text lines
 *     light one by one, a short hex string ticks in beside it (illustrative only).
 *  5. DYNAMODB: the read lines lift off as glowing rows and stack like containers.
 *  6. API: the outbound gate and truck lane; the top row pulses out along it as a short beam.
 * The active step's label is full strength; done steps keep theirs, dimmed; at the end every label stands.
 *
 * The camera tracks the lane side-on (route.ts: one fitted key per beat), then rises off its far end to the whole
 * lane. Scroll drives the beats (cues upload → done) with a real-time minimum per beat; scrolled out of the dwell
 * before it has caught up, the rest plays within CATCH_UP s; scrolled back, it replays from scroll. Parked for PARK s,
 * the beat in view plays on and loops. Reduced motion: the final state, nothing travelling.
 *
 * The port around it, in depth: the quay edge and bollards in front; container stacks behind the lane (mostly dark,
 * a few muted rust, teal and navy, merged per tint), two ship-to-shore cranes and a moored cargo hull at Berth 4 (one
 * crane slowly working a container on a long loop); sodium floodlights on poles with soft pools between dark ground.
 *
 * Labels only from the project's write-up (src/content/projects/aws-image-ocr-pipeline.md), in the harbour's tag style.
 */

/** Berth 5's two nodes (local metres): its line runs north-east → south-west. */
const BERTH = { from: [-1963.0, 1134.2], to: [-2080.5, 1245.7] } as const;
/** The pier's outline (local metres): Berth 5, Berth 4 (way 115010465), way 119104087, and the landward side. */
const PIER: [number, number][] = [
  [-1963.0, 1134.2],
  [-1883.4, 1218.5],
  [-2004.6, 1331.5],
  [-2080.5, 1245.7],
];
/** The city layer's quay strips (city.ts DECK, metres above the sea): the deck's lowest height. */
const QUAY = 2.4;
/** The deck clears the highest terrain inside the outline by this much (the data rises to 2.6 m on the pier). */
const DECK_CLEAR = 0.1;

/**
 * The beats, their cues (route.ts) and real-time minimums (seconds); beats.ts plays them. Past `rise` (the crane
 * rise, after `done`) or out of the dwell, the rest plays within 0.5 s.
 */
const CUES = ['upload', 'seal', 'trigger', 'read', 'store', 'serve', 'done'] as const;
const BEATS = CUES.length - 1;
const MIN_S = [1.6, 1.5, 2.2, 2.6, 2.2, 1.7];

/** Sodium floodlights (not a token: only the port's lamps use it; the accent stays the track's, the card's and the active label's). */
const SODIUM = new Color('#ff8c33');

/**
 * Layout in the berth's frame: a along the berth (south-west, left to right from the slip), n into the deck, y up
 * from it. Stations at route.ts PORT_LANE; the lane at n = LANE.
 */
const L = PORT_LANE;
const LANE = L.n;
/** The document: a portrait page, the stop's hero, upright and facing the slip as it travels. */
const CARD = { w: 4.4, h: 6.2 };
const RIDE = 0.7;
const CARD_Y = RIDE + CARD.h / 2;
/** The container (larger than a real one: the card goes in upright). Doors at its left end. */
const BOX = { l: 13, h: 7.2, d: 6 };
/** The rail-mounted gantry: legs either side of the lane, on rails along it. */
/**
 * The rail-mounted gantry: a cantilever one, its legs on rails behind the lane (nothing between the camera and the lane),
 * its girders reaching over it.
 */
const RMG = { n0: LANE + 6, n1: LANE + 13, reach: LANE - 4, half: 3.6, h: 15, lift: 3.6 };
/** The scanning arch: a portal over the lane, seen from the side. */
const ARCH = { half: 3.4, n: 4.6, h: 9 };
/** The ledger: rows stacked like containers. */
const LEDGER = { w: 5.8, row: 1.0, gap: 1.3, y0: 1.2 };
/**
 * The gates, in and out, one design: a single-post cantilever (most boom barriers are one-sided), everything on the far
 * side of the lane: the post, the sign arm cantilevered over the lane to a lit sign above its middle, the barrier arm
 * hinged at the post and swinging up to open, the booth beside it. Nothing on the camera's side; the card and the
 * beam pass under the sign and the lifted arm, never hidden. `side`: which way the booth stands from the post (the
 * entry gate's upstream, the outbound one's downstream: the same gate, turned to face out).
 */
const GATE = { post: LANE + 5.2, h: 9.8, sign: [7.6, 9.2] as const, signW: 4.6, arm: 9.6, armY: 1.35, hinge: 0.6, booth: 4.4 };
const GATE_SIDE = { in: -1, out: 1 } as const;
/** The track's nodes: in from the left, then each station, out along the truck lane. */
const NODES = [L.gate - 18, L.gate, L.s3, L.drop, L.arch, L.ledger, L.api, L.out];
/** Which beat lights each run of the track, and over which part of it. */
const RUNS: [number, number, number][] = [
  [0, 0.0, 0.5],
  [1, 0.0, 0.55],
  [2, 0.0, 0.3],
  [3, 0.1, 0.4],
  [4, 0.05, 0.25],
  [5, 0.12, 0.45],
  [5, 0.45, 0.85],
];
const BEAM = { y: 0.9, tail: 7 };
/** The card's text lines: [v from the bottom 0..1, start, length] (fractions of the card). */
const LINES: [number, number, number][] = [
  [0.8, 0.08, 0.5],
  [0.66, 0.08, 0.78],
  [0.52, 0.08, 0.62],
  [0.38, 0.08, 0.7],
  [0.22, 0.6, 0.3],
];

/** The hash beside the card while it is read. Illustrative only: a fixed pseudo-random hex string, never a real SHA-256. */
const HEX = (() => {
  let s = 20251208;
  let out = '';
  for (let i = 0; i < 16; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    out += (s >>> 28).toString(16);
  }
  return out + '…';
})();

/** Berth 4's edge (n, metres in from Berth 5's edge) and the cargo ship moored along it. */
const BERTH4 = 116;
const HULL = { a: 4, n: BERTH4 + 19, scale: 2.2 };
/** The ship-to-shore cranes at Berth 4: legs either side of the apron, the boom out over the ship. */
const STS = { at: [-30, 28], nLand: BERTH4 - 18, nSea: BERTH4 - 2, half: 8, portal: 30, boom: 42, apex: 58, back: BERTH4 - 34, out: BERTH4 + 52 };
/** The working crane's loop (s, one way): ship → apron, then back. */
const STS_LOOP = 38;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
const ease = (x: number) => {
  const t = MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
const span = (t: number, a: number, b: number) => ease((t - a) / (b - a));

/** A small seeded random. */
const rng = (seed: number) => () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 4294967296;
};

export function createPort(ctx: LandmarkContext, city: SharedCity): Landmark {
  const { shared, tokens } = ctx;
  const root = new Group();
  const phone = Math.min(innerWidth, innerHeight) < 700;

  // The deck's height: over the quay strips, and clear of the terrain inside the outline (it would show through).
  const DECK = (() => {
    let top = QUAY;
    const xs = PIER.map((p) => p[0]);
    const zs = PIER.map((p) => p[1]);
    const inside = (x: number, z: number) => {
      let c = false;
      for (let i = 0, j = PIER.length - 1; i < PIER.length; j = i++) {
        const [xi, zi] = PIER[i]!;
        const [xj, zj] = PIER[j]!;
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
      }
      return c;
    };
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 2)
      for (let z = Math.min(...zs); z <= Math.max(...zs); z += 2) if (inside(x, z)) top = Math.max(top, ctx.groundAt(x, z) + DECK_CLEAR);
    return top;
  })();

  // ── The frame: a along the berth (south-west), n into the deck, y up. ──
  const A = new Vector3(BERTH.to[0] - BERTH.from[0], 0, BERTH.to[1] - BERTH.from[1]).normalize();
  const N = new Vector3(A.z, 0, -A.x);
  const O = new Vector3((BERTH.from[0] + BERTH.to[0]) / 2, 0, (BERTH.from[1] + BERTH.to[1]) / 2);
  if ((PIER[2]![0] - O.x) * N.x + (PIER[2]![1] - O.z) * N.z < 0) N.negate();
  const at = (a: number, n: number, y: number, out = new Vector3()) => out.copy(O).addScaledVector(A, a).addScaledVector(N, n).setY(DECK + y);
  const UP = new Vector3(0, 1, 0);
  /**
   * The lane's group: x along A, y up from the deck, z along −N (layout n values go in negated), so a plane facing +z
   * faces the slip (the camera).
   */
  const lane = new Group();
  lane.matrixAutoUpdate = false;
  lane.matrix.makeBasis(A, UP, N.clone().negate()).setPosition(O.x, DECK, O.z);
  root.add(lane);
  const box = (b: Builder, a: number, n: number, y0: number, y1: number, sa: number, sn: number, shade: number) => b.box(a, -n, y0, y1, sa, sn, shade);

  // ── Materials: the stations (they take the hover's accent); the port around them, dark charcoal; container tints. ──
  const edged = (base: Color, o: { fill: number; rim: number; wire: number }) => {
    const m = withEdges(withReveal(nanSafe(structureMaterial(shared, base, { vertical: true, shade: true })), 1), o);
    m.uniforms.uSoft!.value = 3;
    m.uniforms.uNoiseAmp!.value = 3;
    return m;
  };
  // The stations: the most legible geometry in every frame (a light rim, bright clean edges).
  const mat = edged(tokens.stone.clone().multiplyScalar(1.4), { fill: 0.42, rim: 1, wire: 1 });
  const wire = { value: tokens.wire.clone() };
  mat.uniforms.uWire = wire;
  const deckMat = edged(tokens.stone, { fill: 0.08, rim: 0.12, wire: 0.3 });
  // The yard, pushed back: darker, sunk towards the fog's colour, faint edges.
  const yard = (c: Color) => c.lerp(tokens.fog, 0.8);
  const muted = (hex: string, k: number) => yard(tokens.stone.clone().lerp(new Color(hex), k));
  // Filled in the fog's tone (not black), with faint edges: silhouettes in the haze behind the lit stations.
  const dim = { fill: 0.3, rim: 0.04, wire: 0.07 };
  const tintMats = [edged(yard(tokens.stone.clone().multiplyScalar(0.7)), dim), edged(muted('#8a4a2e', 0.45), dim), edged(muted('#2f6a68', 0.45), dim), edged(muted('#2d3f6e', 0.5), dim)];
  const hullMat = edged(yard(tokens.stone.clone()), dim);
  const structures = [mat, deckMat, hullMat, ...tintMats];
  const geos: BufferGeometry[] = [];
  const meshOf = (g: BufferGeometry, m: ShaderMaterial, parent: Object3D = lane) => {
    geos.push(g);
    const x = new Mesh(g, m);
    x.frustumCulled = false;
    parent.add(x);
    return x;
  };

  // ── The deck and the cargo ship at Berth 4 (world frame). ──
  const db = new Builder();
  db.footprint(PIER, -2, DECK, 0.08);
  const yaw = Math.atan2(-A.z, A.x);
  meshOf(db.geometry(), deckMat, root);
  // The hull, in the yard's fogged tone: behind the yard it recedes with it (in the deck's near-black it stood as a
  // black slab over the upper half of the phones' long-lens frames).
  const hb = new Builder();
  const hullAt = at(HULL.a, HULL.n, 0);
  addShip(hb, { kind: 'supply', x: hullAt.x, z: hullAt.z, yaw, scale: HULL.scale });
  meshOf(hb.geometry(), hullMat, root);

  // ── The stations' fixed parts (lane frame). ──
  const sb = new Builder();
  // The gates, in and out: one post on the far side, the sign arm out over the lane, the sign, the booth (the barrier
  // arm moves: below).
  const gateAt = (a0: number, side: number) => {
    box(sb, a0, GATE.post, 0, 0.5, 1.5, 1.5, 0.48);
    box(sb, a0, GATE.post, 0, GATE.h, 0.7, 0.7, 0.56);
    // The sign arm, from the post's top out to over the lane's middle; a short strut under it.
    box(sb, a0, (GATE.post + LANE) / 2, GATE.sign[1], GATE.sign[1] + 0.6, 0.45, GATE.post - LANE + 0.4, 0.52);
    box(sb, a0, GATE.post - 1.4, GATE.sign[1] - 1.6, GATE.sign[1], 0.3, 0.3, 0.5);
    // The sign, above the lane's middle, facing the slip.
    box(sb, a0, LANE, GATE.sign[0], GATE.sign[1], GATE.signW, 0.3, 0.5);
    // The barrier's housing at the post's foot (the hinge side).
    box(sb, a0 - side * GATE.hinge, GATE.post, 0, 1.1, 0.8, 0.9, 0.54);
    // The booth, beside the post (far side).
    box(sb, a0 + side * GATE.booth, LANE + 8.2, 0, 3.2, 3.2, 3, 0.5);
    box(sb, a0 + side * GATE.booth, LANE + 8.2, 3.2, 3.5, 4, 3.8, 0.44);
  };
  gateAt(L.gate, GATE_SIDE.in);
  gateAt(L.api, GATE_SIDE.out);
  // The gantry's rails, behind the lane.
  for (const n of [RMG.n0, RMG.n1]) box(sb, (L.s3 + L.drop) / 2, n, 0, 0.3, L.drop - L.s3 + 2 * RMG.half + 8, 0.5, 0.4);
  // The arch: a portal behind the lane, its frame reaching over it to a front lintel (no posts on the camera's side).
  for (const s of [-1, 1]) {
    box(sb, L.arch + s * ARCH.half, LANE + ARCH.n, 0, ARCH.h, 0.6, 0.6, 0.56);
    box(sb, L.arch + s * ARCH.half, LANE, ARCH.h - 0.6, ARCH.h, 0.6, ARCH.n * 2 + 0.6, 0.52);
  }
  for (const n of [LANE - ARCH.n, LANE + ARCH.n]) box(sb, L.arch, n, ARCH.h - 0.8, ARCH.h, ARCH.half * 2 + 0.6, 0.6, 0.52);
  // The ledger's frame: two posts and a plinth.
  const ledgerTop = LEDGER.y0 + LEDGER.gap * (LINES.length - 1) + 1.1;
  for (const s of [-1, 1]) box(sb, L.ledger + s * (LEDGER.w / 2 + 0.4), LANE, 0, ledgerTop, 0.4, 0.4, 0.56);
  box(sb, L.ledger, LANE, 0, 0.5, LEDGER.w + 1.4, 1.6, 0.44);
  meshOf(sb.geometry(), mat);

  // ── The port around it (lane frame, dark): bollards, floodlight poles, the cranes at Berth 4, the stacks. ──
  const pb = new Builder();
  for (let a = -76; a <= 78; a += 12.8) {
    box(pb, a, 0.8, 0, 0.75, 0.55, 0.55, 0.5);
    box(pb, a, 0.8, 0.75, 0.95, 0.8, 0.8, 0.5);
  }
  /** Floodlights: [a, n, height]; their heads lean towards the lane. Fewer on phones. */
  const LAMPS: [number, number, number][] = [
    ...[-68, -34, 0, 34, 68].map((a): [number, number, number] => [a, LANE + 11, 18]),
    ...(phone ? [] : [-52, 2, 56].map((a): [number, number, number] => [a, 62, 22])),
    ...[-56, 6, 62].filter((_, i) => !phone || i === 1).map((a): [number, number, number] => [a, BERTH4 - 10, 24]),
  ];
  for (const [a, n, h] of LAMPS) {
    box(pb, a, n, 0, h, 0.45, 0.45, 0.5);
    box(pb, a, n - 0.9, h - 0.3, h + 0.3, 2.4, 1.6, 0.44);
  }
  // The ship-to-shore cranes: portal legs either side of the apron, a boom out over the ship and back over the land.
  for (const a0 of STS.at) {
    for (const s of [-1, 1]) {
      for (const n of [STS.nLand, STS.nSea]) box(pb, a0 + s * STS.half, n, 0, STS.portal, 1.2, 1.2, 0.46);
      box(pb, a0 + s * STS.half, (STS.nLand + STS.nSea) / 2, STS.portal - 1.5, STS.portal, 1.4, STS.nSea - STS.nLand + 1.2, 0.44);
      box(pb, a0 + s * STS.half, (STS.nLand + STS.nSea) / 2, 2, 3.2, 1.2, STS.nSea - STS.nLand, 0.42);
      // The boom's two girders, the apex and its stays.
      box(pb, a0 + s * 2.2, (STS.back + STS.out) / 2, STS.boom, STS.boom + 1.6, 1.1, STS.out - STS.back, 0.48);
      box(pb, a0 + s * 2.2, STS.nSea - 4, STS.portal, STS.apex, 0.9, 0.9, 0.46);
    }
    for (const n of [STS.nLand, STS.nSea]) box(pb, a0, n, STS.portal - 1.2, STS.portal, STS.half * 2 + 1.2, 1.2, 0.44);
    box(pb, a0, STS.nSea - 4, STS.apex - 1, STS.apex, 5.6, 1.2, 0.44);
    box(pb, a0, STS.back + 6, STS.boom + 1.6, STS.boom + 6, 6, 10, 0.5);
  }
  meshOf(pb.geometry(), deckMat);
  // Stay lines from the apex to the boom's ends.
  const stays: number[] = [];
  for (const a0 of STS.at)
    for (const s of [-1, 1]) {
      const apex = new Vector3(a0 + s * 2.2, STS.apex, -(STS.nSea - 4));
      for (const n of [STS.back + 2, STS.out - 2, STS.out - 22]) stays.push(apex.x, apex.y, apex.z, a0 + s * 2.2, STS.boom + 1.6, -n);
    }

  // Container stacks behind the lane: blocks of bays (12.2 m boxes along the berth) × rows, 1–4 high; a few tinted.
  const tints = [new Builder(), new Builder(), new Builder(), new Builder()];
  const rand = rng(51);
  const C = { l: 12.2, h: 2.6, d: 2.45 };
  // The nearest block stays low (one or two high) so the stations stand clear against it; the far ones rise to four.
  // The yard starts 25 m behind the lane, clear of the stations.
  const rowsN: [number, number][] = phone ? [[LANE + 28, 2], [LANE + 50, 3]] : [[LANE + 28, 2], [LANE + 47, 3], [LANE + 66, 4]];
  for (const [n0, most] of rowsN)
    for (let a0 = -70; a0 < 72; a0 += 5 * (C.l + 0.5) + 6) {
      for (let bay = 0; bay < 5; bay++)
        for (let row = 0; row < 6; row++) {
          const tall = 1 + Math.floor(rand() * most);
          for (let tier = 0; tier < tall; tier++) {
            const r = rand();
            const k = r < 0.86 ? 0 : r < 0.91 ? 1 : r < 0.96 ? 2 : 3;
            box(tints[k]!, a0 + bay * (C.l + 0.5) + C.l / 2, n0 + row * (C.d + 0.25), tier * C.h, (tier + 1) * C.h - 0.05, C.l, C.d, 0.3 + 0.08 * rand());
          }
        }
    }
  tints.forEach((b, i) => {
    if (b.pos.length) meshOf(b.geometry(), tintMats[i]!);
  });

  // ── Moving parts: the gate's arm, the container (and its doors), the gantry and its spreader, the working crane. ──
  // The barrier arms (in and out): hinged at the post, across the lane towards the camera (banded, so it reads as a
  // boom), swinging up to open.
  const ab = new Builder();
  const BANDS = 8;
  for (let i = 0; i < BANDS; i++) ab.box(0, ((i + 0.5) * GATE.arm) / BANDS, -0.2, 0.2, 0.34, GATE.arm / BANDS, i % 2 ? 0.24 : 0.68);
  const arm = meshOf(ab.geometry(), mat);
  arm.position.set(L.gate - GATE_SIDE.in * GATE.hinge, GATE.armY, -GATE.post);
  const armOut = new Mesh(arm.geometry, mat);
  armOut.frustumCulled = false;
  lane.add(armOut);
  armOut.position.set(L.api - GATE_SIDE.out * GATE.hinge, GATE.armY, -GATE.post);

  const container = new Group();
  lane.add(container);
  const cb = new Builder();
  {
    const [hl, hd] = [BOX.l / 2, BOX.d / 2];
    const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
    // Front, back, the far end and the roof; the left end is the doors'. Corner posts and rails.
    cb.quad(v(-hl, 0, hd), v(hl, 0, hd), v(hl, BOX.h, hd), v(-hl, BOX.h, hd), 0.5);
    cb.quad(v(hl, 0, -hd), v(-hl, 0, -hd), v(-hl, BOX.h, -hd), v(hl, BOX.h, -hd), 0.5);
    cb.quad(v(hl, 0, hd), v(hl, 0, -hd), v(hl, BOX.h, -hd), v(hl, BOX.h, hd), 0.48);
    cb.quad(v(-hl, BOX.h, -hd), v(-hl, BOX.h, hd), v(hl, BOX.h, hd), v(hl, BOX.h, -hd), 0.46);
    for (const x of [-hl, hl]) for (const z of [-hd, hd]) cb.box(x, z, 0, BOX.h, 0.35, 0.35, 0.56);
    for (const y of [0.15, BOX.h - 0.15]) for (const z of [-hd, hd]) cb.box(0, z, y - 0.15, y + 0.15, BOX.l, 0.3, 0.54);
    // Ribs on the long sides.
    for (let x = -hl + 1.3; x < hl - 1; x += 1.3) for (const z of [-hd - 0.05, hd + 0.05]) cb.box(x, z, 0.3, BOX.h - 0.3, 0.12, 0.1, 0.46);
  }
  meshOf(cb.geometry(), mat, container);
  const leafB = new Builder();
  leafB.box(0, -BOX.d / 4, 0.1, BOX.h - 0.1, 0.18, BOX.d / 2 - 0.05, 0.52);
  leafB.box(0.1, -BOX.d / 4, 0.4, BOX.h - 0.4, 0.06, 0.1, 0.6);
  const leafGeo = leafB.geometry();
  geos.push(leafGeo);
  const leaves = [1, -1].map((s) => {
    const m = new Mesh(leafGeo, mat);
    m.frustumCulled = false;
    m.position.set(-BOX.l / 2, 0, (s * BOX.d) / 2);
    m.scale.z = s;
    container.add(m);
    return m;
  });

  const rmg = new Group();
  lane.add(rmg);
  const gb = new Builder();
  for (const s of [-1, 1]) {
    for (const n of [RMG.n0, RMG.n1]) {
      gb.box(s * RMG.half, -n, 0, RMG.h, 0.7, 0.7, 0.52);
      gb.box(s * RMG.half, -n, 0, 1, 1.6, 1.6, 0.46);
    }
    // The girders, from the back legs out over the lane.
    gb.box(s * RMG.half, -(RMG.reach + RMG.n1) / 2, RMG.h - 1.2, RMG.h, 0.9, RMG.n1 - RMG.reach + 0.7, 0.5);
  }
  for (const n of [RMG.reach, RMG.n0, RMG.n1]) gb.box(0, -n, RMG.h - 1, RMG.h, RMG.half * 2 + 0.7, 0.7, 0.48);
  gb.box(0, -LANE, RMG.h - 2.6, RMG.h - 1.1, 3.4, 3.4, 0.58);
  meshOf(gb.geometry(), mat, rmg);
  const spreader = new Group();
  rmg.add(spreader);
  const spb = new Builder();
  spb.box(0, -LANE, 0, 0.6, BOX.l - 0.6, 1.2, 0.56);
  for (const s of [-1, 1]) spb.box((s * (BOX.l - 1.2)) / 2, -LANE, 0, 0.6, 0.6, BOX.d, 0.56);
  meshOf(spb.geometry(), mat, spreader);

  // The working crane (STS.at[0]): trolley on the boom, spreader on four falls, a container it moves ship ↔ apron.
  const sts = new Group();
  lane.add(sts);
  const trb = new Builder();
  trb.box(0, 0, 0, 1.6, 5, 4.5, 0.5);
  const trolley = meshOf(trb.geometry(), deckMat, sts);
  const stsSpread = new Group();
  sts.add(stsSpread);
  const ssb = new Builder();
  ssb.box(0, 0, 0, 0.5, 12, 2.4, 0.52);
  meshOf(ssb.geometry(), deckMat, stsSpread);
  const scb = new Builder();
  scb.box(0, 0, -C.h, -0.05, C.l, C.d, 0.4);
  const stsBox = meshOf(scb.geometry(), tintMats[1]!, sts);

  // Lines: the crane's stays; the gantry's and the crane's falls (updated each frame).
  const lineMat = new LineBasicMaterial({ color: tokens.wire.clone().multiplyScalar(0.5), toneMapped: false });
  const stayGeo = new BufferGeometry();
  stayGeo.setAttribute('position', new Float32BufferAttribute(stays, 3));
  geos.push(stayGeo);
  const stayLines = new LineSegments(stayGeo, lineMat);
  stayLines.frustumCulled = false;
  lane.add(stayLines);
  const falls = new Float32Array(8 * 2 * 3);
  const fallGeo = new BufferGeometry();
  fallGeo.setAttribute('position', new Float32BufferAttribute(falls, 3).setUsage(DynamicDrawUsage));
  geos.push(fallGeo);
  const fallLines = new LineSegments(fallGeo, lineMat);
  fallLines.frustumCulled = false;
  lane.add(fallLines);

  // ── Floodlights (late layer, additive): a soft sodium pool on the ground under each, and the lamp's glow. ──
  const lampMat = (pool: boolean) =>
    new ShaderMaterial({
      uniforms: { uColor: { value: SODIUM.clone() }, uGain: { value: 0 }, uSize: { value: pool ? 1 : 2.4 } },
      vertexShader: /* glsl */ `
        uniform float uSize;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          vUv = uv;
          ${
            pool
              ? `vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);`
              : `vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0); mv.xy += position.xy * uSize;`
          }
          vFade = exp(-length(mv.xyz) * 0.0045);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uGain;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          ${pool ? `float a = pow(max(0.0, 1.0 - r), 2.2) * 0.32;` : `float a = exp(-r * r * 9.0) * 1.6 + exp(-r * 3.5) * 0.25;`}
          a *= uGain * vFade;
          if (a <= 0.002) discard;
          gl_FragColor = vec4(uColor * a, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    });
  const poolMat = lampMat(true);
  const headMat = lampMat(false);
  const quad = new PlaneGeometry(1, 1);
  geos.push(quad);
  const pools = late(new InstancedMesh(quad, poolMat, LAMPS.length));
  const heads = late(new InstancedMesh(quad, headMat, LAMPS.length));
  {
    const d = new Object3D();
    LAMPS.forEach(([a, n, h], i) => {
      const r = h * 0.95;
      d.position.set(a, 0.06, -(n - 3));
      d.rotation.set(-Math.PI / 2, 0, 0);
      d.scale.set(r * 2, r * 2, 1);
      d.updateMatrix();
      pools.setMatrixAt(i, d.matrix);
      d.position.set(a, h - 0.4, -(n - 1.2));
      d.rotation.set(0, 0, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      heads.setMatrixAt(i, d.matrix);
    });
  }
  for (const m of [pools, heads]) {
    m.frustumCulled = false;
    m.renderOrder = 8;
    lane.add(m);
  }

  // ── The card: a document with text lines and a scan line; depth-tested (the container hides it). ──
  const cardGeo = new PlaneGeometry(CARD.w, CARD.h);
  geos.push(cardGeo);
  const cardMat = new ShaderMaterial({
    uniforms: {
      uAccent: shared.uAccent,
      uWire: shared.uWire,
      uHaze: shared.uHaze,
      uAlpha: { value: 0 },
      uScan: { value: -1 },
      uLit: { value: new Array(LINES.length).fill(0) },
      uGone: { value: new Array(LINES.length).fill(0) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uWire, uHaze;
      uniform float uAlpha, uScan;
      uniform float uLit[${LINES.length}];
      uniform float uGone[${LINES.length}];
      varying vec2 vUv;
      float box(vec2 p, vec2 lo, vec2 hi) {
        vec2 w = fwidth(p);
        vec2 a = smoothstep(lo - w, lo + w, p) * (1.0 - smoothstep(hi - w, hi + w, p));
        return a.x * a.y;
      }
      void main() {
        if (uAlpha <= 0.002) discard;
        vec2 w = fwidth(vUv);
        vec2 e = min(vUv, 1.0 - vUv) / max(w, vec2(1e-4));
        float border = 1.0 - smoothstep(0.8, 2.0, min(e.x, e.y));
        vec3 col = uHaze * 0.34 + uWire * 0.06 + uWire * 0.7 * border;
        float a = 0.66 + 0.34 * border;
        ${LINES.map(
          ([v, s, l], i) => `{
          float b = box(vUv, vec2(${s.toFixed(2)}, ${(v - 0.04).toFixed(3)}), vec2(${(s + l).toFixed(2)}, ${(v + 0.04).toFixed(3)}));
          vec3 lc = mix(uWire * 0.5, uAccent * 2.0, uLit[${i}] * (1.0 - 0.75 * uGone[${i}]));
          col = mix(col, lc, b);
          a = max(a, b);
        }`,
        ).join('\n')}
        if (uScan >= 0.0) {
          float d = vUv.y - uScan;
          float edge = exp(-abs(d) / max(0.01, w.y * 1.5));
          float wake = d > 0.0 ? exp(-d / 0.1) * 0.4 : 0.0;
          col += uAccent * (2.8 * edge + wake);
          a = max(a, edge);
        }
        gl_FragColor = vec4(col, a * uAlpha);
      }`,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    side: DoubleSide,
    toneMapped: false,
  });
  const card = late(new Mesh(cardGeo, cardMat));
  card.renderOrder = 9;
  card.frustumCulled = false;
  lane.add(card);

  // ── Glows (late layer, additive): rows, the padlock, the spreader's lamps, the arch's scan bar, the API lamp, the track. ──
  const ROWS = LINES.length;
  const LOCK_I = ROWS;
  const SPREAD_I = ROWS + 1;
  const SCAN_I = ROWS + 2;
  const API_I = ROWS + 3;
  const DASH_I = ROWS + 4;
  const DASHES = 5;
  const PUT_I = DASH_I + DASHES;
  const BAND_I = PUT_I + 1;
  const TRACK_I = BAND_I + 3;
  const SEGS = NODES.length - 1;
  /** The arms' tip lamps and the stop lines across the lane at each gate. */
  const TIP_I = TRACK_I + SEGS * 2;
  const STOP_I = TIP_I + 2;
  const NB = STOP_I + 2;
  const barGeo = new PlaneGeometry(1, 1);
  geos.push(barGeo);
  const aGlow = new InstancedBufferAttribute(new Float32Array(NB * 2), 2);
  barGeo.setAttribute('aGlow', aGlow);
  const barMat = new ShaderMaterial({
    uniforms: { uAccent: shared.uAccent, uWire: shared.uWire },
    vertexShader: /* glsl */ `
      attribute vec2 aGlow;   // intensity, kind (0 bar, 1 padlock, 2 bed: a faint wire line, 3 lamp: wire white)
      varying vec2 vUv;
      varying vec2 vGlow;
      void main() {
        vUv = uv;
        vGlow = aGlow;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uWire;
      varying vec2 vUv;
      varying vec2 vGlow;
      void main() {
        if (vGlow.x <= 0.002) discard;
        vec2 p = vUv - 0.5;
        float a;
        if (vGlow.y > 0.5 && vGlow.y < 1.5) {
          vec2 q = p * vec2(1.0, 1.3);
          vec2 w = fwidth(q);
          float lw = max(w.x, w.y) * 1.6 + 0.02;
          vec2 bd = abs(q - vec2(0.0, -0.14)) - vec2(0.3, 0.2);
          float body = 1.0 - smoothstep(0.0, lw, abs(max(bd.x, bd.y)));
          vec2 s = q - vec2(0.0, 0.06);
          float arch = s.y > 0.0 ? abs(length(s) - 0.19) : abs(abs(s.x) - 0.19) + max(0.0, -s.y - 0.02) * 10.0;
          float shackle = 1.0 - smoothstep(0.0, lw, arch);
          float hole = 1.0 - smoothstep(0.0, lw * 2.0, length(q - vec2(0.0, -0.14)) - 0.03);
          a = max(max(body, shackle), hole);
        } else {
          vec2 d = abs(p) * 2.0;
          a = (1.0 - smoothstep(0.55, 1.0, d.y)) * (1.0 - smoothstep(0.96, 1.0, d.x));
          a *= 0.75 + 0.25 * (1.0 - d.y);
        }
        if (a <= 0.003) discard;
        vec3 col;
        if (vGlow.y > 1.5 && vGlow.y < 2.5) col = uWire * 0.5 * vGlow.x;
        else if (vGlow.y > 0.5) col = uWire * vGlow.x;
        else col = mix(uWire * 0.6, uAccent * 1.6, clamp(vGlow.x, 0.0, 1.0)) * max(vGlow.x, 0.35);
        gl_FragColor = vec4(col * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    toneMapped: false,
  });
  const bars = late(new InstancedMesh(barGeo, barMat, NB));
  bars.frustumCulled = false;
  bars.renderOrder = 10;
  lane.add(bars);
  const dummy = new Object3D();
  const FACING = new Quaternion();
  const FLAT = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  /** A bar in the lane frame at (a, n, y), facing the slip (or lying flat). */
  const setBar = (i: number, a: number, n: number, y: number, w: number, h: number, glow: number, kind = 0, q: Quaternion = FACING) => {
    dummy.position.set(a, y, -n);
    dummy.quaternion.copy(q);
    dummy.scale.set(Math.max(1e-3, w), Math.max(1e-3, h), 1);
    dummy.updateMatrix();
    bars.setMatrixAt(i, dummy.matrix);
    aGlow.setXY(i, glow, kind);
  };
  const hideBar = (i: number) => setBar(i, 0, 0, -1e4, 0, 0, 0);
  const setRun = (i: number, a0: number, a1: number, glow: number, kind: number) =>
    setBar(i, (a0 + a1) / 2, LANE, 0.05 + (kind === 2 ? 0 : 0.02), a1 - a0, kind === 2 ? 0.3 : 0.45, glow, kind, FLAT);

  // ── The serve beam: a short ribbon along the lane. ──
  const beam = createRibbon(shared, 24, shared.uAccent, shared.uAccent);
  beam.mesh.renderOrder = 11;
  root.add(late(beam.mesh));

  // ── Tags: the six labels, and the hash beside the card (label only, small, faint). ──
  const LABELS = ['PRESIGNED PUT', 'S3 · PRIVATE', 'OBJECTCREATED', 'REKOGNITION', 'DYNAMODB', 'API', HEX];
  const T = { put: 0, s3: 1, event: 2, ocr: 3, db: 4, api: 5, hex: 6 } as const;
  const tags = new TagLayer(shared, LABELS.length, LABELS);
  for (const m of tags.meshes) root.add(m);

  // ── Picks: the lane's two halves open the chapter. ──
  const PICK_OFF = 31;
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  geos.push(pickGeo);
  const pickBox = (a0: number, a1: number, h: number) => {
    const m = new Mesh(pickGeo, pickMat);
    m.position.set((a0 + a1) / 2, h / 2, -LANE);
    m.scale.set(a1 - a0, h, 18);
    lane.add(m);
    return m;
  };
  const picks = [pickBox(L.gate - 10, L.drop + 8, RMG.h + 2), pickBox(L.drop + 8, L.out, ARCH.h + 2)];

  // ── Corners (world) for the tags' boxes. ──
  const boxOf = (a0: number, a1: number, n0: number, n1: number, y0: number, y1: number) =>
    [a0, a1].flatMap((a) => [n0, n1].flatMap((n) => [y0, y1].map((y) => at(a, n, y))));
  const archBox = boxOf(L.arch - ARCH.half, L.arch + ARCH.half, LANE - ARCH.n, LANE + ARCH.n, 0, ARCH.h);
  const ledgerBox = boxOf(L.ledger - LEDGER.w / 2, L.ledger + LEDGER.w / 2, LANE - 0.5, LANE + 0.5, 0, ledgerTop);
  const apiBox = boxOf(L.api - GATE.signW / 2, L.api + GATE.signW / 2, LANE - 1, GATE.post, 0, GATE.h);
  const gateBox = boxOf(L.gate - GATE.signW / 2, L.gate + GATE.signW / 2, LANE - 1, GATE.post, 0, GATE.h);
  /** The entry gate with its booth (phones' bare end-view label goes clear of both). */
  const gateBoothBox = boxOf(L.gate + GATE_SIDE.in * (GATE.booth + 2), L.gate + GATE.signW / 2, LANE - 1, LANE + 9.7, 0, GATE.h);
  /** Moving boxes, refreshed per frame: the container, the gantry's head. */
  const boxAt = (a: number, n: number, y: number, ha: number, hn: number, h: number) => boxOf(a - ha, a + ha, n - hn, n + hn, y, y + h);
  const cardCorners = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

  // ── State. ──
  const beats = createBeats({ name: 'port', cues: CUES, minS: MIN_S, rush: 'rise', finale: 0.9 });
  const st = {
    hover: 0,
    /** The working crane's own clock (it pauses under reduced motion). */
    crane: 0,
  };
  const v = new Vector3();
  const w2 = new Vector3();

  const cue = (f: LandmarkFrame, k: (typeof CUES)[number] | 'rise') => beats.cue(f, k);
  const scrollPhase = (f: LandmarkFrame, u = f.u) => beats.scrollPhase(f, u);

  /**
   * Everything that moves, from the phase: the arm, the doors, the gantry and the container (with the card inside),
   * the card itself. Returns the card's alpha (before the loop's fade) and where it is (lane frame).
   */
  const READ_AT = 0.42;
  const place = (p: number) => {
    const t = (k: number) => MathUtils.clamp(p - k, 0, 1);
    // Beat 0: the card glides in from the left; the arm lifts as it comes, and drops behind it.
    const t0 = t(0);
    arm.rotation.x = -MathUtils.degToRad(80) * (span(t0, 0.2, 0.42) * (1 - span(t0, 0.78, 0.95)));
    // Beat 5: the outbound arm lifts for the served beam, and drops behind it.
    const t5 = t(5);
    armOut.rotation.x = -MathUtils.degToRad(80) * (span(t5, 0.28, 0.42) * (1 - span(t5, 0.74, 0.9)));
    // Beat 1: in through the open doors; they close; the padlock shows.
    const t1 = t(1);
    const doors = 1 - span(t1, 0.6, 0.82);
    leaves.forEach((m, i) => (m.rotation.y = (i ? -1 : 1) * MathUtils.degToRad(100) * doors));
    // Beat 2: the spreader comes down onto the container, lifts it, the gantry runs it along the rails, sets it down.
    const t2 = t(2);
    // Timed so the container is halfway along at the beat's middle (where the camera's key for it sits).
    const lifted = span(t2, 0.13, 0.27) * (1 - span(t2, 0.73, 0.86));
    const gx = MathUtils.lerp(L.s3, L.drop, span(t2, 0.27, 0.73));
    rmg.position.set(gx, 0, 0);
    // The spreader rests high; it comes down to the box's roof, carries it, sets it down, and goes back up.
    const rest = RMG.h - 3.4;
    spreader.position.y =
      p < 2 || p >= 3 ? rest : t2 < 0.13 ? MathUtils.lerp(rest, BOX.h, span(t2, 0.0, 0.12)) : t2 < 0.88 ? BOX.h + lifted * RMG.lift : MathUtils.lerp(BOX.h, rest, span(t2, 0.88, 1));
    container.position.set(gx, lifted * RMG.lift, -LANE);
    // The card.
    const c = { a: L.gate - 18, y: CARD_Y, alpha: 0 };
    if (p <= 0) return c;
    if (p < 1) {
      c.a = MathUtils.lerp(L.gate - 18, L.gate + 8, span(t0, 0.02, 0.95));
      c.alpha = smooth(0, 0.08, t0);
    } else if (p < 3) {
      c.a = p < 2 ? MathUtils.lerp(L.gate + 8, L.s3 + 1.5, span(t1, 0.04, 0.56)) : gx + 1.5;
      c.y = CARD_Y + (p < 2 ? 0 : lifted * RMG.lift);
      c.alpha = 1;
    } else if (p < 4) {
      // Beat 3: up out of the container's roof, along to the arch, through it slowly while it is read.
      const t3 = t(3);
      const rise = span(t3, 0, 0.18);
      const go = span(t3, 0.16, READ_AT);
      // Overlapping the glide in, so the card never stops (nor the camera following it).
      const through = smooth(READ_AT - 0.12, 1, t3);
      c.a = MathUtils.lerp(L.drop + 1.5, L.arch - 1.2, go) + 2.4 * through;
      c.y = MathUtils.lerp(CARD_Y, BOX.h + CARD.h / 2 + 0.9, rise) - (BOX.h + 0.9 - 1.1) * span(t3, 0.2, READ_AT);
      c.alpha = 1;
    } else {
      // Beat 4 on: out of the arch to rest on the lane short of the ledger.
      c.a = MathUtils.lerp(L.arch + 1.2, L.arch + 9, span(t(4), 0, 0.2));
      c.y = CARD_Y + 0.4;
      c.alpha = 1;
    }
    return c;
  };
  const cardPos = new Vector3();
  /** A point on the card (u, v in 0..1), lane frame. */
  const onCardLocal = (u: number, vv: number, out: Vector3) => out.set(cardPos.x + (u - 0.5) * CARD.w, cardPos.y + (vv - 0.5) * CARD.h, cardPos.z + 0.05);
  const toWorld = (p: Vector3) => p.applyMatrix4(lane.matrix);

  /** Each step's label: active from its start to its end, then done (dimmed); at the end every label stands. */
  const DONE = 0.5;
  const DIAGRAM = 0.82;
  const STEPS: Record<keyof typeof T, [number, number]> = {
    put: [0.1, 1],
    s3: [1, 2],
    event: [2, 3],
    ocr: [3.15, 4],
    db: [4, 5],
    api: [5, 6],
    hex: [3.5, 4],
  };

  /**
   * Where the action is along the lane at scroll phase S (the card; while it is stored, between it and the ledger; then
   * the served beam's head). Continuous and never decreasing, so the camera that follows it only runs forwards.
   */
  const actionAt = (S: number) => {
    const k = Math.min(BEATS, Math.floor(S));
    const t = S - k;
    const store = (x: number) => MathUtils.lerp(MathUtils.lerp(L.arch + 1.2, L.arch + 9, span(x, 0, 0.2)), L.ledger, 0.5 * smooth(0.1, 0.9, x));
    switch (k) {
      case 0:
        return Math.max(MathUtils.lerp(L.gate - 18, L.gate + 8, span(t, 0.02, 0.95)), L.gate - 6);
      case 1:
        return MathUtils.lerp(L.gate + 8, L.s3 + 1.5, span(t, 0.04, 0.56));
      case 2:
        return MathUtils.lerp(L.s3 + 1.5, L.drop + 1.5, span(t, 0.27, 0.73));
      case 3:
        return MathUtils.lerp(L.drop + 1.5, L.arch - 1.2, span(t, 0.16, READ_AT)) + 2.4 * smooth(READ_AT - 0.12, 1, t);
      case 4:
        return store(t);
      case 5:
        // The beam runs to the outbound gate; the camera stays on the gate as the arm lifts, the beam passes and the
        // arm settles.
        return MathUtils.lerp(store(1), L.api + 2, smooth(0.1, 0.5, t));
      default:
        return L.api + 2;
    }
  };
  /** Reduced motion: the stations of the final state, one per beat, eased from each to the next. */
  const SETTLED = [L.gate, L.drop - 4, L.drop, L.arch, (L.arch + L.ledger) / 2 + 2, L.api, L.out - 8];
  const settledAt = (S: number) => {
    const k = Math.min(BEATS - 1, Math.floor(S));
    return MathUtils.lerp(SETTLED[k]!, SETTLED[k + 1]!, smooth(0.3, 1, S - k));
  };
  /**
   * The fitted keys' camera offsets along the lane from their action (route.ts PORT_TRACK): the camera's position along
   * the lane at each key, from the route's own path (no rig), less the key's action point; never decreasing (the
   * framing only moves from right of the teaser to the middle). Cached per viewport.
   */
  let offCache: { key: string; off: number[] } | null = null;
  const offsetsFor = (f: LandmarkFrame) => {
    const portrait = (f.camera as PerspectiveCamera).aspect < 1;
    const res = shared.uResolution.value;
    const key = `${portrait}:${res.x}x${res.y}`;
    if (offCache?.key !== key) {
      const off = PORT_TRACK.map(([d, a]) => ctx.shotAt(f.entry.dwellStart + d, portrait).pos.clone().sub(O).dot(A) - a);
      for (let i = 1; i < off.length; i++) off[i] = Math.max(off[i]!, off[i - 1]!);
      offCache = { key, off };
    }
    return offCache.off;
  };
  /** The offset at vh into the dwell, eased between keys as the camera's path samples them (camera.ts). */
  const offsetAt = (off: number[], d: number) => {
    const K = PORT_TRACK;
    if (d <= K[0]![0]) return off[0]!;
    for (let i = 1; i < K.length; i++)
      if (d <= K[i]![0]) {
        const tt = (d - K[i - 1]![0]) / (K[i]![0] - K[i - 1]![0]);
        return MathUtils.lerp(off[i - 1]!, off[i]!, MathUtils.lerp(tt, tt * tt * (3 - 2 * tt), 0.65));
      }
    return off.at(-1)!;
  };

  return {
    root,
    picks,
    camera(f, cam) {
      // Side-on tracking: the route's fitted keys centre the action at each beat's middle and set the distance, height
      // and lens; along the lane the camera follows the action itself, so the card (then the rows, the beam) stays where
      // the fit put it. Eases out from \`done\` into the crane rise.
      const e = f.entry;
      if (f.u < e.dwellStart || f.u > e.end) return;
      // The camera waits for what shows (beats.ts): while a beat is still playing behind scroll, the route's camera
      // where scroll would show it; the crane rise (from \`rise\`) only once the API beat has played.
      const u = beats.cameraU(f);
      if (u < f.u - 1e-3) {
        const held = ctx.shotAt(u, (f.camera as PerspectiveCamera).aspect < 0.9);
        cam.pos.copy(held.pos);
        cam.target.copy(held.target);
        cam.fov = held.fov;
      }
      // (Phones let the lane tracking go within the rise's first 10 vh: their rise turns round to look down the lane,
      // and tracking the API gate's place along it dragged the lane off the frame's right edge mid-turn (S13). Desktop's
      // rise stays nearly side-on, so its tracking eases out over the whole rise, as approved.)
      const portrait = (f.camera as PerspectiveCamera).aspect < 0.9;
      const w = 1 - smooth(cue(f, 'rise'), portrait ? Math.min(e.end, cue(f, 'rise') + 10) : e.end, u);
      // Along the lane: the action plus the fit's offset from it (both never decrease, so neither does the camera).
      // Reduced motion shows the final state throughout: the camera steps along its stations as they stand (the
      // container already set down under the gantry), each beat's at its middle.
      const S = scrollPhase(f, u);
      const act = f.reduced ? settledAt(S) : actionAt(S);
      const want = act + offsetAt(offsetsFor(f), u - e.dwellStart);
      const d = (want - cam.pos.clone().sub(O).dot(A)) * w;
      cam.pos.addScaledVector(A, d);
      cam.target.addScaledVector(A, d);
    },
    update(f) {
      city.frame(f, O, 3);
      const e = f.entry;
      const visible = f.u >= e.start - 1 || f.dwell > 0;
      root.visible = visible;
      if (!visible) return;
      const motion = !f.reduced;

      // ── Reveal: wire, scan, solid over the approach's second half; the lamps come up with it. ──
      const r = f.dwell > 0 ? 1 : smooth(0.45, 1, f.approach);
      for (const m of structures) {
        const u = m.uniforms;
        u.uOrigin!.value.copy(at(L.gate, LANE, 0, v));
        u.uDraw!.value = -2 + 260 * smooth(0, 0.5, r);
        u.uScan!.value = -3 + 260 * smooth(0.25, 0.8, r);
        u.uBuild!.value = -3 + 260 * smooth(0.45, 1, r);
      }
      poolMat.uniforms.uGain!.value = smooth(0.6, 1, r);
      headMat.uniforms.uGain!.value = smooth(0.5, 0.9, r);
      st.hover += ((f.hovered ? 1 : 0) - st.hover) * (f.reduced ? 1 : 1 - Math.exp(-f.dt * 8));
      wire.value.copy(tokens.wire).lerp(shared.uAccent.value, st.hover * 0.8);

      // ── The phase: scroll, with real-time minimums; catch-up on leaving; the parked loop (the beat in view) (beats.ts). ──
      const bs = beats.update(f);
      const S = scrollPhase(f);
      const p = bs.p;
      const fade = bs.fade;
      const k = Math.min(BEATS - 1, Math.floor(p));
      const bt = p - k;

      // ── Moving parts and the card. ──
      const c = place(p);
      cardPos.set(c.a, c.y, -LANE);
      card.position.copy(cardPos);
      const cardAlpha = c.alpha * fade;
      card.visible = cardAlpha > 0.002;
      cardMat.uniforms.uAlpha!.value = cardAlpha;
      const lit = cardMat.uniforms.uLit!.value as number[];
      const gone = cardMat.uniforms.uGone!.value as number[];
      // Read: in the arch, the scan sweeps down; each line lights as it passes.
      const scanT = p >= 3 && p < 4 ? smooth(READ_AT + 0.02, 0.96, bt) : -1;
      const scanY = scanT >= 0 ? 1 - scanT : -1;
      cardMat.uniforms.uScan!.value = motion && scanT > 0 && scanT < 1 ? scanY : -1;
      LINES.forEach(([lv], i) => {
        lit[i] = p >= 4 ? 1 : scanT >= 0 ? smooth(lv + 0.04, lv - 0.02, scanY) : 0;
        gone[i] = p >= 4 ? smooth(0.22 + i * 0.13, 0.32 + i * 0.13, p >= 5 ? 1 : p - 4) : 0;
      });

      // The working crane: ship → apron, then back (its own clock; still under reduced motion).
      if (motion) st.crane += f.dt;
      {
        const T2 = (st.crane % (STS_LOOP * 2)) / STS_LOOP;
        const out = T2 < 1;
        const q = out ? T2 : T2 - 1;
        // From one end: lower, pick, lift, travel, lower, release, lift, wait.
        const from = out ? STS.out - 14 : STS.nLand + 4;
        const to = out ? STS.nLand + 4 : STS.out - 14;
        const fromY = out ? 13 : C.h;
        const toY = out ? C.h : 13;
        const high = STS.boom - 6;
        const travel = span(q, 0.32, 0.62);
        const n = MathUtils.lerp(from, to, travel);
        let y = high;
        if (q < 0.32) y = MathUtils.lerp(high, fromY + C.h, span(q, 0.02, 0.14) * (1 - span(q, 0.2, 0.32)));
        else if (q > 0.62) y = MathUtils.lerp(high, toY + C.h, span(q, 0.64, 0.78) * (1 - span(q, 0.86, 0.98)));
        sts.position.set(STS.at[0]!, 0, 0);
        trolley.position.set(0, STS.boom - 1.6, -n);
        stsSpread.position.set(0, y, -n);
        // The container rides with the spreader from the pick to the release; else it waits where it was put.
        const carried = q > 0.14 && q < 0.86;
        if (carried) stsBox.position.set(0, y, -n);
        else stsBox.position.set(0, (q <= 0.14 ? fromY : toY) + C.h, -(q <= 0.14 ? from : to));
        // The falls: four lines from the trolley to the spreader; then the gantry's four.
        const pt = (i: number, x: number, yy: number, z: number) => falls.set([x, yy, z], i * 3);
        let i = 0;
        for (const s of [-1, 1])
          for (const sz of [-0.9, 0.9]) {
            pt(i++, STS.at[0]! + s * 1.8, STS.boom - 1.6, -n + sz);
            pt(i++, STS.at[0]! + s * 1.8, y + 0.5, -n + sz);
          }
        const rx = rmg.position.x;
        for (const s of [-1, 1])
          for (const sz of [-1.2, 1.2]) {
            pt(i++, rx + s * 1.2, RMG.h - 2.6, -LANE + sz);
            pt(i++, rx + s * 4.5, spreader.position.y + 0.6, -LANE + sz * 1.6);
          }
        fallGeo.attributes.position!.needsUpdate = true;
      }

      // ── Glows. ──
      // The padlock on the doors once they have sealed (wire, not the accent).
      const sealed = p >= 2 ? 1 : smooth(0.8, 0.92, Math.max(0, p - 1));
      const cx = container.position.x;
      const cy = container.position.y;
      if (sealed > 0.01) setBar(LOCK_I, cx - BOX.l / 2 - 0.25, LANE - BOX.d / 2 + 0.9, cy + BOX.h * 0.55, 1.4, 1.7, 0.75 * sealed * fade, 1, new Quaternion().setFromAxisAngle(UP, -Math.PI / 2));
      else hideBar(LOCK_I);
      // The spreader's lamps: the event (a white flash as it fires, steady while it carries).
      const ev = p >= 2 && p < 3 ? (smooth(0, 0.08, bt) * (1 - smooth(0.9, 1, bt))) * (0.6 + 0.4 * Math.exp(-bt * 6)) : 0;
      if (ev > 0.01) setBar(SPREAD_I, rmg.position.x, LANE - 0.8, spreader.position.y - 0.15, BOX.l - 1, 0.35, ev * fade, 3);
      else hideBar(SPREAD_I);
      // The arch's scan bar: follows the scan line down the card while it is read.
      if (scanT > 0 && scanT < 1 && motion) setBar(SCAN_I, L.arch, LANE - ARCH.n - 0.2, cardPos.y + (scanY - 0.5) * CARD.h, ARCH.half * 2, 0.22, 0.9 * fade, 3);
      else hideBar(SCAN_I);
      // The outbound gate's lamp: on once the beam has passed.
      const apiOn = p >= 5 ? (motion && p < BEATS ? smooth(0.4, 0.5, bt) : 1) : 0;
      const signY = (GATE.sign[0] + GATE.sign[1]) / 2;
      setBar(API_I, L.api, LANE - 0.2, signY, GATE.signW - 0.8, 0.5, (0.25 + 0.65 * apiOn) * fade, 3);
      // The entry gate's sign: lit while the card comes in, dim after.
      const putOn = p < 1 ? (motion ? span(bt, 0.1, 0.3) : 1) : 0.4;
      setBar(PUT_I, L.gate, LANE - 0.2, signY, GATE.signW - 0.8, 0.5, (0.25 + 0.65 * putOn) * fade, 3);
      // The arms' tip lamps (riding the arm as it swings) and a stop line across the lane under each.
      [arm, armOut].forEach((m, i) => {
        const th = -m.rotation.x;
        setBar(TIP_I + i, m.position.x, GATE.post - GATE.arm * Math.cos(th), GATE.armY + GATE.arm * Math.sin(th), 0.55, 0.55, 0.8 * fade, 3);
        setBar(STOP_I + i, i ? L.api : L.gate, LANE, 0.05, 0.45, 7.5, 0.7 * fade, 2, FLAT);
      });
      // The lane: a lit band (wire, not the accent) with bright edges, so it reads as the pipeline's road.
      setBar(BAND_I, (NODES[0]! + L.out) / 2, LANE, 0.03, L.out - NODES[0]!, 7.5, 0.22 * fade, 2, FLAT);
      for (const e of [0, 1]) setBar(BAND_I + 1 + e, (NODES[0]! + L.out) / 2, LANE + (e ? 3.75 : -3.75), 0.04, L.out - NODES[0]!, 0.14, 0.9 * fade, 2, FLAT);
      // The truck lane's dashes, past the outbound gate.
      for (let d = 0; d < DASHES; d++) {
        const a0 = L.api + 3 + d * 3.6;
        setBar(DASH_I + d, a0 + 0.9, LANE + 3.2, 0.05, 1.8, 0.25, 0.5 * fade, 2, FLAT);
      }
      // The track: its bed, and each run lit as its beat carries the card (or the event, or the beam) along it.
      for (let s = 0; s < SEGS; s++) {
        const a0 = NODES[s]!;
        const a1 = NODES[s + 1]!;
        setRun(TRACK_I + s * 2, a0, a1, 0.55 * fade, 2);
        const [b, r0, r1] = RUNS[s]!;
        const run = motion ? (p >= b + 1 ? 1 : p < b ? 0 : smooth(r0, r1, p - b)) : p >= BEATS ? 1 : 0;
        if (run > 0.001) setRun(TRACK_I + s * 2 + 1, a0, MathUtils.lerp(a0, a1, run), (run < 1 ? 0.95 : 0.6) * fade, 0);
        else hideBar(TRACK_I + s * 2 + 1);
      }
      // Store: each read line lifts off the card and stacks in the ledger.
      for (let i = 0; i < ROWS; i++) {
        const [lv, ls, ll] = LINES[i]!;
        const tt = p >= 5 ? 1 : p >= 4 ? smooth(0.22 + i * 0.13, 0.42 + i * 0.13, p - 4) : 0;
        if (tt <= 0 || (!motion && p < BEATS)) {
          hideBar(i);
          continue;
        }
        onCardLocal(ls + ll / 2, lv, v);
        w2.set(L.ledger, LEDGER.y0 + LEDGER.gap * i, -LANE + 0.6);
        const kk = ease(tt);
        const pos = v.lerp(w2, kk);
        pos.y += Math.sin(kk * Math.PI) * 2.5;
        const width = MathUtils.lerp(ll * CARD.w, LEDGER.w, kk);
        let glow = tt < 1 ? 1.3 : 0.55;
        if (i === ROWS - 1 && p >= 5) glow += 0.9 * Math.exp(-((p - 5.12) ** 2) / 0.006);
        setBar(i, pos.x, -pos.z, pos.y, width, LEDGER.row, glow * fade);
      }
      bars.instanceMatrix.needsUpdate = true;
      aGlow.needsUpdate = true;

      // ── Serve: the top row's beam runs the lane out through the outbound gate. ──
      const bt5 = p >= 5 && p < BEATS ? bt : -1;
      const head = smooth(0.12, 0.85, bt5);
      const beamOn = motion && bt5 >= 0.12 && bt5 < 1;
      beam.mesh.visible = beamOn;
      if (beamOn) {
        const ha = MathUtils.lerp(L.ledger, L.out, head);
        const ta = Math.max(L.ledger, ha - BEAM.tail);
        beam.setPoints((s, out) => at(MathUtils.lerp(ta, ha, s), LANE, BEAM.y, out));
        const H = (f.camera as { userData: { height?: number } }).userData.height ?? 900;
        beam.material.uniforms.uWidth!.value = Math.max(3, H / 180) * f.pixelRatio;
        beam.material.uniforms.uGain!.value = (1 - smooth(0.85, 1, bt5)) * fade;
      }

      // ── Tags: the active step full, done steps dimmed, every label at the end. ──
      const cam = f.camera as PerspectiveCamera;
      cam.updateMatrixWorld();
      const res = shared.uResolution.value;
      const frozen = !motion;
      const dpr = f.pixelRatio;
      // (Not from far off: the night sky looks back over the city from ~3 km, where the labels would float over the lights.)
      const show = fade > 0.5 && cam.position.distanceTo(O) < TAG_FAR;
      const diagram = frozen ? 1 : smooth(BEATS - 0.1, BEATS, p);
      const scale = phone ? 0.8 : 1;
      // Phones, the wide end view: the stations stand close on a narrow screen; labels alone (no brackets), smaller.
      const bare: { bracket?: false; scale?: number } = phone && diagram > 0.5 ? { bracket: false, scale: 0.8 } : {};
      const tag = (key: keyof typeof T, b: { cx: number; cy: number; hx: number; hy: number; behind?: boolean }, extra: Partial<TagState> = {}): TagState | null => {
        const [from, to] = STEPS[key];
        if (!show || (!frozen && p < from) || (frozen && p < BEATS)) return null;
        const active = !frozen && p < to;
        const age = frozen ? 9 : (p - from) * 2;
        const done = active ? 1 : MathUtils.lerp(DONE, DIAGRAM, diagram);
        return {
          ...b,
          age,
          row: T[key],
          altRow: T[key],
          altAge: active ? age : -1,
          level: frozen ? DIAGRAM : active ? 1 - (1 - DONE) * smooth(to - 0.12, to, p) : done,
          priority: active ? 3 : 2,
          hidden: b.behind,
          canFlip: true,
          scale,
          ...extra,
          ...bare,
        };
      };
      /**
       * Phones, the end view (labels without brackets): each label beside its station, in the open deck left of the lane
       * (the entry gate's, near the frame's left edge, and OBJECTCREATED, so it never meets the container's, go right), never over the geometry.
       */
      const GAP = 8 * dpr;
      const beside = (key: keyof typeof T, b: ReturnType<typeof projectBox>, right = false) => {
        if (!('bracket' in bare)) return b;
        const { w, h } = tags.labelSize(T[key], dpr, bare.scale);
        return { ...b, cx: right ? b.cx + b.hx + GAP : b.cx - b.hx - GAP - w, cy: b.cy + h / 2, hx: 0, hy: 0 };
      };
      tags.set(T.put, tag('put', beside('put', projectBox('bracket' in bare ? gateBoothBox : gateBox, cam, res), true)));
      // Every label keeps its own room (no shared groups): nothing overlaps, at any size.
      const end = diagram > 0.5;
      // At the end the container's label goes under it and OBJECTCREATED over the gantry's top, so the two never meet.
      tags.set(T.s3, tag('s3', beside('s3', projectBox(boxAt(cx, LANE, cy, BOX.l / 2, BOX.d / 2, BOX.h), cam, res)), end ? { preferBelow: true } : {}));
      // OBJECTCREATED on the gantry's head (over the container's label); bare (phones, the end view), on its legs above
      // the spreader, clear of the gate's label beyond it.
      const evBox = 'bracket' in bare ? boxAt(rmg.position.x, (RMG.n0 + RMG.n1) / 2, RMG.h - 3, RMG.half, (RMG.n1 - RMG.n0) / 2, 3) : end ? boxAt(rmg.position.x, (RMG.reach + RMG.n1) / 2, RMG.h - 1.2, RMG.half, (RMG.n1 - RMG.reach) / 2, 1.2) : boxAt(rmg.position.x, (RMG.reach + RMG.n1) / 2, RMG.h - 2.6, RMG.half, (RMG.n1 - RMG.reach) / 2, 2.6);
      tags.set(T.event, tag('event', beside('event', projectBox(evBox, cam, res), true)));
      tags.set(T.ocr, tag('ocr', beside('ocr', projectBox(archBox, cam, res))));
      if (!frozen && show && p >= STEPS.hex[0] && p < STEPS.hex[1]) {
        const hp = projectBox([toWorld(onCardLocal(1.35, 0.62, v))], cam, res);
        tags.set(T.hex, { ...hp, hx: 0, hy: 0, age: (p - STEPS.hex[0]) * 2, row: T.hex, bracket: false, reveal: smooth(3.5, 3.95, p), level: 0.42, scale: 0.75, priority: 0, hidden: hp.behind });
      } else tags.set(T.hex, null);
      tags.set(T.db, tag('db', beside('db', projectBox(ledgerBox, cam, res))));
      tags.set(T.api, tag('api', beside('api', projectBox(apiBox, cam, res))));
      tags.end(f.dt, dpr, frozen);
      for (const pk of picks) pk.layers.set(f.active && f.dwell > 0 ? 0 : PICK_OFF);

      // ?debug: the phase, the card (screen) and the drawn tags, for review.
      if (journey.traceShot) {
        cardCorners.forEach((q, i) => toWorld(onCardLocal(i & 1 ? 1 : 0, i & 2 ? 1 : 0, q)));
        const cb2 = projectBox(cardCorners, cam, res);
        (journey as unknown as { __portRoot: unknown }).__portRoot = root;
        // fitCheck()'s hard check: once the teaser has gone (route.ts PORT_CLEAR) and until \`rise\`, the action (the
        // card, the rows, the beam; reduced motion, the station) within 6% of the centre across and 12% up and down.
        const S2 = scrollPhase(f);
        const ap = projectBox([at(f.reduced ? settledAt(S2) : actionAt(bs.p), LANE, 4.5, w2)], cam, res);
        const act = { x: ap.cx / res.x, y: 1 - ap.cy / res.y };
        const required = f.u >= e.dwellStart + PORT_CLEAR && f.u < cue(f, 'rise');
        // Before then: in frame, and clear of the teaser's text block.
        const inDwell = f.u >= e.dwellStart && f.u <= e.end;
        const av = journey.avoid;
        const px = act.x * innerWidth;
        const py = act.y * innerHeight; // (act.y is from the top: projectBox's cy runs up from the bottom)
        const under = !!av && px > av.x0 && px < av.x1 && py > av.y0 && py < av.y1;
        const centred = Math.abs(act.x - 0.5) <= 0.06 && Math.abs(act.y - 0.5) <= 0.12;
        const inFrame = act.x > 0.05 && act.x < 0.95 && act.y > 0.05 && act.y < 0.95;
        // (Only while the port is the active entry: the next stop sets its own.)
        if (f.active) (journey as unknown as { __action: unknown }).__action = () =>
          inDwell ? { x: +act.x.toFixed(3), y: +act.y.toFixed(3), required, ok: required ? centred : inFrame && !under } : null;
        (journey as unknown as { __port: unknown }).__port = {
          p,
          scroll: S,
          loop: bs.loop,
          camU: beats.st.cam,
          fade,
          card: { x: cb2.cx / res.x, y: 1 - cb2.cy / res.y, h: (2 * cb2.hy) / res.y, alpha: cardAlpha },
          lane: { a: (() => { const q = cam.position.clone().sub(O); return q.dot(A); })(), n: cam.position.clone().sub(O).dot(N) },
          tags: tags.boxes,
          edge: tags.edgeHidden.map((i) => LABELS[i]),
          teaser: tags.teaserHidden.map((i) => LABELS[i]),
          lost: tags.overlapHidden,
        };
      }
    },
    dispose() {
      for (const m of [card, bars, pools, heads, beam.mesh]) unlate(m);
      beam.dispose();
      tags.dispose();
      for (const g of geos) g.dispose();
      for (const m of [...structures, cardMat, barMat, pickMat, lineMat, poolMat, headMat]) m.dispose();
    },
  };
}

import {
  AdditiveBlending,
  BoxGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MathUtils,
  Matrix4,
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
import { journey } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { withReveal } from '../city/city';
import type { SharedCity } from '../city/shared';
import { createRibbon, withEdges } from '../effects';
import { late, unlate } from '../late-pass';
import { projectBox, TagLayer } from './tags';
import type { Landmark, LandmarkContext, LandmarkFrame } from './types';

/**
 * Stop 3: the port (Berth 5, OSM way 119104089) → AWS Serverless Image Ingestion &
 * OCR Pipeline.
 *
 * A visual metaphor for the pipeline's real flow, in its real order (it handles no
 * cargo): on the pier apron along Berth 5,
 *  1. Upload: a document card (a plain rectangle with faint text lines, like a
 *     scanned check) slides through a narrow slot into a sealed shed; a padlock on
 *     the shed: the store is private. PRESIGNED PUT, S3 · PRIVATE.
 *  2. Trigger: its arrival sets off the gantry (a crane-like scanner frame), which
 *     rolls along its rails over the shed. OBJECTCREATED.
 *  3. Read: the gantry lifts the card out through the roof; a scan line sweeps it
 *     and its text lines light one by one; a short hex string ticks in beside it
 *     (the SHA-256 hash, illustrative only). REKOGNITION.
 *  4. Store: each read line lifts off as a thin glowing row and stacks into a neat
 *     ledger column on the quay edge. DYNAMODB.
 *  5. Serve: the top row pulses out along the pier as a short beam. API.
 *
 * Scroll drives it through the dwell (route.ts cues upload → done), with a
 * real-time minimum per beat so fast scrolling never skips one; scrolled out of the
 * dwell before it has caught up, the rest plays within CATCH_UP s; scrolled back,
 * it replays from scroll. Parked in the dwell for PARK s, it plays on in real time
 * and loops gently. Reduced motion: the final state (lines read, the ledger
 * stacked, the beam laid along the quay), no sweep, nothing travelling.
 *
 * Labels only from the project's write-up (src/content/projects/aws-image-ocr-pipeline.md),
 * in the harbour's mono tag style (tags.ts).
 */

/** Berth 5's two nodes (local metres): its line runs north-east → south-west. */
const BERTH = { from: [-1963.0, 1134.2], to: [-2080.5, 1245.7] } as const;
/** Pier apron deck height (metres above the sea, from the NRCan grid along the berth). */
const DECK = 2.6;

/** The beats, their cues (route.ts) and real-time minimums (seconds). */
const CUES = ['upload', 'trigger', 'read', 'store', 'serve', 'done'] as const;
const MIN_S = [1.6, 1.1, 2.4, 2.2, 1.5];
/** Scrolled out of the dwell before the sequence has caught up: the rest plays within this (s). */
const CATCH_UP = 0.5;
/** Parked this long (s) in the dwell, the sequence plays on by itself and loops. */
const PARK = 2.5;
/** The loop: hold the final state, then fade and start again (s). */
const LOOP_HOLD = 2.2;
const LOOP_FADE = 0.8;

/**
 * Layout along the berth (a: metres south-west of its middle) and into the apron (n: metres from its edge).
 * The pipeline stands on the berth's north half, near the pier's tip (a = −81), so the arrival, from over the
 * harbour north-west of the pier, has open water on its left (the teaser) and the pipeline on its right.
 */
const SHED = { a0: -70, a1: -54, n0: 8, n1: 20, h: 8 };
const SLOT = { a: -62, y: 3.4, w: 7.8, h: 0.5 };
const CARD = { w: 7, h: 3.2 };
const GANTRY = { rest: -44, over: -62, legs: [4, 24], half: 4, h: 17 };
const LEDGER = { a: -38, n: -1.2, w: 6, row: 0.42, gap: 1.45, y0: 1.4, rows: 5 };
const BEAM = { from: -38, to: -18, y: 3.2, n: -1.6, tail: 11 };
/** The card's text lines: [v from the bottom 0..1, start, length] (fractions of the card). */
const LINES: [number, number, number][] = [
  [0.8, 0.08, 0.5],
  [0.66, 0.08, 0.78],
  [0.52, 0.08, 0.62],
  [0.38, 0.08, 0.7],
  [0.22, 0.6, 0.3],
];

/**
 * The hash beside the card while it is read. Illustrative only: a fixed
 * pseudo-random hex string, never a real SHA-256 of anything.
 */
const HEX = (() => {
  let s = 20251208;
  let out = '';
  for (let i = 0; i < 16; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    out += (s >>> 28).toString(16);
  }
  return out + '…';
})();

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
const ease = (x: number) => {
  const t = MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

export function createPort(ctx: LandmarkContext, city: SharedCity): Landmark {
  const { shared, tokens } = ctx;
  const root = new Group();

  // ── The frame: a along the berth (south-west), n into the apron (east-south-east), y up. ──
  const A = new Vector3(BERTH.to[0] - BERTH.from[0], 0, BERTH.to[1] - BERTH.from[1]).normalize();
  const N = new Vector3(A.z, 0, -A.x);
  // N must point onto the apron (away from the slip): the apron is the higher side.
  const O = new Vector3((BERTH.from[0] + BERTH.to[0]) / 2, 0, (BERTH.from[1] + BERTH.to[1]) / 2);
  if (ctx.groundAt(O.x + N.x * 40, O.z + N.z * 40) < ctx.groundAt(O.x - N.x * 40, O.z - N.z * 40)) N.negate();
  const at = (a: number, n: number, y: number, out = new Vector3()) => out.copy(O).addScaledVector(A, a).addScaledVector(N, n).setY(DECK + y);
  /** Facing the slip (the camera): the plane's normal is −N, its x along A. */
  const facing = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(A, new Vector3(0, 1, 0), N.clone().negate()));

  // ── Structures: the shed, the ledger's frame, the gantry (its own mesh, it travels). ──
  const mat = withEdges(withReveal(structureMaterial(shared, tokens.stone, { vertical: true, shade: true }), 1), { fill: 0.22, rim: 0.3, wire: 0.4 });
  mat.uniforms.uSoft!.value = 3;
  mat.uniforms.uNoiseAmp!.value = 3;
  const wire = { value: tokens.wire.clone() };
  mat.uniforms.uWire = wire;
  // The builders' frame: x along A, y up, z along −N (right-handed; layout n values go in negated).
  const local = new Matrix4().makeBasis(A, new Vector3(0, 1, 0), N.clone().negate()).setPosition(O.x, DECK, O.z);

  const sb = new Builder();
  sb.matrix.copy(local);
  sb.ground = -DECK;
  /** A box in layout terms (a, n), into a builder in the local frame. */
  const box = (b: Builder, a: number, n: number, y0: number, y1: number, sa: number, sn: number, shade: number) => b.box(a, -n, y0, y1, sa, sn, shade);
  // The shed: sealed (no doors), a low parapet, a roof hatch frame over its middle.
  box(sb, (SHED.a0 + SHED.a1) / 2, (SHED.n0 + SHED.n1) / 2, -DECK, SHED.h, SHED.a1 - SHED.a0, SHED.n1 - SHED.n0, 0.5);
  box(sb, (SHED.a0 + SHED.a1) / 2, SHED.n0 + 0.2, SHED.h, SHED.h + 0.6, SHED.a1 - SHED.a0, 0.4, 0.44);
  box(sb, (SHED.a0 + SHED.a1) / 2, SHED.n1 - 0.2, SHED.h, SHED.h + 0.6, SHED.a1 - SHED.a0, 0.4, 0.44);
  box(sb, SLOT.a, (SHED.n0 + SHED.n1) / 2, SHED.h, SHED.h + 0.25, CARD.w + 1.4, 5, 0.36);
  // The slot's lip on the shed's face.
  box(sb, SLOT.a, SHED.n0 - 0.15, SLOT.y - 0.5, SLOT.y - SLOT.h / 2, SLOT.w + 0.8, 0.3, 0.6);
  // The ledger's frame: two posts and a plinth on the quay edge.
  const top = LEDGER.y0 + LEDGER.gap * (LEDGER.rows - 1) + 1;
  for (const s of [-1, 1]) box(sb, LEDGER.a + s * (LEDGER.w / 2 + 0.35), LEDGER.n, 0, top, 0.35, 0.35, 0.56);
  box(sb, LEDGER.a, LEDGER.n, 0, 0.6, LEDGER.w + 1.2, 1.2, 0.44);
  // Rails for the gantry along the apron.
  for (const n of GANTRY.legs) box(sb, (SHED.a0 + GANTRY.rest + GANTRY.half) / 2, n, 0, 0.25, GANTRY.rest + GANTRY.half - SHED.a0 + 6, 0.5, 0.4);
  const shedGeo = sb.geometry();
  const shed = new Mesh(shedGeo, mat);
  shed.frustumCulled = false;
  root.add(shed);

  const gb = new Builder();
  gb.ground = -DECK;
  // Two portal frames (legs either side of the shed, a top beam across), tied by beams along the rails, and a trolley.
  const [l0, l1] = GANTRY.legs as [number, number];
  for (const s of [-1, 1]) {
    const a = s * GANTRY.half;
    for (const n of [l0, l1]) box(gb, a, n, 0, GANTRY.h, 0.7, 0.7, 0.52);
    box(gb, a, (l0 + l1) / 2, GANTRY.h - 1, GANTRY.h, 0.9, l1 - l0 + 0.7, 0.5);
  }
  for (const n of [l0, l1]) box(gb, 0, n, GANTRY.h - 0.8, GANTRY.h, GANTRY.half * 2 + 0.7, 0.6, 0.48);
  box(gb, 0, (l0 + l1) / 2, GANTRY.h - 2.4, GANTRY.h - 1, 3.2, 3, 0.58);
  const gantryGeo = gb.geometry();
  const gantry = new Mesh(gantryGeo, mat);
  gantry.frustumCulled = false;
  gantry.matrixAutoUpdate = false;
  root.add(gantry);
  const gantryAt = (g: number) => gantry.matrix.copy(local).multiply(new Matrix4().makeTranslation(g, 0, 0));
  gantryAt(GANTRY.rest);

  // ── The card: a faint document with text lines; a scan line; depth-tested (it vanishes into the slot). ──
  const cardGeo = new PlaneGeometry(CARD.w, CARD.h);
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
        // Paper: faint, a hairline border.
        vec2 e = min(vUv, 1.0 - vUv) / max(w, vec2(1e-4));
        float border = 1.0 - smoothstep(0.6, 1.6, min(e.x, e.y));
        vec3 col = uHaze * 0.22 + uWire * 0.5 * border;
        float a = 0.42 + 0.5 * border;
        // Text lines: dim until read, then lit (and gone once they have lifted off to the ledger).
        ${LINES.map(
          ([v, s, l], i) => `{
          float b = box(vUv, vec2(${s.toFixed(2)}, ${(v - 0.035).toFixed(3)}), vec2(${(s + l).toFixed(2)}, ${(v + 0.035).toFixed(3)}));
          vec3 lc = mix(uWire * 0.42, uAccent * 1.8, uLit[${i}]) * (1.0 - uGone[${i}]);
          col = mix(col, lc, b * (1.0 - 0.7 * uGone[${i}]));
          a = max(a, b * (0.7 + 0.3 * uLit[${i}]) * (1.0 - 0.8 * uGone[${i}]));
        }`,
        ).join('\n')}
        // The scan line: a bright edge with a soft glow above it (it sweeps down).
        if (uScan >= 0.0) {
          float d = vUv.y - uScan;
          float edge = exp(-abs(d) / max(0.012, w.y * 1.5));
          float wake = d > 0.0 ? exp(-d / 0.12) * 0.35 : 0.0;
          col += uAccent * (2.4 * edge + wake);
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
  root.add(card);

  // ── Glows (late layer, additive): rows (flying, then stacked), the slot, the gantry's beam, the padlock. ──
  const ROWS = LINES.length;
  const SLOT_I = ROWS;
  const GANTRY_I = ROWS + 1;
  const LOCK_I = ROWS + 2;
  const NB = ROWS + 3;
  const barGeo = new PlaneGeometry(1, 1);
  const aGlow = new InstancedBufferAttribute(new Float32Array(NB * 2), 2);
  barGeo.setAttribute('aGlow', aGlow);
  const barMat = new ShaderMaterial({
    uniforms: { uAccent: shared.uAccent, uWire: shared.uWire },
    vertexShader: /* glsl */ `
      attribute vec2 aGlow;   // intensity, kind (0 bar, 1 padlock)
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
        if (vGlow.y > 0.5) {
          // A padlock: a body and a shackle (an arch), as lines.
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
          // A bar: bright core, soft edges.
          vec2 d = abs(p) * 2.0;
          a = (1.0 - smoothstep(0.55, 1.0, d.y)) * (1.0 - smoothstep(0.96, 1.0, d.x));
          a *= 0.75 + 0.25 * (1.0 - d.y);
        }
        if (a <= 0.003) discard;
        vec3 col = mix(uWire * 0.6, uAccent * 1.6, clamp(vGlow.x, 0.0, 1.0)) * max(vGlow.x, 0.35);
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
  root.add(bars);
  const dummy = new Object3D();
  const setBar = (i: number, pos: Vector3, w: number, h: number, glow: number, kind = 0) => {
    dummy.position.copy(pos);
    dummy.quaternion.copy(facing);
    dummy.scale.set(Math.max(1e-3, w), Math.max(1e-3, h), 1);
    dummy.updateMatrix();
    bars.setMatrixAt(i, dummy.matrix);
    aGlow.setXY(i, glow, kind);
  };

  // ── The serve beam: a short ribbon along the quay edge. ──
  const beam = createRibbon(shared, 24, shared.uAccent, shared.uAccent);
  beam.mesh.renderOrder = 11;
  root.add(late(beam.mesh));

  // ── Tags (tags.ts): the six labels, and the hash beside the card (label only). ──
  const LABELS = ['PRESIGNED PUT', 'S3 · PRIVATE', 'OBJECTCREATED', 'REKOGNITION', 'DYNAMODB', 'API', HEX];
  const T = { put: 0, s3: 1, event: 2, ocr: 3, db: 4, api: 5, hex: 6 } as const;
  const tags = new TagLayer(shared, LABELS.length, LABELS);
  for (const m of tags.meshes) root.add(m);

  // ── Picks: the shed and the gantry open the chapter. ──
  const PICK_OFF = 31;
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  const pickShed = new Mesh(pickGeo, pickMat);
  at((SHED.a0 + SHED.a1) / 2, (SHED.n0 + SHED.n1) / 2, GANTRY.h / 2, pickShed.position);
  pickShed.quaternion.copy(facing);
  pickShed.scale.set(SHED.a1 - SHED.a0 + 10, GANTRY.h + 4, SHED.n1 - SHED.n0 + 10);
  const pickLedger = new Mesh(pickGeo, pickMat);
  at(LEDGER.a, LEDGER.n, top / 2, pickLedger.position);
  pickLedger.quaternion.copy(facing);
  pickLedger.scale.set(LEDGER.w + 3, top + 2, 4);
  const picks = [pickShed, pickLedger];
  for (const p of picks) root.add(p);

  // ── Corners (world) for the tags' boxes. ──
  const boxOf = (a0: number, a1: number, n0: number, n1: number, y0: number, y1: number) =>
    [a0, a1].flatMap((a) => [n0, n1].flatMap((n) => [y0, y1].map((y) => at(a, n, y))));
  const shedBox = boxOf(SHED.a0, SHED.a1, SHED.n0, SHED.n1, 0, SHED.h);
  const ledgerBox = boxOf(LEDGER.a - LEDGER.w / 2, LEDGER.a + LEDGER.w / 2, LEDGER.n - 0.3, LEDGER.n + 0.3, LEDGER.y0 - 0.3, top);
  const cardCorners = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  const gantryCorners = Array.from({ length: 8 }, () => new Vector3());

  // ── State. ──
  const st = {
    /** The visible phase, 0..5 (beat index + progress within it). */
    p: 0,
    /** Parked: seconds without scroll. */
    still: 0,
    lastU: -1,
    /** Parked loop: on; its hold timer; the fade (1 shown, 0 gone). */
    loop: false,
    hold: 0,
    fade: 1,
    /** Catching up after leaving the dwell forwards: beats per second. */
    rush: 0,
    hover: 0,
  };
  const v = new Vector3();
  const w2 = new Vector3();
  const cardPos = new Vector3();
  const tilt = new Quaternion();
  /** The card's own x axis (tilts are in its frame: its top falls away from the camera). */
  const X = new Vector3(1, 0, 0);

  const cue = (f: LandmarkFrame, k: (typeof CUES)[number]) => {
    const x = f.entry.cues[k];
    if (x === undefined) throw new Error(`port: route.ts has no cue '${k}'`);
    return x;
  };
  /** The phase scroll alone gives (0..5). */
  const scrollPhase = (f: LandmarkFrame) => {
    for (let k = 0; k < 5; k++) {
      const a = cue(f, CUES[k]!);
      const b = cue(f, CUES[k + 1]!);
      if (f.u < b) return k + MathUtils.clamp((f.u - a) / (b - a), 0, 1);
    }
    return 5;
  };

  /** Places the card (world) and its tilt from the phase. */
  const placeCard = (p: number) => {
    let alpha = 0;
    if (p > 0 && p < 1) {
      // Upload: in from over the slip, tilted towards the camera, levelling out into the slot.
      const t = p;
      const k = ease(t / 0.78);
      at(SLOT.a, MathUtils.lerp(-46, SHED.n0 - 0.4, k), MathUtils.lerp(9, SLOT.y, k), cardPos);
      if (t > 0.78) at(SLOT.a, MathUtils.lerp(SHED.n0 - 0.4, SHED.n0 + CARD.h + 1, ease((t - 0.78) / 0.2)), SLOT.y, cardPos);
      const lean = MathUtils.lerp(MathUtils.degToRad(58), Math.PI / 2, smooth(0.35, 0.78, t));
      tilt.setFromAxisAngle(X, -lean);
      alpha = smooth(0, 0.08, t);
    } else if (p >= 2 && p < 4) {
      // Read: lifted out through the roof, upright, facing the slip; stays through the store, then fades.
      const t = Math.min(1, (p - 2) / 0.3);
      at(SLOT.a, (SHED.n0 + SHED.n1) / 2, MathUtils.lerp(SHED.h - CARD.h / 2 - 0.5, SHED.h + 4.2, ease(t)), cardPos);
      tilt.identity();
      alpha = p < 3 ? 1 : 1 - smooth(3.8, 4, p);
    }
    card.position.copy(cardPos);
    card.quaternion.copy(facing).multiply(tilt);
    card.visible = alpha > 0.002;
    cardMat.uniforms.uAlpha!.value = alpha;
    return alpha;
  };
  /** A point on the card (u, v in 0..1) in world space. */
  const onCard = (u: number, vv: number, out: Vector3) =>
    out.set((u - 0.5) * CARD.w, (vv - 0.5) * CARD.h, 0.02).applyQuaternion(card.quaternion).add(card.position);
  const ledgerRow = (k: number, out: Vector3) => at(LEDGER.a, LEDGER.n, LEDGER.y0 + LEDGER.gap * k, out);

  return {
    root,
    picks,
    update(f) {
      city.frame(f, O, 3);
      const e = f.entry;
      const visible = f.u >= e.start - 1 || f.dwell > 0;
      root.visible = visible;
      if (!visible) return;
      const motion = !f.reduced;

      // ── Reveal: wire, scan, solid over the approach's second half. ──
      const after = f.dwell > 0;
      const r = after ? 1 : smooth(0.45, 1, f.approach);
      const u = mat.uniforms;
      u.uOrigin!.value.copy(at(SHED.a0, SHED.n0, 0, v));
      u.uDraw!.value = -2 + 80 * smooth(0, 0.5, r);
      u.uScan!.value = -3 + 80 * smooth(0.25, 0.8, r);
      u.uBuild!.value = -3 + 80 * smooth(0.45, 1, r);
      st.hover += ((f.hovered ? 1 : 0) - st.hover) * (f.reduced ? 1 : 1 - Math.exp(-f.dt * 8));
      wire.value.copy(tokens.wire).lerp(shared.uAccent.value, st.hover * 0.8);

      // ── The phase: scroll, with real-time minimums; catch-up on leaving; the parked loop. ──
      const S = scrollPhase(f);
      const moved = st.lastU < 0 || Math.abs(f.u - st.lastU) > 0.02;
      st.lastU = f.u;
      st.still = moved ? 0 : st.still + f.dt;
      // Leaving forwards counts from the scroll itself (journey.u), not the damped camera, which trails it by
      // most of a second: the remaining beats finish within CATCH_UP of the reader's scroll, not after the camera.
      const leaving = f.u >= e.dwellStart && journey.u >= e.end;
      const inDwell = f.u >= e.dwellStart && f.u < e.end && !leaving;
      if (!motion) {
        st.p = f.u >= e.dwellStart ? 5 : 0;
        st.loop = false;
        st.fade = 1;
      } else if (f.u < cue(f, 'upload')) {
        // Above the first beat: the sequence resets, and replays from scroll.
        st.p = 0;
        st.loop = false;
        st.fade = 1;
        st.rush = 0;
      } else if (!inDwell) {
        // Out of the dwell forwards: play what is left quickly, then hold the final state.
        if (st.rush === 0) st.rush = Math.max(1 / Math.min(...MIN_S), (5 - st.p) / CATCH_UP);
        st.loop = false;
        st.fade = 1;
        st.p = Math.min(5, st.p + st.rush * f.dt);
      } else {
        st.rush = 0;
        if (!st.loop && st.still > PARK) {
          st.loop = true;
          st.hold = 0;
        }
        if (st.loop && moved) st.loop = false;
        if (st.loop) {
          // Parked: on in real time to the end, hold, fade, and round again from the start.
          if (st.p < 5) st.p = Math.min(5, st.p + f.dt / MIN_S[Math.min(4, Math.floor(st.p))]!);
          else {
            st.hold += f.dt;
            if (st.hold > LOOP_HOLD) st.fade = Math.max(0, st.fade - f.dt / LOOP_FADE);
            if (st.fade <= 0) {
              st.p = 0;
              st.hold = 0;
            }
          }
          if (st.p < 5 && st.fade < 1) st.fade = Math.min(1, st.fade + f.dt / LOOP_FADE);
        } else {
          st.fade = Math.min(1, st.fade + f.dt / 0.3);
          if (S >= st.p) st.p = Math.min(S, st.p + f.dt / MIN_S[Math.min(4, Math.floor(st.p))]!);
          // Scrolling back: back with scroll (quickly, not a cut, after a loop has run ahead).
          else st.p = st.p - (st.p - S) * (1 - Math.exp(-f.dt * 10));
        }
      }
      const p = st.p;
      const fade = st.fade;
      const k = Math.min(4, Math.floor(p));
      const bt = p - k;

      // ── The card. ──
      const cardAlpha = placeCard(p) * fade;
      cardMat.uniforms.uAlpha!.value = cardAlpha;
      const lit = cardMat.uniforms.uLit!.value as number[];
      const gone = cardMat.uniforms.uGone!.value as number[];
      // Read: the scan sweeps down; each line lights as the scan passes it.
      const scanT = p >= 2 && p < 3 ? smooth(0.3, 1, bt) : -1;
      const scanY = scanT >= 0 ? 1 - scanT : -1;
      cardMat.uniforms.uScan!.value = motion && scanT > 0 && scanT < 1 ? scanY : -1;
      LINES.forEach(([lv], i) => {
        lit[i] = p >= 3 ? 1 : scanT >= 0 ? smooth(lv + 0.04, lv - 0.02, scanY) : 0;
        // Store: line i lifts off at its turn.
        const lift = p >= 3 ? smooth(0.08 + i * 0.15, 0.2 + i * 0.15, p >= 4 ? 1 : p - 3) : 0;
        gone[i] = lift;
      });

      // ── The gantry: rolls over the shed on the trigger. ──
      const g = MathUtils.lerp(GANTRY.rest, GANTRY.over, p >= 2 ? 1 : p > 1 ? ease(bt / 0.85) : 0);
      gantryAt(g);
      const gGlow = p >= 1 ? (p < 2 ? smooth(0, 0.2, bt) * (0.6 + 0.4 * Math.sin(bt * Math.PI)) : p < 3 ? 0.55 : 0.18) : 0;
      setBar(GANTRY_I, at(g, (l0 + l1) / 2, GANTRY.h - 0.4, v), 0.5, l1 - l0, gGlow * fade);
      // The gantry's bar runs across n: turn it.
      {
        bars.getMatrixAt(GANTRY_I, dummy.matrix);
        dummy.position.copy(at(g, (l0 + l1) / 2, GANTRY.h + 0.15, v));
        dummy.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(N, new Vector3(0, 1, 0), A.clone()));
        dummy.scale.set(l1 - l0, 0.45, 1);
        dummy.updateMatrix();
        bars.setMatrixAt(GANTRY_I, dummy.matrix);
      }

      // ── The slot and the padlock (the store is private). ──
      const slotGlow = p > 0 && p < 1.2 ? smooth(0.5, 0.8, p) * (1 - smooth(1, 1.2, p)) : 0;
      setBar(SLOT_I, at(SLOT.a, SHED.n0 - 0.32, SLOT.y, v), SLOT.w, SLOT.h, slotGlow * 1.2 * fade);
      const lockGlow = p > 0 ? (p < 1 ? 0.25 + 0.75 * smooth(0.72, 0.9, p) : 0.3) : 0;
      setBar(LOCK_I, at(SLOT.a, SHED.n0 - 0.34, SLOT.y + 2.1, v), 1.6, 1.9, (motion ? lockGlow : 0.3) * fade, 1);

      // ── Store: each read line lifts off the card and flies to its row in the ledger. ──
      for (let i = 0; i < ROWS; i++) {
        const [lv, ls, ll] = LINES[i]!;
        const t = p >= 4 ? 1 : p >= 3 ? smooth(0.08 + i * 0.15, 0.34 + i * 0.15, p - 3) : 0;
        if (t <= 0 || (!motion && p < 5)) {
          setBar(i, v.set(0, -1e4, 0), 0, 0, 0);
          continue;
        }
        onCard(ls + ll / 2, lv, v);
        ledgerRow(i, w2);
        const kk = ease(t);
        const pos = v.lerp(w2, kk);
        pos.y += Math.sin(kk * Math.PI) * 2.6;
        const width = MathUtils.lerp(ll * CARD.w, LEDGER.w, kk);
        // Bright in flight, a steady glow once stacked; the top row pulses as it is served.
        let glow = t < 1 ? 1.3 : 0.55;
        if (i === ROWS - 1 && p >= 4) glow += 0.9 * Math.exp(-((p - 4.12) ** 2) / 0.006);
        setBar(i, pos, width, LEDGER.row, glow * fade);
      }
      bars.instanceMatrix.needsUpdate = true;
      aGlow.needsUpdate = true;

      // ── Serve: the top row's beam out along the quay edge (laid still under reduced motion). ──
      const bt5 = p >= 4 ? (p >= 5 ? 1 : bt) : -1;
      const head = motion ? smooth(0.12, 0.85, bt5) : 1;
      const beamOn = bt5 >= 0.12 && (motion ? bt5 < 1 : true);
      beam.mesh.visible = beamOn;
      if (beamOn) {
        const ha = MathUtils.lerp(BEAM.from, BEAM.to, head);
        const ta = Math.max(BEAM.from, ha - (motion ? BEAM.tail : BEAM.to - BEAM.from));
        beam.setPoints((s, out) => at(MathUtils.lerp(ta, ha, s), BEAM.n, BEAM.y, out));
        const H = (f.camera as { userData: { height?: number } }).userData.height ?? 900;
        beam.material.uniforms.uWidth!.value = Math.max(3, H / 180) * f.pixelRatio;
        beam.material.uniforms.uGain!.value = (motion ? 1 - smooth(0.85, 1, bt5) : 0.6) * fade;
      }

      // ── Tags. ──
      const cam = f.camera as PerspectiveCamera;
      cam.updateMatrixWorld();
      const res = shared.uResolution.value;
      const frozen = !motion;
      const shownBeat = (from: number, to: number) => (frozen ? p >= 5 : p >= from && p < to && fade > 0.5);
      const age = (from: number) => (frozen ? 9 : (p - from) * 2);
      // The card's corners as it is now.
      cardCorners.forEach((c, i) => onCard(i & 1 ? 1 : 0, i & 2 ? 1 : 0, c));
      const cardBox = projectBox(cardCorners, cam, res);
      // PRESIGNED PUT while the card goes in; S3 · PRIVATE once it is through the slot (their boxes overlap).
      tags.set(T.put, shownBeat(0.06, 0.8) && !frozen ? { ...cardBox, age: age(0.06), row: T.put, priority: 2, hidden: cardBox.behind } : null);
      const sb2 = projectBox(shedBox, cam, res);
      tags.set(T.s3, shownBeat(0.8, 1.6) || frozen ? { ...sb2, age: age(0.8), row: T.s3, altRow: T.s3, altAge: p < 1 ? -1 : (p - 1) * 2, priority: 1, hidden: sb2.behind } : null);
      // The event's bracket: the gantry's trolley and lit beam at its centre, not the whole frame.
      gantryCorners.forEach((c, i) => at(g + (i & 1 ? 2.2 : -2.2), (l0 + l1) / 2 + (i & 2 ? 2.5 : -2.5), i & 4 ? GANTRY.h + 0.3 : GANTRY.h - 2.4, c));
      const gbx = projectBox(gantryCorners, cam, res);
      tags.set(T.event, shownBeat(1.04, 2.2) ? { ...gbx, age: age(1.04), row: T.event, altRow: T.event, altAge: age(1.04), priority: 2, hidden: gbx.behind } : null);
      tags.set(T.ocr, shownBeat(2.2, 3.15) || (frozen && cardAlpha > 0) ? { ...cardBox, age: age(2.2), row: T.ocr, altRow: T.ocr, altAge: age(2.3), priority: 2, hidden: cardBox.behind } : null);
      // The hash: beside the card's right edge, typing on with the scan (label only).
      if ((p >= 2.3 && p < 3.6 && fade > 0.5) || (frozen && cardAlpha > 0)) {
        onCard(1.06, 0.62, v);
        const hp = projectBox([v], cam, res);
        tags.set(T.hex, { ...hp, hx: 0, hy: 0, age: age(2.3), row: T.hex, bracket: false, reveal: frozen ? 1 : smooth(2.3, 2.95, p), priority: 1, hidden: hp.behind });
      } else tags.set(T.hex, null);
      const lb = projectBox(ledgerBox, cam, res);
      tags.set(T.db, shownBeat(3.1, 4.4) || frozen ? { ...lb, age: age(3.1), row: T.db, altRow: T.db, altAge: age(3.1), priority: 2, hidden: lb.behind } : null);
      if (shownBeat(4.25, 5.01) || frozen) {
        const ha = MathUtils.lerp(BEAM.from, BEAM.to, frozen ? 1 : head);
        const bb = projectBox([at(ha - 4, BEAM.n - 1, BEAM.y - 1, v).clone(), at(ha, BEAM.n + 1, BEAM.y + 1, w2).clone()], cam, res);
        tags.set(T.api, { ...bb, age: age(4.25), row: T.api, altRow: T.api, altAge: age(4.25), priority: 3, hidden: bb.behind });
      } else tags.set(T.api, null);
      tags.end(f.dt, f.pixelRatio, frozen);
      for (const pk of picks) pk.layers.set(f.active && f.dwell > 0 ? 0 : PICK_OFF);

      // ?debug: the phase and the drawn tags, for review.
      if (journey.traceShot) {
        (journey as unknown as { __port: unknown }).__port = { p, scroll: S, loop: st.loop, fade, tags: tags.boxes };
      }
    },
    dispose() {
      unlate(card);
      unlate(bars);
      unlate(beam.mesh);
      beam.dispose();
      tags.dispose();
      for (const x of [shedGeo, gantryGeo, cardGeo, barGeo, pickGeo]) x.dispose();
      for (const m of [mat, cardMat, barMat, pickMat]) m.dispose();
    },
  };
}

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Mesh,
  Points,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import type { Shared } from '../../signal/materials';
import { late, unlate } from '../late-pass';

/**
 * George Street at night (landmarks/george-street.ts): the wet road and its reflections, the string lights, the bar
 * signs, the haze round doorways, bulbs and lit windows. All in the Signal look: charcoal, fine edges, the amber accent
 * (and a muted second colour on some signs: deep red on some, teal on others). The beat (100 bpm) and the bars' levels come from the
 * landmark each frame.
 *
 * Reflections are faked, cheaply: every frame each light's mirror image under the road (and the point under it) is
 * projected to the screen, and the road's shader draws a soft streak from one to past the other, the way a light
 * stretches on a wet street. One loop over at most REF lights per road pixel, no extra render pass.
 */

/** Lights reflected in the road, at most. */
export const REF = 56;
/** The road: half its width (m) and the soft edge. */
const ROAD = { half: 6.6, edge: 1.6, cell: 2 } as const;
/** The string lights: bulb spacing (m), sag (m), anchor height over the street (m). */
const STRAND = { step: 0.95, sag: 0.75, up: 5.4, maxSpan: 24 } as const;
/** Ripple: how far a ring runs from a door in one beat (m), its width (m). */
const RIPPLE = { reach: 9, width: 0.55 } as const;

export interface NightWall {
  a: Vector3;
  dir: Vector3;
  out: Vector3;
  len: number;
  base: number;
  h: number;
}
export interface NightLight {
  p: Vector3;
  /** Linear colour × strength. */
  r: number;
  g: number;
  b: number;
}
export interface NightLevels {
  /** Seconds (the beat's clock). */
  time: number;
  motion: boolean;
  /** 0..1: the moment's staging (lights come up with it). */
  on: number;
  /** The beat's breath now, 0..1 (1 on the beat). */
  breath: number;
  /** Phase within the beat, 0..1 (0 on the beat). */
  phase: number;
  /** Each bar's level (0 dark .. 1 full) and its pulse depth. */
  sender: { level: number; pulse: number };
  receiver: { level: number; pulse: number };
}

const h01 = (n: number, salt = 0) => ((((Math.round(n) + salt * 7919) * 2654435761) >>> 0) % 100000) / 100000;

export function createNight(o: {
  shared: Shared;
  root: Group;
  g: (x: number, z: number) => number;
  /** The street's polyline (world x, z), and the walls that face it. */
  street: (readonly [number, number])[];
  walls: NightWall[];
  /** The two bars' doorways. */
  doors: { p: Vector3; out: Vector3; dir: Vector3 }[];
  /** Where the crossing is (the road fades out beyond `reach` of it along the street). */
  centre: Vector3;
  reach: number;
  warm: Color;
  /** The road's half-width (m); default George Street's. */
  half?: number;
}) {
  const { shared, root, g, street } = o;
  const HALF = o.half ?? ROAD.half;
  // (A street without doors, Memorial's service road: two far-away stand-ins keep the shader's arrays full, unlit.)
  const doorsU = o.doors.length ? o.doors.map((d) => d.p.clone().addScaledVector(d.out, 0.8)) : [new Vector3(0, -1e4, 0), new Vector3(0, -1e4, 0)];
  const red = new Color(0.62, 0.09, 0.12);
  const teal = new Color(0.06, 0.5, 0.48);
  const warm = o.warm;
  const tints = { warm, red, teal } as const;

  // ── The street: nearest point, distance, along-street position and side. ──
  const cum = [0];
  for (let i = 1; i < street.length; i++) cum.push(cum[i - 1]! + Math.hypot(street[i]![0] - street[i - 1]![0], street[i]![1] - street[i - 1]![1]));
  const onStreet = (x: number, z: number) => {
    let best = { d: Infinity, s: 0, side: 0, px: 0, pz: 0 };
    for (let i = 0; i + 1 < street.length; i++) {
      const [ax, az] = street[i]!;
      const [bx, bz] = street[i + 1]!;
      const ex = bx - ax;
      const ez = bz - az;
      const L2 = ex * ex + ez * ez;
      const t = MathUtils.clamp(((x - ax) * ex + (z - az) * ez) / L2, 0, 1);
      const px = ax + ex * t;
      const pz = az + ez * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { d, s: cum[i]! + t * Math.sqrt(L2), side: Math.sign(ex * (z - az) - ez * (x - ax)), px, pz };
    }
    return best;
  };
  const sMid = onStreet(o.centre.x, o.centre.z).s;

  // ── The wet road: a ground-hugging patch over the street, masked to it in the shader. ──
  const roadGeo = new BufferGeometry();
  {
    const pos: number[] = [];
    const xs = street.map((p) => p[0]);
    const zs = street.map((p) => p[1]);
    const C = ROAD.cell;
    const x0 = Math.floor((Math.min(...xs) - 10) / C) * C;
    const z0 = Math.floor((Math.min(...zs) - 10) / C) * C;
    const x1 = Math.max(...xs) + 10;
    const z1 = Math.max(...zs) + 10;
    const y = (x: number, z: number) => g(x, z) + 0.12;
    for (let x = x0; x < x1; x += C)
      for (let z = z0; z < z1; z += C) {
        const n = onStreet(x + C / 2, z + C / 2);
        if (n.d > HALF + ROAD.edge + C || Math.abs(n.s - sMid) > o.reach + 10) continue;
        // (Counter-clockwise seen from above: the face looks up.)
        const q = [
          [x, z],
          [x + C, z + C],
          [x + C, z],
          [x, z],
          [x, z + C],
          [x + C, z + C],
        ];
        for (const [qx, qz] of q) pos.push(qx!, y(qx!, qz!), qz!);
      }
    roadGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  }
  // (Padded to the shader's array length with the last point: three uploads a uniform array at its declared size.)
  if (street.length > 16) throw new Error('george-night: the street has more than 16 points');
  const streetU = Array.from({ length: 16 }, (_, i) => {
    const [x, z] = street[Math.min(i, street.length - 1)]!;
    return new Vector3(x, 0, z);
  });
  const refA = Array.from({ length: REF }, () => new Vector3());
  const refP = Array.from({ length: REF }, () => ({ x: 0, y: 0, z: 0, w: 0 }));
  const roadMat = new ShaderMaterial({
    uniforms: {
      uInk: shared.uInk,
      uWire: shared.uWire,
      uHaze: shared.uHaze,
      uWarm: { value: warm },
      uOn: { value: 0 },
      uStreet: { value: streetU },
      uN: { value: street.length },
      uMid: { value: sMid },
      uReach: { value: o.reach },
      uRef: { value: refP.map(() => new Vector3()) },
      uRefS: { value: refP.map(() => new Vector3()) },
      uRefC: { value: refA },
      uRefN: { value: 0 },
      uDoors: { value: doorsU },
      uRing: { value: [0, 0] },
      uRingR: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk, uWire, uHaze, uWarm;
      uniform float uOn, uMid, uReach, uRingR;
      uniform vec3 uStreet[16];
      uniform int uN, uRefN;
      uniform vec3 uRef[${REF}];
      uniform vec3 uRefS[${REF}];
      uniform vec3 uRefC[${REF}];
      uniform vec3 uDoors[2];
      uniform float uRing[2];
      varying vec3 vWorld;
      void main() {
        // On the street: within its half-width (soft edge), and near the crossing along it.
        float d = 1e9;
        float s = 0.0;
        float acc = 0.0;
        float best = 0.0;
        for (int i = 0; i < 15; i++) {
          if (i + 1 >= uN) break;
          vec2 a = uStreet[i].xz;
          vec2 b = uStreet[i + 1].xz;
          vec2 e = b - a;
          float L = length(e);
          float t = clamp(dot(vWorld.xz - a, e) / (L * L), 0.0, 1.0);
          float dd = length(vWorld.xz - a - e * t);
          if (dd < d) { d = dd; best = acc + t * L; }
          acc += L;
        }
        float mask = 1.0 - smoothstep(${(HALF - ROAD.edge).toFixed(2)}, ${HALF.toFixed(2)}, d);
        mask *= 1.0 - smoothstep(uReach * 0.75, uReach, abs(best - uMid));
        if (mask <= 0.001) discard;
        mask *= uOn;
        // Dark, glossy: deeper than the ground, a faint sheen at grazing angles, and the ground's fine grid kept faint.
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 col = uInk * 0.55 + uHaze * 0.05 * pow(1.0 - clamp(V.y, 0.0, 1.0), 6.0);
        vec2 gp = vWorld.xz / 2.0;
        vec3 gl = vec3(gp, (gp.x + gp.y) * 0.7071);
        vec3 fw = max(fwidth(gl), vec3(1e-4));
        vec3 ln = 1.0 - smoothstep(vec3(0.0), fw * 1.2, abs(fract(gl - 0.5) - 0.5));
        col += uWire * 0.06 * max(ln.x, max(ln.y, ln.z));
        // The ripple: a ring out from each door on the beat.
        float ring = 0.0;
        for (int k = 0; k < 2; k++) {
          float r = length(vWorld.xz - uDoors[k].xz);
          ring += uRing[k] * exp(-pow((r - uRingR) / ${RIPPLE.width.toFixed(2)}, 2.0));
        }
        // The lights' streaks: each from under its light to past its mirror image, wavering on the ring.
        vec2 fc = gl_FragCoord.xy + vec2(ring * 2.5, 0.0);
        vec3 refl = vec3(0.0);
        for (int i = 0; i < ${REF}; i++) {
          if (i >= uRefN) break;
          vec3 p = uRef[i];
          vec3 sz = uRefS[i];
          vec2 q = (fc - p.xy) / sz.xy;
          if (abs(q.x) > 3.5 || abs(q.y) > 3.5) continue;
          refl += uRefC[i] * exp(-dot(q, q));
        }
        col += refl * (0.32 + 0.4 * ring) + uWarm * 0.05 * ring;
        gl_FragColor = vec4(col, mask);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const road = new Mesh(roadGeo, roadMat);
  road.frustumCulled = false;
  road.renderOrder = 1;
  root.add(road);

  // ── String lights: from facade to facade across the street, zigzagging down it, sagging. ──
  interface Anchor {
    p: Vector3;
    s: number;
    side: number;
  }
  const anchors: Anchor[] = [];
  for (const w of o.walls) {
    for (let a = 1.5; a < w.len - 1; a += 4.5) {
      const p = w.a.clone().addScaledVector(w.dir, a).addScaledVector(w.out, 0.15);
      const n = onStreet(p.x, p.z);
      if (n.d > 12 || Math.abs(n.s - sMid) > o.reach * 0.8) continue;
      p.y = w.base + STRAND.up + (h01(p.x * 10 + p.z, 3) - 0.5) * 0.8;
      if (p.y > w.base + w.h - 0.5) continue;
      anchors.push({ p, s: n.s, side: n.side });
    }
  }
  const L = anchors.filter((a) => a.side > 0).sort((a, b) => a.s - b.s);
  const R = anchors.filter((a) => a.side < 0).sort((a, b) => a.s - b.s);
  // Down the street from just past the crossing, toward the camera's side but not over it.
  const strands: [Anchor, Anchor][] = [];
  {
    const sEnd = sMid + 16;
    let side = 1;
    let cur = L.find((a) => a.s > sMid - o.reach * 0.7);
    while (cur && cur.s < sEnd) {
      const list = side > 0 ? R : L;
      const next = list.find((a) => a.s > cur!.s + 2.5);
      if (!next || next.s > sEnd + 4) break;
      if (next.p.distanceTo(cur.p) <= STRAND.maxSpan) strands.push([cur, next]);
      cur = next;
      side = -side;
    }
  }
  const bulbs: Vector3[] = [];
  const wire: number[] = [];
  for (const [a, b] of strands) {
    const span = a.p.distanceTo(b.p);
    const n = Math.max(2, Math.round(span / STRAND.step));
    let prev: Vector3 | null = null;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const p = a.p.clone().lerp(b.p, t);
      p.y -= STRAND.sag * (span / 14) * 4 * t * (1 - t);
      if (k > 0 && k < n) bulbs.push(p);
      if (prev) wire.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
      prev = p;
    }
  }
  const wireGeo = new BufferGeometry();
  wireGeo.setAttribute('position', new BufferAttribute(new Float32Array(wire), 3));
  const wireMat = new LineBasicMaterial({ color: new Color(0.16, 0.17, 0.19), transparent: true, opacity: 0.9 });
  const wires = new LineSegments(wireGeo, wireMat);
  wires.frustumCulled = false;
  root.add(wires);

  // ── Bar signs: blades out from the walls (they face down the street), a glowing stroke each. ──
  // Shapes: 0 a ring, 1 a wave, 2 chevrons, 3 stacked bars. Abstract: no names, words or logos.
  interface Sign {
    at: Vector3;
    out: Vector3;
    w: number;
    h: number;
    shape: number;
    tint: keyof typeof tints;
    bar: number;
  }
  const signs: Sign[] = [];
  o.doors.forEach((d, k) => {
    const at = d.p.clone().addScaledVector(d.dir, k === 0 ? 1.1 : -1.1);
    at.y = d.p.y + 2.9;
    signs.push({ at, out: d.out, w: 0.95, h: 1.25, shape: k === 0 ? 0 : 2, tint: 'warm', bar: k + 1 });
  });
  {
    // A few more down the street, on walls on both sides, spaced out (none on the pair).
    const cands = o.walls
      .map((w) => {
        const mid = w.a.clone().addScaledVector(w.dir, w.len / 2);
        const n = onStreet(mid.x, mid.z);
        return { w, n, mid };
      })
      .filter((c) => c.n.d < 12 && c.w.len > 5 && c.n.s < sMid + 8 && c.n.s > sMid - o.reach * 0.6 && o.doors.every((d) => d.p.distanceTo(c.mid) > 6))
      .sort((a, b) => a.n.s - b.n.s);
    const taken: number[] = [];
    const looks = [
      { shape: 1, tint: 'red' as const },
      { shape: 3, tint: 'teal' as const },
      { shape: 0, tint: 'teal' as const },
    ];
    for (const c of cands) {
      if (signs.length >= 2 + looks.length) break;
      if (taken.some((s) => Math.abs(s - c.n.s) < 9)) continue;
      taken.push(c.n.s);
      const look = looks[signs.length - 2]!;
      const at = c.w.a.clone().addScaledVector(c.w.dir, c.w.len * (0.3 + 0.4 * h01(c.n.s * 10, 5)));
      at.y = c.w.base + 3.3 + h01(c.n.s * 10, 9) * 0.8;
      signs.push({ at, out: c.w.out, w: 0.9, h: 1.15, ...look, bar: 0 });
    }
  }
  const signGeo = new BufferGeometry();
  {
    const pos: number[] = [];
    const uv: number[] = [];
    const shape: number[] = [];
    const col: number[] = [];
    const bar: number[] = [];
    for (const s of signs) {
      // The blade: from 0.15 m out of the wall to w further, h tall, in the plane of the wall's normal and the vertical.
      const a = s.at.clone().addScaledVector(s.out, 0.15);
      const b = a.clone().addScaledVector(s.out, s.w);
      const up = (p: Vector3) => p.clone().setY(p.y + s.h);
      for (const p of [a, b, up(b), a, up(b), up(a)]) pos.push(p.x, p.y, p.z);
      uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
      const c = tints[s.tint];
      for (let k = 0; k < 6; k++) {
        shape.push(s.shape);
        col.push(c.r, c.g, c.b);
        bar.push(s.bar);
      }
    }
    signGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    signGeo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    signGeo.setAttribute('aShape', new BufferAttribute(new Float32Array(shape), 1));
    signGeo.setAttribute('aCol', new BufferAttribute(new Float32Array(col), 3));
    signGeo.setAttribute('aBar', new BufferAttribute(new Float32Array(bar), 1));
  }
  const signMat = new ShaderMaterial({
    uniforms: { uOn: { value: 0 }, uBar: { value: [1, 1] }, uInk: shared.uInk, uWire: shared.uWire },
    vertexShader: /* glsl */ `
      attribute float aShape, aBar;
      attribute vec3 aCol;
      varying vec2 vUv;
      varying float vShape, vBar;
      varying vec3 vCol;
      void main() {
        vUv = uv;
        vShape = aShape;
        vBar = aBar;
        vCol = aCol;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOn;
      uniform float uBar[2];
      uniform vec3 uInk, uWire;
      varying vec2 vUv;
      varying float vShape, vBar;
      varying vec3 vCol;
      float seg(vec2 p, vec2 a, vec2 b) {
        vec2 pa = p - a, ba = b - a;
        return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
      }
      void main() {
        // Metres on the blade, centred.
        vec2 p = (vUv - 0.5) * vec2(0.9, 1.2);
        float d;
        if (vShape < 0.5) d = abs(length(p) - 0.3);
        else if (vShape < 1.5) d = abs(p.y - 0.14 * sin(p.x * 13.0)) + step(0.36, abs(p.x)) * 9.0;
        else if (vShape < 2.5) {
          d = 9.0;
          for (int k = 0; k < 3; k++) {
            float x = -0.22 + float(k) * 0.2;
            d = min(d, min(seg(p, vec2(x, 0.24), vec2(x + 0.14, 0.0)), seg(p, vec2(x + 0.14, 0.0), vec2(x, -0.24))));
          }
        } else {
          d = 9.0;
          for (int k = 0; k < 3; k++) d = min(d, seg(p, vec2(-0.26, -0.3 + float(k) * 0.3), vec2(0.26, -0.3 + float(k) * 0.3)));
        }
        float tube = exp(-pow(d / 0.028, 2.0));
        float glow = exp(-d / 0.12) * 0.35;
        float level = vBar < 0.5 ? 1.0 : (vBar < 1.5 ? uBar[0] : uBar[1]);
        // The blade itself: a dark plate with a fine edge, the stroke glowing on it.
        vec2 e = min(vUv, 1.0 - vUv);
        float edge = 1.0 - smoothstep(0.0, 0.03, min(e.x, e.y));
        vec3 col = uInk * 1.2 + uWire * 0.18 * edge + vCol * (tube * 1.6 + glow) * level * uOn;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: DoubleSide,
    toneMapped: false,
  });
  const signMesh = new Mesh(signGeo, signMat);
  signMesh.frustumCulled = false;
  root.add(signMesh);

  // ── Glow: bulbs (a hot core and a soft halo), the haze round doorways, lit windows and signs. Late layer, depth-tested
  // as points (a sprite tests at its centre, so a halo is never cut at a wall behind it). ──
  const HAZE_MAX = 64;
  const G = bulbs.length + HAZE_MAX;
  const gpos = new Float32Array(G * 3);
  const gcol = new Float32Array(G * 3);
  const gsize = new Float32Array(G);
  const gcore = new Float32Array(G);
  bulbs.forEach((b, i) => {
    gpos.set([b.x, b.y, b.z], i * 3);
    const k = 0.45 * (0.75 + 0.5 * h01(i, 41));
    gcol.set([warm.r * k, warm.g * k, warm.b * k], i * 3);
    gsize[i] = 0.42;
    gcore[i] = 1;
  });
  const glowGeo = new BufferGeometry();
  glowGeo.setAttribute('position', new BufferAttribute(gpos, 3));
  glowGeo.setAttribute('aCol', new BufferAttribute(gcol, 3));
  glowGeo.setAttribute('aSize', new BufferAttribute(gsize, 1));
  glowGeo.setAttribute('aCore', new BufferAttribute(gcore, 1));
  const glowMat = new ShaderMaterial({
    uniforms: { uPx: { value: 1 }, uH: { value: 800 }, uOn: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 aCol;
      attribute float aSize, aCore;
      uniform float uPx, uH, uOn;
      varying vec3 vCol;
      varying float vCore;
      void main() {
        vCol = aCol * uOn;
        vCore = aCore;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = aSize * projectionMatrix[1][1] * uH * 0.5 / max(1.0, -mv.z);
        gl_PointSize = dot(aCol, vec3(1.0)) > 0.0 ? clamp(px, (aCore > 0.5 ? 3.0 : 1.0) * uPx, 0.45 * uH) : 0.0;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      varying float vCore;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r = dot(q, q);
        if (r > 1.0) discard;
        // A bulb: a small hot core, a faint halo. Haze: only the soft falloff.
        float a = vCore > 0.5 ? exp(-r * 26.0) * 1.3 + exp(-r * 4.5) * 0.22 : exp(-r * 3.2) * (1.0 - r);
        gl_FragColor = vec4(vCol * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const glow = late(new Points(glowGeo, glowMat));
  glow.frustumCulled = false;
  glow.renderOrder = 11;
  root.add(glow);

  // The ripple's rings and the reflections' sources (strands sampled, signs).
  const strandRefs = bulbs.filter((_, i) => i % 5 === 2);
  const signRefs = signs.map((s) => ({ p: s.at.clone().addScaledVector(s.out, 0.15 + s.w / 2).setY(s.at.y + s.h / 2), c: tints[s.tint], bar: s.bar }));
  const v = new Vector3();
  const m = new Vector3();

  return {
    signs,
    /** Where the strands are fixed to the walls (they light the paint round them). */
    ends: strands.flatMap(([a, b]) => [a.p, b.p]),
    strands: strands.length,
    bulbs: bulbs.length,
    /**
     * Each frame: the bars' levels and the beat, the lights to reflect (in importance order: walkers, doors, windows,
     * shops), and the haze sprites (doorways, lit windows: centre, colour × strength, size in m).
     */
    update(f: { camera: PerspectiveCamera; res: { x: number; y: number }; pixelRatio: number; visible: boolean }, lv: NightLevels, lights: NightLight[], haze: { p: Vector3; c: [number, number, number]; size: number }[]) {
      road.visible = wires.visible = signMesh.visible = glow.visible = f.visible;
      if (!f.visible) return;
      const on = lv.on;
      roadMat.uniforms.uOn!.value = on;
      signMat.uniforms.uOn!.value = on;
      glowMat.uniforms.uOn!.value = on;
      glowMat.uniforms.uPx!.value = f.pixelRatio;
      glowMat.uniforms.uH!.value = f.res.y;
      // Bar signs breathe with their bar (and fade as it empties / brighten as it fills).
      const lvl = (b: { level: number; pulse: number }) => (0.35 + 0.65 * b.level) * (1 + b.pulse * (lv.breath - 0.5) * 2);
      (signMat.uniforms.uBar!.value as number[])[0] = lvl(lv.sender);
      (signMat.uniforms.uBar!.value as number[])[1] = lvl(lv.receiver);
      // Ripples: a ring out from each door on each beat, as strong as the bar's pulse.
      const ring = lv.motion ? (1 - lv.phase) ** 2 : 0;
      (roadMat.uniforms.uRing!.value as number[])[0] = ring * lv.sender.pulse * 1.4 * on;
      (roadMat.uniforms.uRing!.value as number[])[1] = ring * lv.receiver.pulse * 1.4 * on;
      roadMat.uniforms.uRingR!.value = 0.6 + lv.phase * RIPPLE.reach;

      // Haze sprites (after the bulbs): the landmark's, and a soft halo round each sign.
      const hz = [...haze];
      for (const sr of signRefs) {
        const k2 = (sr.bar === 0 ? 1 : sr.bar === 1 ? lvl(lv.sender) : lvl(lv.receiver)) * 0.07 * on;
        hz.push({ p: sr.p, c: [sr.c.r * k2, sr.c.g * k2, sr.c.b * k2], size: 2.6 });
      }
      let k = bulbs.length;
      for (const h of hz) {
        if (k >= G) break;
        gpos.set([h.p.x, h.p.y, h.p.z], k * 3);
        gcol.set(h.c, k * 3);
        gsize[k] = h.size;
        gcore[k] = 0;
        k++;
      }
      for (; k < G; k++) gcol.set([0, 0, 0], k * 3);
      for (const a of ['position', 'aCol', 'aSize', 'aCore']) glowGeo.attributes[a]!.needsUpdate = true;

      // Reflections: each light's mirror image under the road, projected; the streak runs from under the light to past it.
      const cam = f.camera;
      const all: NightLight[] = [...lights];
      for (const s of signRefs) {
        const k2 = (s.bar === 0 ? 0.5 : s.bar === 1 ? lvl(lv.sender) * 0.5 : lvl(lv.receiver) * 0.5) * on;
        all.push({ p: s.p, r: s.c.r * k2, g: s.c.g * k2, b: s.c.b * k2 });
      }
      for (const b of strandRefs) all.push({ p: b, r: warm.r * 0.22 * on, g: warm.g * 0.22 * on, b: warm.b * 0.22 * on });
      const P = roadMat.uniforms.uRef!.value as Vector3[];
      const S = roadMat.uniforms.uRefS!.value as Vector3[];
      const C = roadMat.uniforms.uRefC!.value as Vector3[];
      const focal = (cam.projectionMatrix.elements[5]! * f.res.y) / 2;
      let n = 0;
      for (const l of all) {
        if (n >= REF) break;
        const gy = g(l.p.x, l.p.z) + 0.12;
        const hgt = l.p.y - gy;
        if (hgt <= 0.05) continue;
        m.set(l.p.x, gy - hgt, l.p.z);
        v.copy(m).applyMatrix4(cam.matrixWorldInverse);
        const depth = -v.z;
        if (depth < 1) continue;
        m.project(cam);
        const mx = (m.x * 0.5 + 0.5) * f.res.x;
        const my = (m.y * 0.5 + 0.5) * f.res.y;
        if (mx < -200 || mx > f.res.x + 200 || my > f.res.y + 200) continue;
        v.set(l.p.x, gy, l.p.z).project(cam);
        const cy = (v.y * 0.5 + 0.5) * f.res.y;
        P[n]!.set(mx, (my + cy) / 2 - Math.abs(cy - my) * 0.35, 0);
        S[n]!.set(Math.max(1.5 * f.pixelRatio, (0.16 * focal) / depth), Math.max(3 * f.pixelRatio, Math.abs(cy - my) * 0.8), 0);
        C[n]!.set(l.r, l.g, l.b);
        n++;
      }
      roadMat.uniforms.uRefN!.value = n;
    },
    dispose() {
      unlate(glow);
      for (const x of [roadGeo, wireGeo, signGeo, glowGeo]) x.dispose();
      for (const x of [roadMat, wireMat, signMat, glowMat]) x.dispose();
    },
  };
}

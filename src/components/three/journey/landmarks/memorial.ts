import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Points,
  ShaderMaterial,
  Vector3,
  Vector4,
  type PerspectiveCamera,
} from 'three';
import { MEM_CLEAR, MEMORIAL, memorialAt, type Vec3 } from '../../../../journey/route';
import { journey } from '../../../journey/state';
import { baseLights, loadCity } from '../city/city';
import type { SharedCity } from '../city/shared';
import { late, unlate } from '../late-pass';
import { createBeats } from './beats';
import { projectBox, TagLayer, type TagState } from './tags';
import type { Landmark, LandmarkContext } from './types';

/**
 * Stop 5: Memorial University (the St. John's campus, OSM way 843545518) → the CAIR internship, the BSc and the AWS
 * certification (src/content/experience/*.yaml).
 *
 * One timeline line drawn across the campus, south-west to north-east through its core (route.ts MEMORIAL), 20 m or
 * more over every roof near it, so no building hides it. Four markers, equally spaced (the dates on the labels carry
 * the real timing), each with a thin drop-line to open ground and a soft pool of light where it lands: on no building
 * (every drop point is more than MEMORIAL.open metres from any footprint), so nothing claims where anything happened.
 * The campus is the Signal city (charcoal, fine edges), its windows dark while the stop is on screen and the rest of it
 * sinking into the haze: the timeline is the only light.
 *
 * The markers' dates and labels come from the yaml only, through index.astro and the stage's `data-memorial`
 * attribute (lib/content.ts experienceMarks): no date is written here. The last one has no end date (CAIR, ongoing): its
 * marker keeps pulsing, and past it the line runs on, fading, to the line's end.
 *
 * The beats (route.ts cues bsc → done, beats.ts: real-time minimums, catch-up, the parked loop; the camera waits for
 * each): the line draws on to the next marker; the marker lights; its drop-line falls to the ground and the pool comes
 * up; its labels appear (date over the brackets, the title under them). The camera tracks side-on along the line
 * (route.ts `track`): once the teaser has gone, the active marker is centred. From `rise` it widens to the whole line.
 * Reduced motion: the whole line, every marker, drop-line, pool and label.
 */

const CUES = ['bsc', 'complete', 'aws', 'cair', 'done'] as const;
const BEATS = CUES.length - 1;
/** Seconds each beat takes at least. */
const MIN_S = [2.2, 2.4, 2.4, 2.6];
/** Within a beat (fractions): the line reaches the marker by DRAW; the marker lights, the drop-line falls, the pool. */
const DRAW = 0.5;
const LIGHT = [0.42, 0.58] as const;
const DROP = [0.5, 0.78] as const;
const POOL = [0.62, 0.95] as const;
/** Tag levels (the port's): a beat done, every label in the end view. */
const DONE = 0.5;
const DIAGRAM = 0.82;
/** The pools: radius on the ground (m). */
const POOL_R = 9;
/** The line's samples (its head moves along them). */
const LINE_N = 96;
/** Seconds between the ongoing marker's pulses. */
const PULSE_S = 1.7;
/** The campus around the line sinks this far into the haze (uRecede) while the stop is on screen. */
const RECEDE = 0.62;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
const ease = (x: number) => {
  const t = MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

interface Mark {
  date: string;
  label: string;
  ongoing: boolean;
}

/** The markers' dates and labels, from the stage's data attribute (index.astro, from the experience yaml). */
function readMarks(): Mark[] {
  const raw = document.querySelector<HTMLElement>('.stage')?.dataset.memorial;
  if (!raw) throw new Error('memorial: the stage has no data-memorial (index.astro)');
  const marks = JSON.parse(raw) as Mark[];
  if (marks.length !== MEMORIAL.markers) throw new Error(`memorial: ${marks.length} timeline marks for ${MEMORIAL.markers} markers (route.ts MEMORIAL)`);
  return marks;
}

export async function createMemorial(ctx: LandmarkContext, city: SharedCity): Promise<Landmark> {
  return build(ctx, city, await loadCity('campus'));
}

function build(ctx: LandmarkContext, city: SharedCity, data: Awaited<ReturnType<typeof loadCity>>): Landmark {
  const { shared } = ctx;
  const root = new Group();
  const layer = city.layer;
  const marks = readMarks();
  const M = MEMORIAL.markers;
  const a = ctx.anchor;
  const g = (x: number, z: number) => ctx.groundAt(x, z);
  const world = (v: Vec3, out = new Vector3()) => out.set(a.x + v[0], typeof v[1] === 'number' ? a.y + v[1] : v[1].sea, a.z + v[2]);
  const axis = new Vector3(MEMORIAL.axis[0], 0, MEMORIAL.axis[1]).normalize();
  const centre = world([MEMORIAL.centre[0], 0, MEMORIAL.centre[1]]);
  /** Along the line from its centre (m), of a world point. */
  const alongOf = (p: Vector3) => (p.x - centre.x) * axis.x + (p.z - centre.z) * axis.z;
  /** Marker k's distance along the line from its centre (m); any fraction of a spacing. */
  const dAt = (k: number) => (k - (M - 1) / 2) * MEMORIAL.spacing;
  /** The line's ends, in marker units, and t (0..1 along it) of marker k. */
  const K0 = (M - 1) / 2 - MEMORIAL.ends;
  const K1 = (M - 1) / 2 + MEMORIAL.ends;
  const tOf = (k: number) => (k - K0) / (K1 - K0);

  // ── The buildings (the campus OSM data): for the checks below and the debug occlusion test. ──
  const blds = data.buildings.map((r) => {
    const ring: [number, number][] = [];
    for (let i = 3; i + 1 < r.length; i += 2) ring.push([r[i]! / 10, r[i + 1]! / 10]);
    let lo = Infinity;
    let hi = -Infinity;
    for (const [x, z] of ring) {
      const h = Math.max(0, g(x, z));
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    const xs = ring.map((p) => p[0]);
    const zs = ring.map((p) => p[1]);
    return { id: r[0]!, ring, lo, top: hi + r[1]! / 10, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as const };
  });
  const inside = (ring: [number, number][], x: number, z: number) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i]!;
      const [xj, zj] = ring[j]!;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  const segDist = (px: number, pz: number, ax: number, az: number, bx: number, bz: number) => {
    const ex = bx - ax;
    const ez = bz - az;
    const t = MathUtils.clamp(((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    return Math.hypot(px - ax - ex * t, pz - az - ez * t);
  };
  const distToBuilding = (b: (typeof blds)[number], x: number, z: number) => {
    if (inside(b.ring, x, z)) return -1;
    let d = Infinity;
    for (let i = 0; i < b.ring.length; i++) {
      const [ax, az] = b.ring[i]!;
      const [bx, bz] = b.ring[(i + 1) % b.ring.length]!;
      d = Math.min(d, segDist(x, z, ax, az, bx, bz));
    }
    return d;
  };

  // ── The line and the markers (world). ──
  const lineY = a.y + MEMORIAL.y;
  const markerAt = (k: number, out = new Vector3()) => world(memorialAt(k), out);
  const markers = Array.from({ length: M }, (_, k) => markerAt(k));
  const feet = markers.map((m) => new Vector3(m.x, g(m.x, m.z), m.z));
  const P0 = markerAt(K0);
  const P1 = markerAt(K1);

  // The checks route.ts promises: the line 20 m or more over every roof within its corridor (and over the ground), every
  // drop point in open ground. A failure throws (the scene falls back to its still: never a hidden line).
  let need = -Infinity;
  let worstId = 0;
  for (const b of blds) {
    if (b.box[2] < Math.min(P0.x, P1.x) - 60 || b.box[0] > Math.max(P0.x, P1.x) + 60 || b.box[3] < Math.min(P0.z, P1.z) - 60 || b.box[1] > Math.max(P0.z, P1.z) + 60) continue;
    let near = inside(b.ring, P0.x, P0.z);
    for (const [x, z] of b.ring) if (segDist(x, z, P0.x, P0.z, P1.x, P1.z) <= MEMORIAL.corridor) near = true;
    // (An edge crossing the line with both corners outside the corridor.)
    for (let i = 0; !near && i <= 80; i++) {
      const p = P0.clone().lerp(P1, i / 80);
      if (inside(b.ring, p.x, p.z)) near = true;
    }
    if (near && b.top > need) {
      need = b.top;
      worstId = b.id;
    }
  }
  let ground = -Infinity;
  for (let i = 0; i <= 120; i++) {
    const p = P0.clone().lerp(P1, i / 120);
    ground = Math.max(ground, g(p.x, p.z));
  }
  const clearRoof = lineY - need;
  const clearGround = lineY - ground;
  if (clearRoof < 20 || clearGround < 20)
    throw new Error(
      `memorial: the line (${lineY.toFixed(1)} m) is ${clearRoof.toFixed(1)} m over the highest roof near it (OSM way ${worstId}, ${need.toFixed(1)} m) and ${clearGround.toFixed(1)} m over the ground; route.ts MEMORIAL.y needs at least ${(Math.max(need, ground) + 20 - a.y).toFixed(1)}`,
    );
  const open = feet.map((f) => Math.min(...blds.map((b) => (Math.abs(b.box[0] - f.x) > 200 || Math.abs(b.box[1] - f.z) > 200 ? Infinity : distToBuilding(b, f.x, f.z)))));
  open.forEach((d, k) => {
    if (d < MEMORIAL.open) throw new Error(`memorial: marker ${k}'s drop point is ${d.toFixed(1)} m from a building (route.ts MEMORIAL.open: ${MEMORIAL.open})`);
  });

  // ── Ribbons: the line (strip 0) and the drop-lines (1..M), screen-space, per-strip state in uniforms. ──
  const strips: Vector3[][] = [Array.from({ length: LINE_N }, (_, i) => P0.clone().lerp(P1, i / (LINE_N - 1))), ...markers.map((m, k) => [m.clone(), feet[k]!.clone()])];
  const S = strips.length;
  const ribGeo = new BufferGeometry();
  {
    const pos: number[] = [];
    const next: number[] = [];
    const aT: number[] = [];
    const side: number[] = [];
    const strip: number[] = [];
    const index: number[] = [];
    strips.forEach((pts, s) => {
      const base = pos.length / 3;
      pts.forEach((p, k) => {
        const q = k < pts.length - 1 ? pts[k + 1]! : p.clone().multiplyScalar(2).sub(pts[k - 1]!);
        for (const sd of [-1, 1]) {
          pos.push(p.x, p.y, p.z);
          next.push(q.x, q.y, q.z);
          aT.push(k / (pts.length - 1));
          side.push(sd);
          strip.push(s);
        }
        if (k < pts.length - 1) {
          const i = base + k * 2;
          index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
        }
      });
    });
    ribGeo.setIndex(index);
    ribGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    ribGeo.setAttribute('aNext', new BufferAttribute(new Float32Array(next), 3));
    ribGeo.setAttribute('aT', new BufferAttribute(new Float32Array(aT), 1));
    ribGeo.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 1));
    ribGeo.setAttribute('aStrip', new BufferAttribute(new Float32Array(strip), 1));
  }
  const ribMat = new ShaderMaterial({
    uniforms: {
      uRes: shared.uResolution,
      uAccent: shared.uAccent,
      uWire: shared.uWire,
      uPx: { value: 1 },
      uTime: { value: 0 },
      // Per strip: head (0..1 along it), gain, width (CSS px), ghost (the undrawn part's level).
      uStrip: { value: Array.from({ length: S }, () => new Vector4()) },
      // The line's ongoing tail: from t = x on, drawn up to y, its flow on (z); w: where its ghost starts (the first
      // marker: the line's start runs under the teaser at the arrival).
      uTail: { value: new Vector4(1, 1, 0, 0) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aNext;
      attribute float aT, aSide, aStrip;
      uniform vec2 uRes;
      uniform float uPx;
      uniform vec4 uStrip[${S}];
      varying float vT, vSide;
      varying vec4 vS;
      varying float vLine;
      void main() {
        vT = aT;
        vSide = aSide;
        vS = uStrip[int(aStrip + 0.5)];
        vLine = 1.0 - step(0.5, aStrip);
        vec4 c = projectionMatrix * viewMatrix * vec4(position, 1.0);
        vec4 m = projectionMatrix * viewMatrix * vec4(aNext, 1.0);
        if (vS.y <= 0.001 || c.w <= 0.05 || m.w <= 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec2 cs = c.xy / c.w * uRes * 0.5;
        vec2 ms = m.xy / m.w * uRes * 0.5;
        vec2 d = ms - cs;
        float L = length(d);
        vec2 dir = L > 1e-4 ? d / L : vec2(1.0, 0.0);
        vec2 nrm = vec2(-dir.y, dir.x);
        vec2 p = cs + nrm * aSide * uPx * vS.z * 0.5;
        gl_Position = vec4(p / (uRes * 0.5) * c.w, c.z, c.w);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uWire;
      uniform float uTime;
      uniform vec4 uTail;
      varying float vT, vSide;
      varying vec4 vS;
      varying float vLine;
      void main() {
        float across = exp(-vSide * vSide * 2.2) * (1.0 - vSide * vSide * 0.6);
        float head = vS.x;
        float drawn = step(vT, head);
        // The head hot as it travels; behind it the steady line; ahead of it (the line only) a faint ghost of its path.
        float hot = exp(-(head - vT) / 0.03) * step(head, 0.999) * drawn;
        float a = (0.9 * drawn + 1.4 * hot) * across;
        a += vS.w * (1.0 - drawn) * across * (vLine > 0.5 ? step(uTail.w, vT) : 1.0);
        // The ongoing tail (past the last marker): dashes flowing outward, fading towards the line's end.
        if (vLine > 0.5 && vT > uTail.x) {
          float k = (vT - uTail.x) / max(1e-3, 1.0 - uTail.x);
          float on = step(vT, uTail.x + (1.0 - uTail.x) * uTail.y);
          float dash = mix(1.0, 0.45 + 0.55 * step(0.5, fract(k * 7.0 - uTime * 0.6)), uTail.z);
          a = (0.75 * (1.0 - k) + 0.12) * dash * on * across + vS.w * (1.0 - on) * across;
        }
        a *= vS.y;
        if (a <= 0.003) discard;
        vec3 col = mix(uAccent * 1.3, uWire * 1.5 + uAccent * 0.6, hot);
        gl_FragColor = vec4(col * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    toneMapped: false,
  });
  const ribbons = late(new Mesh(ribGeo, ribMat));
  ribbons.frustumCulled = false;
  ribbons.renderOrder = 10;
  root.add(ribbons);
  const stripSt = ribMat.uniforms.uStrip!.value as Vector4[];
  const tail = ribMat.uniforms.uTail!.value as Vector4;

  // ── The markers: point sprites (a ring round a bright core; the ongoing one sends out pulses). ──
  const mGeo = new BufferGeometry();
  const mPos = new Float32Array(M * 3);
  markers.forEach((m, k) => m.toArray(mPos, k * 3));
  const mOn = new Float32Array(M);
  const mAct = new Float32Array(M);
  const mOngoing = new Float32Array(marks.map((m) => (m.ongoing ? 1 : 0)));
  mGeo.setAttribute('position', new BufferAttribute(mPos, 3));
  mGeo.setAttribute('aOn', new BufferAttribute(mOn, 1));
  mGeo.setAttribute('aAct', new BufferAttribute(mAct, 1));
  mGeo.setAttribute('aOngoing', new BufferAttribute(mOngoing, 1));
  const mMat = new ShaderMaterial({
    uniforms: { uAccent: shared.uAccent, uWire: shared.uWire, uPx: { value: 1 }, uTime: { value: 0 }, uMotion: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aOn, aAct, aOngoing;
      uniform float uPx;
      varying float vOn, vAct, vOngoing;
      void main() {
        vOn = aOn;
        vAct = aAct;
        vOngoing = aOngoing;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        // Room for the pulse's ring (the ongoing marker).
        gl_PointSize = aOn > 0.0 ? uPx * mix(30.0, 64.0, aOngoing) : 0.0;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uWire;
      uniform float uTime, uMotion;
      varying float vOn, vAct, vOngoing;
      void main() {
        // In units of the 30 px marker (the ongoing sprite is larger: the same marker, room round it).
        vec2 q = (gl_PointCoord * 2.0 - 1.0) * mix(1.0, 64.0 / 30.0, vOngoing);
        float r = length(q);
        float core = exp(-r * r * 40.0);
        float w = fwidth(r) * 1.2;
        float ring = 1.0 - smoothstep(0.0, w * 1.5, abs(r - 0.42));
        float halo = exp(-r * r * 6.0) * 0.35;
        float a = (core * 1.6 + ring * 0.85 + halo) * vOn * (1.0 + 0.5 * vAct);
        // Ongoing (no end date): a ring runs out from it again and again (still under reduced motion: a second ring).
        if (vOngoing > 0.5) {
          float ph = uMotion > 0.5 ? fract(uTime / ${PULSE_S.toFixed(2)}) : 0.55;
          float rr = 0.42 + ph * 1.6;
          float pulse = (1.0 - smoothstep(0.0, w * 2.0, abs(r - rr))) * (1.0 - ph) * (uMotion > 0.5 ? 1.0 : 0.6);
          a += pulse * 0.9 * vOn;
        }
        if (a <= 0.003) discard;
        vec3 col = mix(uAccent * 1.5, uWire * 1.4 + uAccent * 0.5, core);
        gl_FragColor = vec4(col * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const markerPts = late(new Points(mGeo, mMat));
  markerPts.frustumCulled = false;
  markerPts.renderOrder = 12;
  root.add(markerPts);

  // ── The pools: a soft disc of light on the ground under each marker, and a fine ring round it. ──
  const pGeo = new BufferGeometry();
  {
    const pos: number[] = [];
    const uv: number[] = [];
    const id: number[] = [];
    const index: number[] = [];
    feet.forEach((f, k) => {
      // A grid draped on the terrain (it is not flat at 9 m).
      const N = 8;
      const base = pos.length / 3;
      for (let j = 0; j <= N; j++)
        for (let i = 0; i <= N; i++) {
          const x = f.x + (i / N - 0.5) * 2 * POOL_R;
          const z = f.z + (j / N - 0.5) * 2 * POOL_R;
          pos.push(x, g(x, z) + 0.25, z);
          uv.push(i / N, j / N);
          id.push(k);
        }
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const c = base + j * (N + 1) + i;
          index.push(c, c + N + 1, c + 1, c + 1, c + N + 1, c + N + 2);
        }
    });
    pGeo.setIndex(index);
    pGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    pGeo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    pGeo.setAttribute('aId', new BufferAttribute(new Float32Array(id), 1));
  }
  const pMat = new ShaderMaterial({
    uniforms: { uAccent: shared.uAccent, uPool: { value: Array.from({ length: M }, () => 0) } },
    vertexShader: /* glsl */ `
      attribute float aId;
      uniform float uPool[${M}];
      varying vec2 vUv;
      varying float vOn;
      void main() {
        vUv = uv;
        vOn = uPool[int(aId + 0.5)];
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent;
      varying vec2 vUv;
      varying float vOn;
      void main() {
        float r = length(vUv * 2.0 - 1.0);
        float w = fwidth(r) * 1.2;
        float glow = exp(-r * r * 5.0) * 0.55;
        float ring = (1.0 - smoothstep(0.0, w * 1.5, abs(r - 0.55))) * 0.6;
        float a = (glow + ring) * vOn * step(r, 1.0);
        if (a <= 0.003) discard;
        gl_FragColor = vec4(uAccent * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    toneMapped: false,
  });
  const pools = late(new Mesh(pGeo, pMat));
  pools.frustumCulled = false;
  pools.renderOrder = 9;
  root.add(pools);
  const poolOn = pMat.uniforms.uPool!.value as number[];

  // ── Tags: per marker, the date (over its brackets) and the title (under them). ──
  const LABELS = [...marks.map((m) => m.date), ...marks.map((m) => m.label)];
  const tags = new TagLayer(shared, 2 * M, LABELS);
  for (const m of tags.meshes) root.add(m);

  // ── Picks: the markers and the line open the chapter. ──
  const PICK_OFF = 31;
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  const picks = markers.map((m, k) => {
    const p = new Mesh(pickGeo, pickMat);
    p.position.copy(m).setY((m.y + feet[k]!.y) / 2);
    p.scale.set(14, m.y - feet[k]!.y + 10, 14);
    root.add(p);
    return p;
  });

  // ── State. ──
  const beats = createBeats({ name: 'memorial', cues: CUES, minS: MIN_S, rush: 'rise', finale: 0.9 });
  const st = { staged: false, recede: 0 };
  const v = new Vector3();
  const phone = () => Math.min(innerWidth, innerHeight) < 700;

  /** The line's head (0..1 along it) at phase p: on to marker k over the first DRAW of beat k. */
  const headAt = (p: number) => {
    if (p <= 0) return 0;
    const k = Math.min(BEATS - 1, Math.floor(p));
    const s = p - k;
    const from = k === 0 ? 0 : tOf(k - 1);
    return MathUtils.lerp(from, tOf(k), ease(s / DRAW));
  };
  /** Where the action is along the line (m from its centre): the head while it travels, then the marker it reached. */
  const actionAlong = (p: number) => {
    if (p >= BEATS) return dAt(M - 1);
    const k = Math.floor(p);
    const s = p - k;
    if (k === 0) return dAt(0);
    return MathUtils.lerp(dAt(k - 1), dAt(k), ease(s / DRAW));
  };
  /** Each marker's state at phase p (0..BEATS); reduced motion: all on. */
  const markAt = (k: number, p: number, reduced: boolean) => {
    if (reduced) return { on: 1, drop: 1, pool: 1, tag: true };
    const s = p - k;
    return { on: ease(smooth(LIGHT[0], LIGHT[1], s)), drop: ease(smooth(DROP[0], DROP[1], s)), pool: ease(smooth(POOL[0], POOL[1], s)), tag: s >= LIGHT[0] };
  };

  // On screen, the campus's state is asserted every frame (dark windows); off, it is undone once.
  const stage = (on: boolean) => {
    if (!on && !st.staged) return;
    st.staged = on;
    if (on) layer.setWindows(() => true, { lit: 0, gain: 0 });
    else layer.setWindows(() => true, baseLights);
  };

  /** The camera's offset along the line from the action, as the fitted centred keys put it. */
  let offset: { aspect: number; d: number } | null = null;
  const offsetFor = (f: Parameters<Landmark['update']>[0]) => {
    const aspect = (f.camera as PerspectiveCamera).aspect;
    if (!offset || offset.aspect !== aspect) {
      const s = ctx.shotAt(f.entry.dwellStart + MEM_CLEAR, aspect < 0.9);
      offset = { aspect, d: alongOf(s.pos) - dAt(0) };
    }
    return offset.d;
  };

  return {
    root,
    picks,
    camera(f, cam) {
      const e = f.entry;
      if (f.u < e.dwellStart || f.u > e.end) return;
      // The camera waits for what shows (beats.ts): while a beat is still playing behind scroll, the route's camera where
      // scroll would show it; the rise (from `rise`) only once the last beat has played.
      const u = beats.cameraU(f);
      if (u < f.u - 1e-3) {
        const held = ctx.shotAt(u, (f.camera as PerspectiveCamera).aspect < 0.9);
        cam.pos.copy(held.pos);
        cam.target.copy(held.target);
        cam.fov = held.fov;
      }
      // Reduced motion: once the teaser has gone, the whole line at once (the wide view the end rises to).
      if (f.reduced) {
        if (f.u >= e.dwellStart + MEM_CLEAR) {
          const wide = ctx.shotAt(e.end - 0.01, (f.camera as PerspectiveCamera).aspect < 0.9);
          cam.pos.copy(wide.pos);
          cam.target.copy(wide.target);
          cam.fov = wide.fov;
        }
        return;
      }
      // Side-on tracking (as the port's lane): from MEM_CLEAR the fitted keys centre each marker at its beat; between
      // them the camera follows the action itself along the line (the head, then the marker it lit), so the active marker
      // stays centred. The action never goes back, so neither does the camera. Eases out from `rise` into the wide view.
      const from = e.dwellStart + MEM_CLEAR;
      if (u < from) return;
      const w = 1 - smooth(beats.cue(f, 'rise'), e.end, u);
      const want = actionAlong(beats.scrollPhase(f, u)) + offsetFor(f);
      const d = (want - alongOf(cam.pos)) * w;
      cam.pos.addScaledVector(axis, d);
      cam.target.addScaledVector(axis, d);
    },
    update(f) {
      const e = f.entry;
      city.frame(f, centre, 3);
      const span = e.dwellStart - e.start;
      // On screen from the approach's second half (the campus comes up ahead) until the end has carried the camera off.
      const near = f.u >= e.start + span * 0.4 && f.u < e.end + 140;
      stage(near);
      st.recede = smooth(e.start + span * 0.4, e.dwellStart - 10, f.u) * (1 - smooth(e.end + 60, e.end + 140, f.u));
      const rc = layer.material.uniforms.uRecede as { value: number };
      rc.value = Math.max(rc.value, RECEDE * st.recede);
      if (f.u >= e.start && f.u < e.end) layer.material.uniforms.uNear!.value = 0;
      root.visible = near;

      const bs = beats.update(f);
      const motion = !f.reduced;
      const arrived = f.u >= e.dwellStart - 1;
      const p = !motion ? (arrived ? BEATS : 0) : f.u < e.dwellStart ? 0 : bs.p;
      const fade = bs.fade;
      // With its chapter open, the scene shows the whole timeline the panel lists (as reduced motion does).
      const panel = journey.dialog?.kind === 'chapter' && journey.dialog.entry === e.entry.id;
      const reducedAll = (!motion && arrived) || panel;

      // The line: drawn to its head; a faint ghost of its path from the arrival on (the teaser's frame reads).
      const ghost = 0.08 * smooth(e.dwellStart - 40, e.dwellStart, f.u);
      const head = reducedAll ? tOf(M - 1) : headAt(p);
      const s0 = stripSt[0]!;
      s0.set(head, near ? fade : 0, phone() ? 2.2 : 2.6, ghost);
      // Past the last marker (ongoing): the line runs on to its end, fading, its dashes flowing outward.
      const last = marks[M - 1]!.ongoing;
      tail.x = tOf(M - 1);
      tail.w = tOf(0);
      tail.y = last ? (reducedAll ? 1 : ease(smooth(BEATS - 1 + POOL[0], BEATS, p))) : 0;
      tail.z = motion ? 1 : 0;
      for (let k = 0; k < M; k++) {
        const s = markAt(k, p, reducedAll);
        stripSt[k + 1]!.set(s.drop, near ? fade * (s.drop > 0 ? 0.7 : 0) : 0, 1.2, 0);
        mOn[k] = near ? s.on * fade : 0;
        // The active beat's marker a little brighter.
        mAct[k] = motion && p < BEATS && Math.floor(p) === k ? 1 : 0;
        poolOn[k] = near ? s.pool * fade : 0;
      }
      mGeo.attributes.aOn!.needsUpdate = true;
      mGeo.attributes.aAct!.needsUpdate = true;
      ribMat.uniforms.uPx!.value = mMat.uniforms.uPx!.value = f.pixelRatio;
      ribMat.uniforms.uTime!.value = mMat.uniforms.uTime!.value = f.time;
      mMat.uniforms.uMotion!.value = motion ? 1 : 0;

      // ── Tags: the active beat's labels full accent; a beat done at DONE; in the wide end view (and reduced motion)
      // every label at DIAGRAM, the ongoing one (the present) accent at full strength. ──
      const cam = f.camera as PerspectiveCamera;
      cam.updateMatrixWorld();
      const res = shared.uResolution.value;
      const frozen = !motion;
      // The final state's labels: reduced motion, or the chapter open.
      const final = frozen || panel;
      const show = near && fade > 0.5 && f.u >= e.dwellStart - 5;
      const sc = phone() ? 0.8 : 1;
      const end = final ? 1 : smooth(BEATS - 0.1, BEATS, p);
      for (let k = 0; k < M; k++) {
        const s = markAt(k, p, reducedAll);
        if (!show || !s.tag) {
          tags.set(k, null);
          tags.set(M + k, null);
          continue;
        }
        const active = !final && p < k + 1;
        const outcome = marks[k]!.ongoing;
        const age = final ? 9 : (p - k - LIGHT[0]) * 2;
        const lit = active || (outcome && end > 0.5);
        const level = active
          ? 1 - (1 - DONE) * smooth(k + 0.88, k + 1, p) * (outcome ? 1 - end : 1)
          : outcome
            ? MathUtils.lerp(DONE, 1, end)
            : MathUtils.lerp(DONE, DIAGRAM, end);
        const m = markers[k]!;
        const box = projectBox([v.copy(m).add(new Vector3(0, 2.2, 0)), m.clone().add(new Vector3(0, -2.2, 0)), m.clone().addScaledVector(axis, 2.2), m.clone().addScaledVector(axis, -2.2)], cam, res);
        const date: TagState = { ...box, age, row: k, altRow: k, altAge: lit ? (final ? 9 : age) : -1, level, priority: lit ? 3 : 2, hidden: box.behind, group: k + 1, scale: sc };
        tags.set(k, date);
        tags.set(M + k, { ...tags.below(box, f.pixelRatio), age, row: M + k, altRow: M + k, altAge: lit ? (final ? 9 : age) : -1, level, priority: lit ? 3 : 2, hidden: box.behind, bracket: false, group: k + 1, scale: sc });
      }
      tags.end(f.dt, f.pixelRatio, frozen);
      for (const pk of picks) pk.layers.set(f.active && f.u >= e.dwellStart - 5 ? 0 : PICK_OFF);

      // ?debug: the active marker on screen and fitCheck's centring rule (from MEM_CLEAR until `rise`); what stands
      // between the camera and the line (journey.__mem.blocked()).
      if (journey.traceShot && f.active) {
        const ph = motion ? p : Math.min(BEATS - 0.01, beats.scrollPhase(f));
        const act = v.copy(centre).addScaledVector(axis, actionAlong(ph)).setY(lineY);
        const ap = projectBox([act], cam, res);
        const at = { x: ap.cx / res.x, y: 1 - ap.cy / res.y };
        const inDwell = f.u >= e.dwellStart && f.u <= e.end;
        const required = motion && f.u >= e.dwellStart + MEM_CLEAR && f.u < beats.cue(f, 'rise');
        const av = journey.avoid;
        const px = at.x * innerWidth;
        const py = at.y * innerHeight;
        const under = !!av && px > av.x0 && px < av.x1 && py > av.y0 && py < av.y1;
        const centred = Math.abs(at.x - 0.5) <= 0.06 && Math.abs(at.y - 0.5) <= 0.12;
        const inFrame = at.x > 0.05 && at.x < 0.95 && at.y > 0.05 && at.y < 0.95;
        (journey as unknown as { __action: unknown }).__action = () =>
          inDwell ? { x: +at.x.toFixed(3), y: +at.y.toFixed(3), required, ok: required ? centred : inFrame && !under } : null;
        const camPos = cam.position.clone();
        (journey as unknown as { __mem: unknown }).__mem = {
          p,
          scroll: beats.scrollPhase(f),
          loop: bs.loop,
          camU: beats.st.cam,
          tags: tags.boxes,
          edge: tags.edgeHidden.map((i) => LABELS[i]),
          teaser: tags.teaserHidden.map((i) => LABELS[i]),
          lost: tags.overlapHidden,
          line: { y: +lineY.toFixed(1), overRoof: +clearRoof.toFixed(1), overGround: +clearGround.toFixed(1), highest: worstId },
          open: open.map((d) => +d.toFixed(1)),
          /** Buildings standing between the camera and the line, its markers or their drop points (OSM ids). */
          blocked: () => {
            // The line, the markers, their drop-lines and the pools' rims.
            const rims = feet.flatMap((f) => [0, 1, 2, 3].map((i) => f.clone().add(new Vector3(Math.cos(i * 1.571) * POOL_R * 0.8, 0.3, Math.sin(i * 1.571) * POOL_R * 0.8))));
            const drops = markers.map((m, k) => m.clone().lerp(feet[k]!, 0.5));
            const pts = [...markers, ...feet, ...rims, ...drops, ...Array.from({ length: 9 }, (_, i) => P0.clone().lerp(P1, i / 8))];
            const hit = new Set<number>();
            // (Only what is in frame.)
            const seen = (q: Vector3) => {
              const n = q.clone().project(cam);
              return n.z < 1 && Math.abs(n.x) <= 1 && Math.abs(n.y) <= 1;
            };
            for (const q of pts.filter(seen))
              for (let i = 1; i < 64; i++) {
                const s = camPos.clone().lerp(q, i / 64);
                for (const b of blds) {
                  if (s.x < b.box[0] || s.x > b.box[2] || s.z < b.box[1] || s.z > b.box[3] || s.y > b.top) continue;
                  if (inside(b.ring, s.x, s.z)) hit.add(b.id);
                }
              }
            return [...hit];
          },
        };
      }
    },
    dispose() {
      stage(false);
      for (const m of [ribbons, markerPts, pools]) unlate(m);
      tags.dispose();
      for (const x of [ribGeo, mGeo, pGeo, pickGeo]) x.dispose();
      for (const m of [ribMat, mMat, pMat, pickMat]) m.dispose();
    },
  };
}

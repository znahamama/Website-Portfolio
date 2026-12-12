import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  Vector4,
  type PerspectiveCamera,
} from 'three';
import { JB_CLEAR, JELLYBEAN } from '../../../../journey/route';
import { journey } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { loadCity, withReveal } from '../city/city';
import type { SharedCity } from '../city/shared';
import { nanSafe, withEdges } from '../effects';
import { late, unlate } from '../late-pass';
import { createBeats } from './beats';
import { projectBox, TagLayer, type TagState } from './tags';
import type { Landmark, LandmarkContext } from './types';

/**
 * Stop 4: Jellybean Row (the stepped terrace at the foot of Holloway Street, OSM node 11118258222) → JobDone, a Flutter
 * and Firebase marketplace where people post jobs and local fixers send offers.
 *
 * Colour enters the city here. The houses within 90 m of the node (route.ts JELLYBEAN; their OSM boxes are hidden in
 * the city layer) are rebuilt as St. John's row houses on their real footprints and heights: flat roofs with a
 * cornice, clapboard lines, trimmed windows, a door on the street front. They start as grey as the city; colour comes
 * up from their lit windows. The rest of downtown recedes into the haze while the stop is on screen.
 *
 * The beats (route.ts cues posted → done, beats.ts: real-time minimums, catch-up, the parked loop; the camera waits for
 * each to finish), labels only from the project's write-up (src/content/projects/jobdone.md):
 *  1. JOB POSTED: a window in the row's middle house lights and a map pin rises over its roof.
 *  2. OFFER: across the neighbourhood, a window lights in one house after another and an amber arc runs from it to the
 *     pin, each marked OFFER.
 *  3. ACCEPTED: one arc turns solid; the others fade.
 *  4. CHAT: messages run both ways along the accepted arc, and the colour spills out from the lit windows until every
 *     house is in full colour.
 * Reduced motion: the final state (the row in colour, the pin, the accepted arc; nothing travelling).
 */

/** A muted jellybean palette (only this stop uses it: the colour the rest of the route doesn't have). */
const PALETTE = ['#c2493d', '#e0ac3a', '#3b74b8', '#4d955a', '#8a5ca8', '#d9773a', '#3b9a96', '#c96487', '#d8c24a', '#5a86c9'];
/** The window grid on the houses' walls (metres). */
const WIN = { bay: 2.6, floor: 2.9, sill: 1.0 };
/** The cornice: how far it stands out from the walls, and its depth below the roof (metres). */
const CORNICE = { out: 0.45, depth: 0.7 };
/** The pin: its size (m) and how far over the roof it rises. */
const PIN = { size: 3.4, rise: 7 };
/** Arc samples, and arc height over the higher end (fraction of its length, + metres). */
const ARC_N = 40;
const ARC_LIFT = [0.3, 5] as const;

const CUES = ['posted', 'offers', 'accepted', 'chat', 'done'] as const;
const BEATS = CUES.length - 1;
/** Tag strength (the port's): a beat done, and every label in the end view. */
const DONE = 0.5;
const DIAGRAM = 0.82;
const MIN_S = [1.8, 3.4, 1.6, 2.6];

/** The street front: the walls whose outward normal faces this way (south-east, towards Water Street) get the door. */
const FRONT = new Vector3(0.55, 0, 0.83).normalize();

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
const ease = (x: number) => {
  const t = MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
const hash01 = (n: number) => (((Math.abs(n) * 2654435761) >>> 0) % 100000) / 100000;

/** The houses' shader patch: windows, trim, clapboard and colour (from per-house uniforms). */
function withHouses(m: ShaderMaterial, n: number, warm: Color) {
  const vmain = 'void main() {';
  const out = '// Unbuilt faces take the sky colour';
  if (!m.vertexShader.includes(vmain) || !m.fragmentShader.includes(out)) throw new Error('jellybean-row: unexpected structure shader');
  m.vertexShader = m.vertexShader.replace(
    vmain,
    `attribute vec4 wall;
attribute float building;
uniform vec3 uTint[${n}];
uniform vec4 uHouse[${n}];
varying vec4 vWall;
varying vec3 vTint;
varying vec4 vHouse;
varying float vId;
${vmain}
  vWall = wall;
  int hi = int(building + 0.5);
  vTint = uTint[hi];
  vHouse = uHouse[hi];
  vId = building;`,
  );
  m.fragmentShader = m.fragmentShader
    .replace('void main()', 'uniform vec3 uWarm;\nvarying vec4 vWall;\nvarying vec3 vTint;\nvarying vec4 vHouse;\nvarying float vId;\nvoid main()')
    .replace(
      out,
      `{
    // vHouse: x colour (0 grey .. 1 full), y the fraction of windows lit, z their brightness, w the spill's reach.
    float isWall = step(0.5, vWall.w);
    float trim = step(vWall.w, -0.5);
    float front = step(999.0, vWall.z);
    float wlen = mod(vWall.z, 1000.0);
    float pane = 0.0, frame = 0.0, on = 0.0, near = 0.0, clap = 0.0, seen = 0.0;
    if (isWall > 0.5) {
      vec2 cell = vec2(vWall.x / ${WIN.bay.toFixed(1)}, (vWall.y - ${WIN.sill.toFixed(1)}) / ${WIN.floor.toFixed(1)});
      vec2 id = floor(cell);
      vec2 fc = fract(cell);
      vec2 aw = max(fwidth(cell), vec2(1e-4));
      float bays = floor(wlen / ${WIN.bay.toFixed(1)});
      float floors = floor((vWall.w - ${WIN.sill.toFixed(1)} - ${(CORNICE.depth + 0.3).toFixed(1)}) / ${WIN.floor.toFixed(1)});
      float inGrid = step(0.0, id.x) * step(id.x, bays - 1.0) * step(0.0, id.y) * step(id.y, floors - 1.0);
      // The door: the street front's first bay, on the ground floor, down to the sill line.
      float door = front * step(id.x, 0.5) * step(id.y, 0.5) * step(0.0, id.x);
      vec2 lo0 = door > 0.5 ? vec2(0.3, -0.34) : vec2(0.31, 0.2);
      vec2 hi0 = door > 0.5 ? vec2(0.7, 0.74) : vec2(0.69, 0.76);
      vec2 a = smoothstep(lo0 - aw, lo0 + aw, fc) * (1.0 - smoothstep(hi0 - aw, hi0 + aw, fc));
      vec2 b = smoothstep(lo0 - 0.07 - aw, lo0 - 0.07 + aw, fc) * (1.0 - smoothstep(hi0 + 0.07 - aw, hi0 + 0.07 + aw, fc));
      pane = a.x * a.y * inGrid;
      frame = max(0.0, b.x * b.y - a.x * a.y) * inGrid;
      seen = 1.0 - smoothstep(0.2, 0.45, max(aw.x, aw.y));
      on = step(hash13(vec3(id, vId * 0.173 + 1.0)), vHouse.y) * (1.0 - door);
      // A lit window's colour: round it, out to the spill's reach (metres).
      vec2 dm = (fc - vec2(0.5, 0.48)) * vec2(${WIN.bay.toFixed(1)}, ${WIN.floor.toFixed(1)});
      near = on * inGrid * exp(-length(dm) / max(vHouse.w, 0.05));
      // Clapboard: fine horizontal courses, gone where they would be under a pixel.
      float cy = vWall.y / 0.24;
      float cw = max(fwidth(cy), 1e-4);
      clap = (1.0 - smoothstep(0.0, cw * 1.3, abs(fract(cy) - 0.5) * 2.0 - 0.86)) * (1.0 - smoothstep(0.25, 0.6, cw));
    }
    float amt = clamp(vHouse.x * vHouse.x + near * 1.4, 0.0, 1.0) * solid;
    // The house's own colour, lit by the scene's light and a little of its own glow (it reads at night).
    vec3 paint = vTint * (0.2 + 0.25 * hemi + 0.9 * diff) + vTint * 0.12 * amt;
    lit = mix(lit, paint, amt);
    lit *= 1.0 - 0.18 * clap * isWall * (1.0 - frame);
    // Trim (window frames, the cornice): off-white, brighter as the colour comes up.
    vec3 white = vec3(0.86, 0.84, 0.8) * (0.22 + 0.3 * hemi + 0.8 * diff);
    lit = mix(lit, mix(lit * 1.4 + uWire * 0.05, white, 0.3 + 0.7 * vHouse.x), max(trim, frame * seen) * 0.9);
    // Panes: dark glass, or lit warm.
    lit = mix(lit, lit * 0.35, pane * seen);
    lit += uWarm * vHouse.z * (0.85 + 0.3 * hash13(vec3(floor(vWall.xy), vId))) * pane * on * mix(0.5, 1.0, seen) * solid;
  }
  ${out}`,
    );
  m.uniforms.uWarm = { value: warm };
  m.uniforms.uTint = { value: Array.from({ length: n }, () => new Vector3()) };
  m.uniforms.uHouse = { value: Array.from({ length: n }, () => new Vector4()) };
  m.needsUpdate = true;
  return m;
}

interface House {
  id: number;
  ring: [number, number][];
  ground: number;
  roof: number;
  centre: Vector3;
  /** The window an offer leaves from: on the wall facing the pin, a floor up. */
  window: Vector3;
  corners: Vector3[];
  /** 0..1, how far it is from the posted house (the colour's wave). */
  wave: number;
}

/** The houses come from the city's OSM data (the same cached load as the layer). */
export async function createJellybeanRow(ctx: LandmarkContext, city: SharedCity): Promise<Landmark> {
  return build(ctx, city, await loadCity('downtown'));
}

function build(ctx: LandmarkContext, city: SharedCity, data: Awaited<ReturnType<typeof loadCity>>): Landmark {
  const { shared, tokens } = ctx;
  const root = new Group();
  const phone = Math.min(innerWidth, innerHeight) < 700;
  const ALL: number[] = [...JELLYBEAN.row, ...JELLYBEAN.others];
  const layer = city.layer;
  // The city stops drawing these while the stop draws its own: from the entry before this one (the port, where this
  // stop loads) onward, the same however the reader came (a stop loads lazily; before its window the city's boxes stand).
  const mine = new Set(ALL);
  const idx = ctx.timeline.entries.findIndex((x) => x.entry.id === 'jellybean-row');
  const ownFrom = ctx.timeline.entries[Math.max(0, idx - 1)]!.start;
  let own: boolean | null = null;

  // ── The houses, from their OSM footprints and heights (as the city builds them). ──
  const g = ctx.groundAt;
  const recs = new Map(data.buildings.map((r) => [r[0]!, r]));
  const houses: House[] = ALL.map((id) => {
    const r = recs.get(id);
    if (!r) throw new Error(`jellybean-row: OSM way ${id} is not in the city data`);
    const ring: [number, number][] = [];
    for (let i = 3; i + 1 < r.length; i += 2) ring.push([r[i]! / 10, r[i + 1]! / 10]);
    let lo = Infinity;
    let hi = -Infinity;
    for (const [x, z] of ring) {
      lo = Math.min(lo, g(x, z));
      hi = Math.max(hi, g(x, z));
    }
    const ground = (lo + hi) / 2;
    const roof = ground + r[1]! / 10;
    const cx = ring.reduce((t, p) => t + p[0], 0) / ring.length;
    const cz = ring.reduce((t, p) => t + p[1], 0) / ring.length;
    const xs = ring.map((p) => p[0]);
    const zs = ring.map((p) => p[1]);
    const corners = [Math.min(...xs), Math.max(...xs)].flatMap((x) => [Math.min(...zs), Math.max(...zs)].flatMap((z) => [lo - 0.5, roof].map((y) => new Vector3(x, y, z))));
    return { id, ring, ground, roof, centre: new Vector3(cx, ground, cz), window: new Vector3(), corners, wave: 0 };
  });
  const byId = new Map(houses.map((h) => [h.id, h]));
  const posted = byId.get(JELLYBEAN.posted)!;
  const far = Math.max(...houses.map((h) => h.centre.distanceTo(posted.centre)));
  for (const h of houses) h.wave = h.centre.distanceTo(posted.centre) / far;
  // The pin stands over the posted house's roof; an offer's window is on the house's wall facing it.
  const pinBase = posted.centre.clone().setY(posted.roof + 1.2);
  for (const h of houses) {
    const d = pinBase.clone().sub(h.centre).setY(0).normalize();
    // Out from the centre towards the pin, to the footprint's edge (a ray march, coarse is enough).
    const p = h.centre.clone();
    const inside = (x: number, z: number) => {
      let c = false;
      for (let i = 0, j = h.ring.length - 1; i < h.ring.length; j = i++) {
        const [xi, zi] = h.ring[i]!;
        const [xj, zj] = h.ring[j]!;
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
      }
      return c;
    };
    for (let k = 0; k < 60 && inside(p.x, p.z); k++) p.addScaledVector(d, 0.5);
    h.window.set(p.x, h.ground + WIN.sill + WIN.floor * 1.4, p.z);
  }

  const b = new Builder();
  houses.forEach((h, i) => {
    b.walls = i;
    b.ground = h.ground;
    // Walls (a door on the street front: its wall length is tagged + 1000), the roof.
    const n = h.ring.length;
    let area = 0;
    for (let k = 0; k < n; k++) {
      const [ax, az] = h.ring[k]!;
      const [bx, bz] = h.ring[(k + 1) % n]!;
      area += ax * bz - bx * az;
    }
    const ccw = area > 0;
    for (let k = 0; k < n; k++) {
      const [ax, az] = h.ring[k]!;
      const [bx, bz] = h.ring[(k + 1) % n]!;
      const ex = bx - ax;
      const ez = bz - az;
      const len = Math.hypot(ex, ez);
      if (len < 0.2) continue;
      // Outward normal (x east, z south: a counter-clockwise ring in x/z has its outside on the right of each edge).
      const nx = (ccw ? ez : -ez) / len;
      const nz = (ccw ? -ex : ex) / len;
      const front = nx * FRONT.x + nz * FRONT.z > 0.55 && len > WIN.bay * 1.2;
      const wb = new Builder();
      wb.walls = i;
      wb.ground = h.ground;
      wb.footprint(
        [
          [ax, az],
          [bx, bz],
        ],
        h.ground - 1.2,
        h.roof,
        0.62,
        false,
        h.ground,
      );
      // Builder.footprint closes the ring: keep only the first edge's two triangles (the wall a→b).
      const keep = 9 * 2;
      b.pos.push(...wb.pos.slice(0, keep));
      b.bary.push(...wb.bary.slice(0, keep));
      b.shade.push(...wb.shade.slice(0, 6));
      const wall = wb.wall.slice(0, 24);
      if (front) for (let v = 0; v < 6; v++) wall[v * 4 + 2]! += 1000;
      b.wall.push(...wall);
      b.building.push(...wb.building.slice(0, 6));
    }
    // The roof, flat, and the cornice: a band standing out from the walls under the roof line (trim: wall w = -1).
    b.wallFill = [0, 0, 0, 0];
    // (Dark: tar roofs, so the painted walls carry the colour.)
    b.footprint(h.ring, h.roof - 0.01, h.roof, 0.22, true);
    b.wallFill = [0, 0, 0, -1];
    const c = h.centre;
    const outRing = h.ring.map(([x, z]): [number, number] => {
      const dx = x - c.x;
      const dz = z - c.z;
      const d = Math.hypot(dx, dz) || 1;
      return [x + (dx / d) * CORNICE.out, z + (dz / d) * CORNICE.out];
    });
    // (No cap: the roof shows inside it, the band standing a little proud of the roof as a parapet.)
    b.footprint(outRing, h.roof - CORNICE.depth, h.roof + 0.25, 0.7, false);
    b.wallFill = [0, 0, 0, 0];
  });
  const houseGeo = b.geometry();
  const warm = new Color(getComputedStyle(document.documentElement).getPropertyValue('--signal-fire').trim() || '#ff7a3d').lerp(new Color(1, 0.8, 0.5), 0.55);
  const houseMat = withHouses(
    withEdges(withReveal(nanSafe(structureMaterial(shared, tokens.stone, { vertical: true, shade: true })), 1), { fill: 0.28, rim: 0.7, wire: 0.55 }),
    houses.length,
    warm,
  );
  houseMat.uniforms.uSoft!.value = 3;
  houseMat.uniforms.uNoiseAmp!.value = 3;
  const houseWire = { value: tokens.wire.clone() };
  houseMat.uniforms.uWire = houseWire;
  // Fully built (the city around them is): they stand from the first frame they are drawn.
  houseMat.uniforms.uOrigin!.value.copy(posted.centre);
  houseMat.uniforms.uDraw!.value = houseMat.uniforms.uScan!.value = houseMat.uniforms.uBuild!.value = 1e5;
  const tints = houseMat.uniforms.uTint!.value as Vector3[];
  /** Per house: colour, lit fraction, window brightness, spill reach (withHouses). */
  const st4 = houseMat.uniforms.uHouse!.value as Vector4[];
  houses.forEach((h, i) => {
    const c = new Color(PALETTE[Math.floor(hash01(h.id) * PALETTE.length) % PALETTE.length]!);
    // Neighbours in the row never share a colour.
    const rowAt = (JELLYBEAN.row as readonly number[]).indexOf(h.id);
    if (rowAt >= 0) c.set(PALETTE[(rowAt * 3) % PALETTE.length]!);
    tints[i]!.set(c.r, c.g, c.b);
  });
  const houseMesh = new Mesh(houseGeo, houseMat);
  houseMesh.frustumCulled = false;
  root.add(houseMesh);

  // ── The offers' arcs: one mesh, screen-space ribbons (as createRibbon), per-arc state in uniforms. ──
  const OFFERS = (JELLYBEAN.offers as readonly number[]).slice(0, phone ? JELLYBEAN.phone : JELLYBEAN.offers.length).map((id) => byId.get(id)!);
  const M = OFFERS.length;
  const arcPts = OFFERS.map((h) => {
    const p0 = h.window.clone();
    const p1 = pinBase.clone();
    const len = p0.distanceTo(p1);
    const mid = p0.clone().lerp(p1, 0.5);
    mid.y = Math.max(p0.y, p1.y) + ARC_LIFT[0] * len + ARC_LIFT[1];
    return Array.from({ length: ARC_N }, (_, k) => {
      const t = k / (ARC_N - 1);
      return new Vector3()
        .addScaledVector(p0, (1 - t) ** 2)
        .addScaledVector(mid, 2 * (1 - t) * t)
        .addScaledVector(p1, t * t);
    });
  });
  const arcGeo = new BufferGeometry();
  {
    const pos: number[] = [];
    const next: number[] = [];
    const aT: number[] = [];
    const side: number[] = [];
    const arc: number[] = [];
    const index: number[] = [];
    arcPts.forEach((pts, a) => {
      const base = pos.length / 3;
      pts.forEach((p, k) => {
        const q = k < pts.length - 1 ? pts[k + 1]! : p.clone().multiplyScalar(2).sub(pts[k - 1]!);
        for (const s of [-1, 1]) {
          pos.push(p.x, p.y, p.z);
          next.push(q.x, q.y, q.z);
          aT.push(k / (pts.length - 1));
          side.push(s);
          arc.push(a);
        }
        if (k < pts.length - 1) {
          const i = base + k * 2;
          index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
        }
      });
    });
    arcGeo.setIndex(index);
    arcGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    arcGeo.setAttribute('aNext', new BufferAttribute(new Float32Array(next), 3));
    arcGeo.setAttribute('aT', new BufferAttribute(new Float32Array(aT), 1));
    arcGeo.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 1));
    arcGeo.setAttribute('aArc', new BufferAttribute(new Float32Array(arc), 1));
  }
  const arcMat = new ShaderMaterial({
    uniforms: {
      uRes: shared.uResolution,
      uAccent: shared.uAccent,
      uWire: shared.uWire,
      uPx: { value: 1 },
      // Per arc: head (0..1 along it), gain, solid (0 an offer's thin trace .. 1 the accepted line), unused.
      uArc: { value: Array.from({ length: M }, () => new Vector4()) },
      // CHAT: up to four messages on the accepted arc (t along it; < 0 none).
      uPulse: { value: new Vector4(-1, -1, -1, -1) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aNext;
      attribute float aT, aSide, aArc;
      uniform vec2 uRes;
      uniform float uPx;
      uniform vec4 uArc[${M}];
      varying float vT, vSide;
      varying vec4 vArc;
      void main() {
        vT = aT;
        vSide = aSide;
        vArc = uArc[int(aArc + 0.5)];
        vec4 c = projectionMatrix * viewMatrix * vec4(position, 1.0);
        vec4 m = projectionMatrix * viewMatrix * vec4(aNext, 1.0);
        if (vArc.y <= 0.001 || c.w <= 0.05 || m.w <= 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec2 cs = c.xy / c.w * uRes * 0.5;
        vec2 ms = m.xy / m.w * uRes * 0.5;
        vec2 d = ms - cs;
        float L = length(d);
        vec2 dir = L > 1e-4 ? d / L : vec2(1.0, 0.0);
        vec2 nrm = vec2(-dir.y, dir.x);
        float w = uPx * mix(2.4, 4.2, vArc.z);
        vec2 p = cs + nrm * aSide * w * 0.5;
        gl_Position = vec4(p / (uRes * 0.5) * c.w, c.z, c.w);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uWire;
      uniform vec4 uPulse;
      varying float vT, vSide;
      varying vec4 vArc;
      void main() {
        float head = vArc.x;
        if (vT > head) discard;
        float across = exp(-vSide * vSide * 2.2) * (1.0 - vSide * vSide * 0.6);
        // The travelling head hot; behind it a steady trace (an offer) or a solid line (the accepted one).
        float hot = exp(-(head - vT) / 0.05) * step(head, 0.999);
        float body = mix(0.38, 0.95, vArc.z);
        float a = (body + 1.6 * hot) * across * vArc.y;
        vec3 col = uAccent * (1.3 + 1.2 * hot);
        // CHAT: messages, whiter, running along the accepted line.
        float m = 0.0;
        for (int i = 0; i < 4; i++) {
          float p = uPulse[i];
          if (p >= 0.0) m += exp(-pow((vT - p) / 0.022, 2.0));
        }
        m *= vArc.z;
        col = mix(col, uWire * 1.6 + uAccent * 0.8, min(1.0, m));
        a += 1.4 * m * across * vArc.y;
        if (a <= 0.003) discard;
        gl_FragColor = vec4(col * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    // The ribbon's screen-space winding flips with the arc's direction on screen.
    side: DoubleSide,
    toneMapped: false,
  });
  const arcs = late(new Mesh(arcGeo, arcMat));
  arcs.frustumCulled = false;
  arcs.renderOrder = 10;
  root.add(arcs);
  const arcState = arcMat.uniforms.uArc!.value as Vector4[];
  const pulse = arcMat.uniforms.uPulse!.value as Vector4;

  // ── The pin: a map marker over the posted house (a billboard, the accent). ──
  const pinGeo = new PlaneGeometry(1, 1);
  const pinMat = new ShaderMaterial({
    uniforms: { uAccent: shared.uAccent, uWire: shared.uWire, uSize: { value: PIN.size }, uGain: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float uSize;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mv.xy += position.xy * vec2(uSize, uSize * 1.4);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uWire;
      uniform float uGain;
      varying vec2 vUv;
      void main() {
        // A map pin: a round head over a point (y up), a hole in the head.
        vec2 p = (vUv - vec2(0.5, 0.62)) * vec2(1.0, 1.4);
        float head = length(p) - 0.34;
        // The point: a triangle from the head's sides down to the tip.
        float k = clamp((0.0 - p.y) / 0.62, 0.0, 1.0);
        float tri = abs(p.x) - 0.3 * (1.0 - k) * step(-0.62, p.y) * step(p.y, 0.0);
        float d = min(head, p.y < 0.0 && p.y > -0.62 ? tri : 1.0);
        float w = fwidth(d) * 1.2;
        float fill = 1.0 - smoothstep(-w, w, d);
        float hole = 1.0 - smoothstep(-w, w, length(p) - 0.13);
        float edge = 1.0 - smoothstep(0.0, w * 2.0, abs(d));
        float a = (fill * (1.0 - hole) * 0.9 + edge * 0.6) * uGain;
        if (a <= 0.003) discard;
        gl_FragColor = vec4(uAccent * 1.5 * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const pin = late(new Mesh(pinGeo, pinMat));
  pin.frustumCulled = false;
  pin.renderOrder = 11;
  root.add(pin);

  // ── Tags: JOB POSTED (the posted house), ACCEPTED (the fixer's), CHAT (the line), OFFER (each arc's house). ──
  const LABELS = ['JOB POSTED', 'ACCEPTED', 'CHAT', 'OFFER'];
  const T = { posted: 0, accepted: 1, chat: 2 } as const;
  const tags = new TagLayer(shared, 3 + M, LABELS);
  for (const m of tags.meshes) root.add(m);

  // ── Picks: the row and the posted house's neighbourhood open the chapter. ──
  const PICK_OFF = 31;
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  const picks = (JELLYBEAN.row as readonly number[]).map((id) => {
    const h = byId.get(id)!;
    const m = new Mesh(pickGeo, pickMat);
    const xs = h.ring.map((p) => p[0]);
    const zs = h.ring.map((p) => p[1]);
    m.position.set((Math.min(...xs) + Math.max(...xs)) / 2, (h.ground + h.roof) / 2, (Math.min(...zs) + Math.max(...zs)) / 2);
    m.scale.set(Math.max(...xs) - Math.min(...xs), h.roof - h.ground + 2, Math.max(...zs) - Math.min(...zs));
    root.add(m);
    return m;
  });

  // ── State. ──
  const beats = createBeats({ name: 'jellybean-row', cues: CUES, minS: MIN_S, rush: 'rise', finale: 0.9 });
  const offerOf = new Map(OFFERS.map((h, i) => [h.id, i]));
  /** When (fraction of the OFFER beat) each offer's window lights and its arc leaves, and how long it travels. */
  const launch = (i: number) => 0.04 + (0.72 * i) / Math.max(1, M - 1);
  const TRAVEL = 0.22;
  const st = { hover: 0, recede: 0, cleared: false };
  const clear = new Set<number>(JELLYBEAN.clear);
  const v = new Vector3();
  const accepted = OFFERS[0]!;
  const fixerWin = [-1, 1].flatMap((dx) => [-1, 1].flatMap((dy) => [-1, 1].map((dz) => accepted.window.clone().add(new Vector3(dx * 2.2, dy * 2, dz * 2.2)))));

  /** Each house's colour, lit windows, brightness and spill at phase p (0..BEATS). */
  const houseAt = (h: House, p: number, reduced: boolean) => {
    const t = (k: number) => MathUtils.clamp(p - k, 0, 1);
    const end = reduced ? 1 : t(3);
    // The base: a few windows dim, a hint of the house's colour (the row reads as the row from the arrival).
    let colour = 0.3;
    let lit = 0.1 + 0.15 * hash01(h.id + 7);
    let gain = 0.35;
    let spill = 0.6;
    if (h === posted) {
      const on = smooth(0.08, 0.3, t(0));
      lit = MathUtils.lerp(lit, 0.75, on);
      gain = MathUtils.lerp(gain, 0.95, on);
      colour = MathUtils.lerp(colour, 0.6, smooth(0.25, 0.9, t(0)));
      spill = MathUtils.lerp(0.6, 2.4, on);
    }
    const oi = offerOf.get(h.id);
    if (oi !== undefined) {
      const at = launch(oi);
      const on = smooth(at - 0.06, at, t(1));
      lit = MathUtils.lerp(lit, 0.6, on);
      gain = MathUtils.lerp(gain, 0.9, on);
      colour = Math.max(colour, MathUtils.lerp(0.3, 0.55, smooth(at, at + TRAVEL, t(1))));
      spill = Math.max(spill, MathUtils.lerp(0.6, 2.2, on));
    }
    if (h === posted || h === accepted) colour = Math.max(colour, MathUtils.lerp(colour, 0.75, smooth(0.15, 0.6, t(2))));
    // CHAT: the colour spreads out from the posted house to every house, windows lighting as it reaches them.
    const wave = smooth(0.05 + 0.7 * h.wave, 0.25 + 0.7 * h.wave, end);
    colour = MathUtils.lerp(colour, 1, wave);
    lit = MathUtils.lerp(lit, Math.max(lit, 0.45 + 0.3 * hash01(h.id + 3)), wave);
    gain = MathUtils.lerp(gain, 0.85, wave);
    spill = MathUtils.lerp(spill, 4, wave);
    return { colour, lit, gain, spill };
  };

  /** Where the beat's action is (world): the posted house; the offers (the pin they land on); the deal's line. */
  const deal = arcPts[0]!;
  // (route.ts JB_ACTION gives the same points, so its fits centre them.)
  const pinAt = () => pinBase.clone().setY(pinBase.y + PIN.size * 0.7 + PIN.rise * 0.4);
  const actionAt = (p: number, out: Vector3) => {
    if (p < 2) return out.copy(pinAt());
    return out.copy(pinAt()).lerp(deal[Math.floor(ARC_N / 2)]!, MathUtils.clamp(p - 2, 0, 1));
  };

  return {
    root,
    picks,
    camera(f, cam) {
      // The camera waits for what shows (beats.ts): a beat still playing behind scroll keeps the route's camera where
      // scroll would show it; the rise to the full-colour view only once CHAT has played.
      const e = f.entry;
      if (f.u < e.dwellStart || f.u > e.end) return;
      const u = beats.cameraU(f);
      if (u < f.u - 1e-3) {
        const held = ctx.shotAt(u, (f.camera as PerspectiveCamera).aspect < 0.9);
        cam.pos.copy(held.pos);
        cam.target.copy(held.target);
        cam.fov = held.fov;
      }
    },
    update(f) {
      const e = f.entry;
      city.frame(f, posted.centre, 3);
      // The houses stand from the port on (the city's boxes for them hidden: asserted every frame, undone once); the rest
      // only around the stop.
      const ownNow = f.u >= ownFrom;
      if (ownNow || own !== ownNow) layer.setFlags((id) => mine.has(id), { hidden: ownNow });
      own = ownNow;
      root.visible = ownNow;
      const near = f.u >= e.start - 1 && f.u < e.end + 60;
      const motion = !f.reduced;
      // The city recedes round the stop: from the approach's second half through the dwell, back on the way out.
      const span = e.dwellStart - e.start;
      st.recede = smooth(e.start + span * 0.35, e.dwellStart - 10, f.u) * (1 - smooth(e.end, e.end + 120, f.u));
      const rc = layer.material.uniforms.uRecede as { value: number };
      rc.value = Math.max(rc.value, 0.72 * st.recede);
      // Nothing between the camera and the row: the city's buildings right by the camera dissolve (as at the harbour).
      if (f.u >= e.start && f.u < e.end) layer.material.uniforms.uNear!.value = 90 * smooth(e.start + span * 0.5, e.dwellStart, f.u);
      else if (f.u >= e.end && f.u < e.end + 2) layer.material.uniforms.uNear!.value = 0;

      st.hover += ((f.hovered ? 1 : 0) - st.hover) * (f.reduced ? 1 : 1 - Math.exp(-f.dt * 8));
      houseWire.value.copy(tokens.wire).lerp(shared.uAccent.value, st.hover * 0.8);

      // The buildings in the way go while the stop is on screen (the city draws them again after): asserted every frame
      // while on, from either direction; undone once.
      const want = f.u >= e.start + span * 0.4 && f.u < e.end + 60;
      if (want || want !== st.cleared) {
        st.cleared = want;
        layer.setFlags((id) => clear.has(id), { hidden: want });
      }

      const bs = beats.update(f);
      const p = f.u < e.dwellStart && !f.reduced ? 0 : bs.p;
      const fade = bs.fade;
      const t = (k: number) => MathUtils.clamp(p - k, 0, 1);
      houses.forEach((h, i) => {
        const s = houseAt(h, p, !motion);
        st4[i]!.x = s.colour;
        st4[i]!.y = s.lit;
        st4[i]!.z = s.gain;
        st4[i]!.w = s.spill;
      });

      // The pin rises over the posted house, and stays.
      const up = motion ? ease(smooth(0.12, 0.6, t(0))) : 1;
      pin.position.copy(pinBase).add(v.set(0, PIN.size * 0.7 + up * PIN.rise - PIN.rise * 0.6, 0));
      pin.position.y += motion ? Math.sin(f.time * 1.6) * 0.25 * up : 0;
      pinMat.uniforms.uGain!.value = (motion ? smooth(0.1, 0.3, t(0)) : 1) * (near ? 1 : 0);
      pin.visible = near && (p > 0 || !motion);

      // Arcs: launched one by one; at ACCEPTED the first turns solid, the rest fade; CHAT runs messages along it.
      const acc = motion ? smooth(0.1, 0.45, t(2)) : 1;
      const gone = motion ? smooth(0.2, 0.6, t(2)) : 1;
      for (let i = 0; i < M; i++) {
        const a = arcState[i]!;
        const at = launch(i);
        a.x = motion ? smooth(at, at + TRAVEL, t(1)) : i === 0 ? 1 : 0;
        a.y = near ? (i === 0 ? 1 : 1 - gone) * (motion ? (t(1) > at ? 1 : 0) : i === 0 ? 1 : 0) * fade : 0;
        a.z = i === 0 ? acc : 0;
      }
      // CHAT: four messages, two each way, spread along the line, looping while the beat plays.
      const chat = motion && p >= 3 && p < BEATS ? t(3) : -1;
      const msg = (k: number) => {
        if (chat < 0) return -1;
        const ph = (chat * 2.2 + k * 0.27) % 1;
        return k % 2 ? 1 - ph : ph;
      };
      pulse.x = msg(0);
      pulse.y = msg(1);
      pulse.z = msg(2);
      pulse.w = msg(3);
      arcMat.uniforms.uPx!.value = f.pixelRatio;
      arcs.visible = near;

      // ── Tags. ──
      const cam = f.camera as PerspectiveCamera;
      cam.updateMatrixWorld();
      const res = shared.uResolution.value;
      const frozen = !motion;
      const show = near && fade > 0.5 && f.u >= e.dwellStart - 5;
      const sc = phone ? 0.8 : 1;
      // The port's rules: the active beat's label full-strength accent (the brightest); a beat done drops to DONE. In
      // the full-colour end (and reduced motion) the outcome, ACCEPTED and CHAT, is accent again at full strength,
      // JOB POSTED at DIAGRAM.
      const end = frozen ? 1 : smooth(BEATS - 0.1, BEATS, p);
      const tagOf = (row: number, box: ReturnType<typeof projectBox>, from: number, to: number, outcome: boolean, extra: Partial<TagState> = {}): TagState | null => {
        if (!show || (!frozen && p < from)) return null;
        const active = !frozen && p < to;
        const age = frozen ? 9 : (p - from) * 2;
        const lit = active || (outcome && end > 0.5);
        const level = active ? 1 - (1 - DONE) * smooth(to - 0.12, to, p) * (outcome ? 1 - end : 1) : outcome ? MathUtils.lerp(DONE, 1, end) : MathUtils.lerp(DONE, DIAGRAM, end);
        return { ...box, age, row, altRow: row, altAge: lit ? (frozen ? 9 : age) : -1, level, priority: lit ? 3 : 2, hidden: box.behind, canFlip: true, scale: sc, ...extra };
      };
      // (The bracket takes in the pin, so its label sits above it.)
      tags.set(T.posted, tagOf(0, projectBox([...posted.corners, pinAt().add(v.set(0, PIN.size * 0.8, 0))], cam, res), 0.3, 1, false));
      // ACCEPTED on the fixer's window the line leaves from (the whole house runs into the frame's foot up close).
      tags.set(T.accepted, tagOf(1, projectBox(fixerWin, cam, res), 2.3, 3, true));
      // CHAT beside the line's lower part, to its left over the dark street (not on a painted wall), clear of JOB POSTED.
      // (Desktops: right of the line where it crosses the street below the row's front; phones, steeper: left of it.)
      const on = projectBox([deal[Math.floor(ARC_N * (phone ? 0.24 : 0.12))]!], cam, res);
      const cs = tags.labelSize(2, f.pixelRatio, sc);
      const gap = 10 * f.pixelRatio;
      const chatBox = { ...on, cx: phone ? on.cx - gap - cs.w : on.cx + gap, cy: on.cy + cs.h / 2, hx: 0, hy: 0 };
      tags.set(T.chat, p >= 3.1 || frozen ? tagOf(2, chatBox, 3.1, 4, true, { bracket: false }) : null);
      OFFERS.forEach((h, i) => {
        const at = 1 + launch(i);
        // Each OFFER (the active beat: accent) on its house while its arc is out; gone at ACCEPTED.
        const on = !frozen && p >= at && p < 2.25;
        const w = projectBox([h.window.clone().setY(h.roof + 1.5)], cam, res);
        const age = (p - at) * 2;
        tags.set(3 + i, on && show ? { ...w, hx: 0, hy: 0, age, row: 3, altRow: 3, altAge: age, bracket: false, level: 1 - smooth(2.05, 2.25, p), priority: 1, hidden: w.behind, scale: sc * 0.85, distance: h.centre.distanceTo(cam.position) } : null);
      });
      tags.end(f.dt, f.pixelRatio, frozen);
      for (const pk of picks) pk.layers.set(f.active && f.dwell > 0 ? 0 : PICK_OFF);

      // ?debug: the phase, the action on screen and fitCheck's centring rule (from JB_CLEAR until `rise`).
      if (journey.traceShot && f.active) {
        const ap = projectBox([actionAt(motion ? p : Math.min(BEATS - 0.01, beats.scrollPhase(f)), v)], cam, res);
        const act = { x: ap.cx / res.x, y: 1 - ap.cy / res.y };
        const inDwell = f.u >= e.dwellStart && f.u <= e.end;
        const required = f.u >= e.dwellStart + JB_CLEAR && f.u < beats.cue(f, 'rise');
        const av = journey.avoid;
        const px = act.x * innerWidth;
        const py = act.y * innerHeight;
        const under = !!av && px > av.x0 && px < av.x1 && py > av.y0 && py < av.y1;
        const centred = Math.abs(act.x - 0.5) <= 0.06 && Math.abs(act.y - 0.5) <= 0.12;
        const inFrame = act.x > 0.05 && act.x < 0.95 && act.y > 0.05 && act.y < 0.95;
        (journey as unknown as { __action: unknown }).__action = () =>
          inDwell ? { x: +act.x.toFixed(3), y: +act.y.toFixed(3), required, ok: required ? centred : inFrame && !under } : null;
        (journey as unknown as { __jb: unknown }).__jb = {
          p,
          scroll: beats.scrollPhase(f),
          loop: bs.loop,
          camU: beats.st.cam,
          tags: tags.boxes,
          edge: tags.edgeHidden.map((i) => LABELS[Math.min(i, 3)]),
          teaser: tags.teaserHidden.map((i) => LABELS[Math.min(i, 3)]),
          lost: tags.overlapHidden,
          recede: st.recede,
        };
      }
    },
    dispose() {
      layer.setFlags((id) => mine.has(id) || clear.has(id), { hidden: false });
      for (const m of [arcs, pin]) unlate(m);
      tags.dispose();
      for (const x of [houseGeo, arcGeo, pinGeo, pickGeo]) x.dispose();
      for (const m of [houseMat, arcMat, pinMat, pickMat]) m.dispose();
    },
  };
}

import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  Color,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Points,
  QuadraticBezierCurve3,
  Vector3,
} from 'three';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { createSmoke, glowMaterial } from '../effects';
import type { Landmark, LandmarkContext } from './types';

/**
 * Stop 1: Queen's Battery, on Signal Hill above the Narrows → Flame Frontier.
 *
 * Positions (OpenStreetMap, queried 2026-12-07):
 *  - the battery platform: way 227052576 (historic=fort);
 *  - six guns: historic=cannon nodes 11117330041–46, modelled where they stand;
 *  - the barracks: building way 1198432758, just inland of the guns.
 * Appearance (Wikimedia Commons photographs, "Queen's Battery" and "Queen's Battery
 * Barracks canons"): cast-iron smoothbore muzzle-loaders with a cascabel, reinforce
 * rings and a swelled muzzle, on grey timber garrison carriages with stepped cheeks,
 * on timber traversing slides, behind a low dressed-stone parapet; the guns are
 * traversed towards the harbour; a small gabled stone barracks.
 * Proportions are read off the photographs and are approximate. Nothing is added
 * that the sources don't show (no flagpole, no doors or windows on the barracks).
 *
 * Arrival: a beam leaves the tower's lit window and comes down the hill; the
 * battery draws itself in as it nears (wire, scan, stone). Once the camera settles,
 * the westernmost gun fires: a muzzle flash in the fire tone, smoke drifting into
 * the fog, and the shot arcing over the Narrows towards the harbour, leaving a
 * dotted trajectory that the camera follows on.
 */
const FORT: [number, number][] = [
  [47.5685494, -52.6862371],
  [47.5686232, -52.6862416],
  [47.5686116, -52.6860253],
  [47.5687549, -52.6856925],
  [47.5686602, -52.6855951],
  [47.5685243, -52.6859491],
];
const CANNONS: [number, number][] = [
  [47.5686437, -52.6857727], // 11117330041
  [47.5686785, -52.6856839], // 11117330042
  [47.5685741, -52.6860937], // 11117330043
  [47.5686089, -52.685873], // 11117330044
  [47.5685645, -52.6859991], // 11117330045
  [47.5685809, -52.6861911], // 11117330046: the one that fires (westernmost, nearest the harbour)
];
const BARRACKS: [number, number][] = [
  [47.5687491, -52.6861825],
  [47.5687915, -52.6860346],
  [47.5687371, -52.6860004],
  [47.5686948, -52.6861483],
];
const FIRING = 5;
/** Where the shot comes down: open water at the inner end of the Narrows, the harbour mouth (local metres; water in the NRCan grid). */
const SPLASH = new Vector3(-600, 0, 440);
const APEX = 45;
const FLIGHT = 2.2; // seconds
/** Tones (× the stone token): monochrome, as the tower. Below 0.62 the shader draws no stone courses. */
const T = { stone: 1, iron: 0.3, bore: 0.08, timber: 0.55, roof: 0.45 } as const;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);

export function createQueensBattery(ctx: LandmarkContext): Landmark {
  const { shared, tokens } = ctx;
  const floor = ctx.groundAt(ctx.anchor.x, ctx.anchor.z);
  const local = (ll: [number, number]) => ctx.toWorld(ll[0], ll[1]);

  const b = new Builder();
  b.ground = floor;
  // The firing gun (slide excluded) is its own mesh, so it can recoil.
  const bf = new Builder();
  bf.ground = floor;

  // ── Parapet: dressed stone along the platform's seaward edges, down into the slope. ──
  const fort = FORT.map(local);
  let area = 0;
  for (let i = 0; i < fort.length; i++) {
    const p = fort[i]!;
    const q = fort[(i + 1) % fort.length]!;
    area += p.x * q.z - q.x * p.z;
  }
  const wallTop = floor + 1.1;
  for (let i = 0; i < fort.length; i++) {
    const p = fort[i]!;
    const q = fort[(i + 1) % fort.length]!;
    const along = q.clone().sub(p).setY(0);
    const len = along.length();
    along.normalize();
    // Outward normal (x east, z south; ring orientation from the signed area: positive is
    // clockwise on a north-up map, and the outside is then on the walker's left).
    const out = new Vector3(along.z, 0, -along.x).multiplyScalar(area > 0 ? 1 : -1);
    if (out.z < -0.35) continue; // the inland (north) side is open
    const yaw = Math.atan2(-along.z, along.x);
    const mid = p.clone().add(q).multiplyScalar(0.5).addScaledVector(out, 0.35);
    const base = Math.min(ctx.groundAt(p.x, p.z), ctx.groundAt(q.x, q.z), floor) - 1.5;
    b.matrix.makeRotationY(yaw).setPosition(mid.x, 0, mid.z);
    b.box(0, 0, base, wallTop, len + 0.8, 0.8, T.stone);
  }

  // ── Barracks: a small gabled stone building on its OSM footprint. ──
  {
    const ring = BARRACKS.map(local);
    const e01 = ring[0]!.distanceTo(ring[1]!);
    const e12 = ring[1]!.distanceTo(ring[2]!);
    // Rotate the ring so the first edge is a long side.
    const r = e01 >= e12 ? ring : [ring[1]!, ring[2]!, ring[3]!, ring[0]!];
    const g0 = Math.min(...r.map((v) => ctx.groundAt(v.x, v.z))) - 0.5;
    const eaves = floor + 3.4;
    const ridge = floor + 5.9;
    b.matrix.identity();
    b.prism(r.map((v) => [v.x, v.z] as [number, number]), g0, eaves, T.stone, false);
    const mid = (a: Vector3, c: Vector3) => a.clone().add(c).multiplyScalar(0.5).setY(ridge);
    const at = (v: Vector3) => v.clone().setY(eaves);
    const [c0, c1, c2, c3] = r.map(at) as [Vector3, Vector3, Vector3, Vector3];
    const r12 = mid(c1, c2);
    const r30 = mid(c3, c0);
    b.quad(c0, c1, r12, r30, T.roof);
    b.quad(c2, c3, r30, r12, T.roof);
    b.tri(c1, c2, r12, T.stone);
    b.tri(c3, c0, r30, T.stone);
  }

  // ── Guns on garrison carriages and traversing slides. ──
  const muzzle = new Vector3();
  const axis = new Vector3();
  const guns: { matrix: Matrix4 }[] = [];
  const CHEEK_Z = 0.36;
  const Y0 = 0.28; // top of the slide
  const TRUNNION = { x: 0.45, y: Y0 + 0.94 };
  const BARREL = 2.75;
  const T_AT = 1.1; // trunnions from the breech face
  const barrelProfile: [number, number][] = [
    [-0.3, 0.01], [-0.3, 0.06], [-0.24, 0.09], [-0.17, 0.08], [-0.13, 0.05], [-0.09, 0.15],
    [0, 0.27], [0, 0.29], [0.07, 0.29], [0.07, 0.27], [0.94, 0.255], [0.94, 0.275], [1.0, 0.275],
    [1.0, 0.24], [1.46, 0.232], [1.46, 0.215], [2.42, 0.168], [2.42, 0.185], [2.48, 0.185],
    [2.48, 0.165], [2.58, 0.17], [2.68, 0.2], [2.75, 0.195], [2.75, 0.078],
  ];
  const boreProfile: [number, number][] = [
    [2.75, 0.078],
    [2.3, 0.078],
    [2.3, 0.001],
  ];
  const cannons = CANNONS.map(local);
  const target = SPLASH.clone();
  cannons.forEach((c, i) => {
    const yaw = Math.atan2(-(target.z - c.z), target.x - c.x) + (i === FIRING ? 0 : ((i * 37) % 9 - 4) * 0.02);
    const elev = MathUtils.degToRad(i === FIRING ? 8.5 : 2);
    const frame = new Matrix4().makeRotationY(yaw).setPosition(c.x, floor, c.z);
    guns.push({ matrix: frame });
    // Slide: two rails and three cross timbers.
    b.matrix.copy(frame);
    b.box(0.2, -0.46, 0, Y0, 3.7, 0.22, T.timber);
    b.box(0.2, 0.46, 0, Y0, 3.7, 0.22, T.timber);
    for (const x of [-1.45, 0.2, 1.85]) b.box(x, 0, 0.02, Y0 - 0.04, 0.24, 1.15, T.timber);
    // Carriage: stepped cheeks (three steps up to the trunnions), axletrees, trucks.
    const g = i === FIRING ? bf : b;
    g.matrix.copy(frame);
    for (const z of [-CHEEK_Z, CHEEK_Z]) {
      g.box(-0.75, z, Y0, Y0 + 0.42, 0.6, 0.12, T.timber);
      g.box(-0.15, z, Y0, Y0 + 0.66, 0.6, 0.12, T.timber);
      g.box(0.45, z, Y0, Y0 + 0.9, 0.6, 0.12, T.timber);
    }
    g.box(-0.85, 0, Y0 + 0.05, Y0 + 0.26, 0.2, 1.0, T.timber);
    g.box(0.55, 0, Y0 + 0.05, Y0 + 0.26, 0.2, 1.0, T.timber);
    for (const x of [-0.85, 0.55])
      for (const z of [-0.5, 0.5]) {
        g.matrix.copy(frame).multiply(new Matrix4().makeTranslation(x, Y0 + 0.16, z)).multiply(new Matrix4().makeRotationY(Math.PI / 2));
        g.lathe([[-0.05, 0.17], [0.05, 0.17]], 8, T.timber);
      }
    // Barrel: elevated about the trunnions.
    const bm = new Matrix4()
      .copy(frame)
      .multiply(new Matrix4().makeTranslation(TRUNNION.x, TRUNNION.y, 0))
      .multiply(new Matrix4().makeRotationZ(elev))
      .multiply(new Matrix4().makeTranslation(-T_AT, 0, 0));
    g.matrix.copy(bm);
    g.lathe(barrelProfile, 12, T.iron);
    g.lathe(boreProfile, 12, T.bore);
    g.box(T_AT, -0.32, -0.075, 0.075, 0.15, 0.1, T.iron);
    g.box(T_AT, 0.32, -0.075, 0.075, 0.15, 0.1, T.iron);
    if (i === FIRING) {
      muzzle.set(BARREL + 0.05, 0, 0).applyMatrix4(bm);
      axis.set(1, 0, 0).transformDirection(bm);
    }
  });
  b.matrix.identity();

  const geo = b.geometry();
  const fireGeo = bf.geometry();
  const mat = structureMaterial(shared, tokens.stone, { vertical: true, shade: true });
  mat.uniforms.uOrigin!.value.set(ctx.anchor.x, floor - 0.6, ctx.anchor.z);
  // Its own wire colour, so hover can tint the battery in the accent.
  const wire = { value: tokens.wire.clone() };
  mat.uniforms.uWire = wire;
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;

  const gun = new Mesh(fireGeo, mat);
  gun.frustumCulled = false;
  const recoilDir = axis.clone().setY(0).normalize().negate();

  const root = new Group();
  root.add(mesh, gun);

  // ── Pick target: an invisible box around the platform and guns. ──
  const pick = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ visible: false }));
  {
    const xs = [...fort, ...cannons].map((v) => v.x);
    const zs = [...fort, ...cannons].map((v) => v.z);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    pick.position.set(cx, floor + 1.5, cz);
    pick.scale.set(Math.max(...xs) - Math.min(...xs) + 4, 4, Math.max(...zs) - Math.min(...zs) + 4);
  }
  root.add(pick);

  // ── The beam from the tower's window. ──
  const from = ctx.previousExit ?? new Vector3(0, floor + 40, 0);
  const land = cannons[FIRING]!.clone().setY(floor + 1.6);
  const beamCurve = new QuadraticBezierCurve3(
    from,
    from.clone().lerp(land, 0.5).add(new Vector3(0, 46, 0)),
    land,
  );
  const BEAM_N = 72;
  const beamGeo = new BufferGeometry();
  beamGeo.setAttribute('position', new BufferAttribute(new Float32Array((BEAM_N + 1) * 3), 3));
  beamGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(BEAM_N + 1), 1));
  beamGeo.setAttribute('aSize', new BufferAttribute(new Float32Array(BEAM_N + 1), 1));
  const beamMat = glowMaterial(shared.uAccent);
  const beam = new Points(beamGeo, beamMat);
  beam.frustumCulled = false;
  beam.renderOrder = 4;
  root.add(beam);

  // ── The shot: flash, ball, trajectory, smoke. ──
  const fire = { value: new Color() };
  const readFire = () => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--signal-fire').trim() || '#ff7a3d';
    fire.value.setStyle(v);
  };
  readFire();
  const traj = (s: number, out = new Vector3()) =>
    out.copy(muzzle).lerp(SPLASH, s).add(new Vector3(0, 4 * APEX * s * (1 - s), 0));
  const TRAIL_N = 220;
  const trailGeo = new BufferGeometry();
  {
    const p = new Float32Array(TRAIL_N * 3);
    const v = new Vector3();
    for (let i = 0; i < TRAIL_N; i++) traj((i + 1) / TRAIL_N, v).toArray(p, i * 3);
    trailGeo.setAttribute('position', new BufferAttribute(p, 3));
    trailGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(TRAIL_N), 1));
    trailGeo.setAttribute('aSize', new BufferAttribute(new Float32Array(TRAIL_N).fill(2.6), 1));
  }
  const trailMat = glowMaterial(shared.uAccent);
  const trail = new Points(trailGeo, trailMat);
  trail.frustumCulled = false;
  root.add(trail);

  // Flash (two lobes along the barrel) and the ball, in the fire tone.
  const flashGeo = new BufferGeometry();
  flashGeo.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
  flashGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(3), 1));
  flashGeo.setAttribute('aSize', new BufferAttribute(new Float32Array([-3.2, -2.0, 7]), 1));
  const flashMat = glowMaterial(fire);
  const flash = new Points(flashGeo, flashMat);
  flash.frustumCulled = false;
  flash.renderOrder = 5;
  root.add(flash);

  const smoke = createSmoke(shared, 42);
  smoke.material.uniforms.uMuzzle!.value.copy(muzzle);
  smoke.material.uniforms.uAxis!.value.copy(axis);
  smoke.material.uniforms.uFire = fire;
  const smokeMesh = new Mesh(smoke.geometry, smoke.material);
  smokeMesh.frustumCulled = false;
  smokeMesh.renderOrder = 6;
  root.add(smokeMesh);

  const st = { fired: -1, armed: true, hover: 0 };
  const accent = new Color();
  const v = new Vector3();

  return {
    root,
    picks: [pick],
    exit: SPLASH.clone(),
    update(f) {
      const a = f.approach;
      // Re-arm whenever the visitor is outside the dwell (before or after it), so it fires on every arrival.
      if (f.dwell <= 0 || f.dwell >= 1) st.armed = true;
      if (f.dwell <= 0) st.fired = -1;
      // Hidden until the beam is on its way (unbuilt faces take the sky's colour).
      root.visible = a > 0.02 || f.dwell > 0;
      if (!root.visible) return;

      // Build: wire, scan, stone, as the beam comes down.
      const edge = smooth(0.32, 0.72, a);
      const scan = smooth(0.5, 0.88, a);
      const fill = smooth(0.68, 1.0, a);
      const u = mat.uniforms;
      u.uDraw!.value = -1 + 10 * edge;
      u.uScan!.value = -1.5 + 10 * scan;
      u.uBuild!.value = -1.5 + 10 * fill;

      // Hover: the battery's wire takes the accent.
      st.hover += ((f.hovered ? 1 : 0) - st.hover) * (f.reduced ? 1 : 1 - Math.exp(-f.dt * 8));
      accent.copy(shared.uAccent.value);
      wire.value.copy(tokens.wire).lerp(accent, st.hover * 0.85);

      // Beam head travels the curve; a fading trail behind it.
      const head = smooth(0.06, 0.8, a);
      const pos = beamGeo.getAttribute('position') as BufferAttribute;
      const glow = beamGeo.getAttribute('aGlow') as BufferAttribute;
      const size = beamGeo.getAttribute('aSize') as BufferAttribute;
      const live = head > 0 && head < 1;
      beam.visible = live;
      if (live) {
        for (let i = 0; i <= BEAM_N; i++) {
          const k = i / BEAM_N; // 0 = tail, 1 = head
          const s = Math.max(0, head - 0.2 * (1 - k));
          beamCurve.getPoint(s, v).toArray(pos.array, i * 3);
          const isHead = i === BEAM_N;
          glow.setX(i, isHead ? 7 : 0.9 * k * k);
          size.setX(i, isHead ? -1.6 : 1.5 + 2.5 * k);
        }
        pos.needsUpdate = glow.needsUpdate = size.needsUpdate = true;
      }

      // Fire once per arrival, when the camera has settled.
      if (f.settled && st.armed) {
        st.armed = false;
        st.fired = f.time;
        readFire();
        ctx.emit('fired');
      }
      const pastDwell = f.dwell >= 1;
      // Seconds since firing; a held moment under reduced motion.
      let tau = st.fired < 0 ? (pastDwell ? 99 : -1) : f.time - st.fired;
      if (f.reduced && st.fired >= 0) tau = 1.4;
      const flashI = tau >= 0 && !f.reduced ? Math.exp(-tau * 13) : 0;
      const fp = flashGeo.getAttribute('position') as BufferAttribute;
      const fg = flashGeo.getAttribute('aGlow') as BufferAttribute;
      v.copy(muzzle).addScaledVector(axis, 0.7).toArray(fp.array, 0);
      v.copy(muzzle).addScaledVector(axis, 2.1).toArray(fp.array, 3);
      const sBall = tau < 0 ? 0 : MathUtils.clamp((tau - 0.03) / FLIGHT, 0, 1);
      traj(sBall, v).toArray(fp.array, 6);
      fg.setX(0, 14 * flashI);
      fg.setX(1, 8 * flashI * flashI);
      fg.setX(2, tau > 0 && sBall < 1 && !f.reduced ? 3.2 : 0);
      fp.needsUpdate = fg.needsUpdate = true;
      flash.visible = tau >= 0;
      // Recoil: back along the slide, then run out.
      const recoil = tau >= 0 && tau < 9 && !f.reduced ? 0.25 * (tau < 0.07 ? tau / 0.07 : Math.exp(-(tau - 0.07) * 2.2)) : 0;
      gun.position.copy(recoilDir).multiplyScalar(recoil);
      // Trajectory: dots appear behind the ball and stay.
      const tg = trailGeo.getAttribute('aGlow') as BufferAttribute;
      const drawn = tau < 0 ? 0 : f.reduced || pastDwell ? 1 : sBall;
      for (let i = 0; i < TRAIL_N; i++) {
        const s = (i + 1) / TRAIL_N;
        const on = s <= drawn ? 1 : 0;
        tg.setX(i, on * (0.55 + 0.25 * (i % 3 === 0 ? 1 : 0)) * (i % 2 === 0 ? 1 : 0.35));
      }
      tg.needsUpdate = true;
      trail.visible = drawn > 0;
      // Smoke.
      smoke.material.uniforms.uT!.value = tau < 0 || pastDwell ? -1 : tau;
      smokeMesh.visible = tau >= 0 && !pastDwell && tau < 9;

      for (const m of [beamMat, trailMat, flashMat]) {
        m.uniforms.uPixelRatio!.value = f.pixelRatio;
        m.uniforms.uHeight!.value = (f.camera as { userData: { height?: number } }).userData.height ?? 900;
      }
    },
    dispose() {
      geo.dispose();
      fireGeo.dispose();
      mat.dispose();
      pick.geometry.dispose();
      beamGeo.dispose();
      beamMat.dispose();
      trailGeo.dispose();
      trailMat.dispose();
      flashGeo.dispose();
      flashMat.dispose();
      smoke.geometry.dispose();
      smoke.quad.dispose();
      smoke.material.dispose();
    },
  };
}

import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  Color,
  CubicBezierCurve3,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Points,
  Vector3,
} from 'three';
import { fireFromUrl } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { createDust, createRibbon, createShockwave, createSmoke, glowMaterial, nanSafe, withEdges, withLights } from '../effects';
import { late, unlate } from '../late-pass';
import { ballPx, flight, flightCamera, flightSpan, progress, setMuzzle, SPLASH, trajectory } from './shot';
import type { CameraShot, Landmark, LandmarkContext, LandmarkFrame } from './types';

/**
 * Stop 1: Queen's Battery, on Signal Hill above the Narrows → Flame Frontier.
 *
 * Positions (OpenStreetMap, queried 2026-12-07):
 *  - the battery platform: way 227052576 (historic=fort);
 *  - six guns: historic=cannon nodes 11117330041–46, modelled where they stand.
 * The barracks (building way 1198432758, just inland) is left out: at eye level
 * it is behind the camera, and from the beam it only competed with the guns.
 * Appearance (Wikimedia Commons photographs, "Queen's Battery" and "Queen's Battery
 * Barracks canons"): cast-iron smoothbore muzzle-loaders with a cascabel, reinforce
 * rings and a swelled muzzle, on grey timber garrison carriages with stepped cheeks,
 * on timber traversing slides, behind a low dressed-stone parapet; the guns are
 * traversed towards the harbour.
 * Proportions are read off the photographs and are approximate. Nothing is added
 * that the sources don't show.
 *
 * Arrival (scroll-driven, cues in route.ts): a beam leaves the tower's lit window
 * and the camera rides a few metres behind its head, down the hill, until it dives
 * onto the vent of the hero gun (node 11117330046, the westernmost, nearest the
 * harbour) and the camera settles at eye level behind it. The battery draws itself
 * in as the beam nears (wire, scan, stone).
 *
 * Firing (once per arrival: when scroll passes the dwell's `fire` cue, after the
 * teaser, or sooner on a click of the gun; the blast itself is time-driven, about
 * 3 s): the ember at the vent flares, then the muzzle flash lights the parapet, the
 * gun and the ground, a shockwave ring pushes through the fog, the smoke burst rolls
 * out and drifts inland, embers fall, the gun recoils along its slide, the camera
 * shakes and turns onto the ball, and dust kicks off the platform. The ball is the
 * journey's one shot (shot.ts): it clears the muzzle and waits there for scroll, which
 * carries it, and the camera behind it, down to the harbour, a glowing ribbon tapering
 * behind it. Under reduced motion: one still frame of the smoke.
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
  [47.5685809, -52.6861911], // 11117330046: the hero gun (westernmost, nearest the harbour)
];
const HERO = 5;
/** Seconds: the vent burns this long before the gun goes off (the flight, landing point and arc are in shot.ts). */
const LEAD = 0.25;
/** Seconds of real time after the splash over which the ribbon fades out (it also sinks by the `splashEnd` cue). */
const RIBBON_FADE = 1;
/** Seconds after the shot for the ball's own lead (out of the bore, shot.ts LEAD_M) to run out. */
const LEAD_T = 0.45;
/** The ribbon behind the ball (metres of arc). */
const RIBBON_M = 260;
/** Under reduced motion: the one moment shown (seconds after the shot). */
const STILL = 0.7;
/** Tones (× the stone token): monochrome, as the tower. Below 0.62 the shader draws no stone courses. */
const T = { stone: 1, coping: 0.9, iron: 0.42, bore: 0.08, timber: 0.6 } as const;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);

/**
 * The barrel's lathe profile [x from the breech face, radius] in metres, after the
 * photographs: cascabel button on its neck, a domed breech, base ring, first
 * reinforce, reinforce ring, second reinforce, the chase with its astragal and
 * fillets, then the swelled (tulip) muzzle and its lip. `feature` marks the rings
 * that draw as wire edges.
 */
function barrelProfile() {
  const pts: [number, number][] = [];
  const feature: boolean[] = [];
  const add = (x: number, r: number, f = false) => {
    pts.push([x, r]);
    feature.push(f);
  };
  // Cascabel button: a ball (centre -0.255, radius 0.085) running into its neck.
  add(-0.34, 0.001, true);
  for (let i = 1; i <= 7; i++) {
    const a = (i / 7) * 2.51;
    add(-0.255 - 0.085 * Math.cos(a), 0.085 * Math.sin(a), i === 7);
  }
  add(-0.15, 0.05, true);
  // Breech: a dome from the neck out to the base ring.
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * (Math.PI / 2);
    add(-0.15 * Math.cos(t), 0.058 + 0.222 * Math.sin(t), i === 0);
  }
  // Base ring.
  add(0, 0.296, true);
  add(0.07, 0.296, true);
  add(0.07, 0.276, true);
  // First reinforce, then the reinforce ring.
  add(0.94, 0.263, true);
  add(0.94, 0.279, true);
  add(1.0, 0.279, true);
  add(1.0, 0.25, true);
  // Second reinforce, then an ogee down to the chase.
  add(1.46, 0.239, true);
  for (let i = 1; i <= 4; i++) {
    const s = i / 4;
    add(1.46 + 0.07 * s, 0.239 - 0.023 * (s * s * (3 - 2 * s)), i === 4);
  }
  // Chase, astragal (a half-round) and fillets.
  add(2.37, 0.172, true);
  for (let i = 1; i <= 5; i++) {
    const a = (i / 6) * Math.PI;
    add(2.37 + 0.04 * (1 - Math.cos(a)), 0.172 + 0.016 * Math.sin(a));
  }
  add(2.45, 0.172, true);
  add(2.49, 0.166, true);
  // The swell of the muzzle (tulip) and its lip.
  for (let i = 1; i <= 6; i++) {
    const s = i / 6;
    add(2.49 + 0.21 * s, 0.166 + 0.04 * s ** 1.8, i === 6);
  }
  add(2.72, 0.213, true);
  add(2.75, 0.213, true);
  add(2.75, 0.078, true);
  return { pts, feature };
}

export function createQueensBattery(ctx: LandmarkContext): Landmark {
  const { shared, tokens, lights } = ctx;
  const floor = ctx.groundAt(ctx.anchor.x, ctx.anchor.z);
  const local = (ll: [number, number]) => ctx.toWorld(ll[0], ll[1]);

  const b = new Builder();
  b.ground = floor;
  // The guns (and slides) have their own material, lifted so they read against the light;
  // the hero gun and its carriage (slide excluded) are their own mesh, so they can recoil.
  const bg = new Builder();
  bg.ground = floor;
  const bf = new Builder();
  bf.ground = floor;

  // ── Parapet: dressed stone along the platform's seaward edges, down into the slope, with a coping course. ──
  const fort = FORT.map(local);
  let area = 0;
  for (let i = 0; i < fort.length; i++) {
    const p = fort[i]!;
    const q = fort[(i + 1) % fort.length]!;
    area += p.x * q.z - q.x * p.z;
  }
  const wallTop = floor + 1.0;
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
    b.box(0, 0, wallTop, wallTop + 0.16, len + 0.9, 0.92, T.coping);
  }

  // ── Guns on garrison carriages and traversing slides. ──
  const muzzle = new Vector3();
  const axis = new Vector3();
  const vent = new Vector3();
  let heroYaw = 0;
  const CHEEK_Z = 0.36;
  const Y0 = 0.28; // top of the slide
  const TRUNNION = { x: 0.45, y: Y0 + 0.94 };
  const BARREL = 2.75;
  const T_AT = 1.1; // trunnions from the breech face
  const profile = barrelProfile();
  const boreProfile: [number, number][] = [
    [2.75, 0.078],
    [2.3, 0.078],
    [2.3, 0.001],
  ];
  // Stepped cheek, side view (x along the gun, y up from the slide): three steps up to the trunnions.
  const cheek: [number, number][] = [
    [-1.05, Y0],
    [0.8, Y0],
    [0.8, Y0 + 0.8],
    [0.64, Y0 + 0.9],
    [0.28, Y0 + 0.9],
    [0.28, Y0 + 0.66],
    [-0.36, Y0 + 0.66],
    [-0.36, Y0 + 0.42],
    [-1.05, Y0 + 0.42],
  ];
  const cannons = CANNONS.map(local);
  const target = SPLASH.clone();
  const m4 = new Matrix4();
  cannons.forEach((c, i) => {
    const hero = i === HERO;
    const yaw = Math.atan2(-(target.z - c.z), target.x - c.x) + (hero ? 0 : (((i * 37) % 9) - 4) * 0.02);
    const elev = MathUtils.degToRad(hero ? 8.5 : 2);
    const frame = new Matrix4().makeRotationY(yaw).setPosition(c.x, floor, c.z);
    if (hero) heroYaw = yaw;
    // Slide: two rails and three cross timbers (stays put when the gun recoils).
    bg.matrix.copy(frame);
    bg.box(0.2, -0.46, 0, Y0, 3.7, 0.22, T.timber);
    bg.box(0.2, 0.46, 0, Y0, 3.7, 0.22, T.timber);
    for (const x of [-1.45, 0.2, 1.85]) bg.box(x, 0, 0.02, Y0 - 0.04, 0.24, 1.15, T.timber);
    // Carriage: stepped cheeks, axletrees, trucks.
    const g = hero ? bf : bg;
    for (const z of [-CHEEK_Z, CHEEK_Z]) {
      g.matrix.copy(frame);
      g.extrude(cheek, z - 0.06, z + 0.06, T.timber);
    }
    g.matrix.copy(frame);
    g.box(-0.85, 0, Y0 + 0.05, Y0 + 0.26, 0.2, 1.0, T.timber);
    g.box(0.55, 0, Y0 + 0.05, Y0 + 0.26, 0.2, 1.0, T.timber);
    const wheelSeg = hero ? 20 : 10;
    for (const x of [-0.85, 0.55])
      for (const z of [-0.5, 0.5]) {
        g.matrix.copy(frame).multiply(m4.makeTranslation(x, Y0 + 0.16, z)).multiply(new Matrix4().makeRotationY(Math.PI / 2));
        g.lathe([[-0.05, 0.17], [0.05, 0.17]], wheelSeg, T.timber, { ring: () => true, gen: 0 });
      }
    // Barrel: elevated about the trunnions.
    const bm = new Matrix4()
      .copy(frame)
      .multiply(new Matrix4().makeTranslation(TRUNNION.x, TRUNNION.y, 0))
      .multiply(new Matrix4().makeRotationZ(elev))
      .multiply(new Matrix4().makeTranslation(-T_AT, 0, 0));
    g.matrix.copy(bm);
    const seg = hero ? 40 : 16;
    g.lathe(profile.pts, seg, T.iron, { ring: (k) => profile.feature[k]!, gen: hero ? 5 : 4 });
    g.lathe(boreProfile, seg, T.bore, { ring: () => true, gen: 0 });
    // Trunnions: short cylinders across the gun, resting on the front step.
    for (const s of [-1, 1]) {
      g.matrix.copy(bm).multiply(m4.makeTranslation(T_AT, 0, 0)).multiply(new Matrix4().makeRotationY((-s * Math.PI) / 2));
      g.lathe([[0.2, 0.072], [0.4, 0.072]], hero ? 16 : 8, T.iron, { ring: () => true, gen: 0 });
    }
    if (hero) {
      muzzle.set(BARREL + 0.05, 0, 0).applyMatrix4(bm);
      axis.set(1, 0, 0).transformDirection(bm);
      vent.set(0.13, 0.282, 0).applyMatrix4(bm);
    }
  });
  b.matrix.identity();
  // The shot leaves this muzzle (the harbour reads it for its camera and splash).
  setMuzzle(muzzle);

  const geo = b.geometry();
  const gunsGeo = bg.geometry();
  const fireGeo = bf.geometry();
  const mat = withLights(nanSafe(structureMaterial(shared, tokens.stone, { vertical: true, shade: true })), lights);
  mat.uniforms.uOrigin!.value.set(ctx.anchor.x, floor - 0.6, ctx.anchor.z);
  // Its own wire colour, so hover can tint the battery in the accent.
  const wire = { value: tokens.wire.clone() };
  mat.uniforms.uWire = wire;
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  // Guns: same stone token and the same build/hover uniforms, plus fill, rim and edge wire.
  const gunMat = withEdges(withLights(nanSafe(structureMaterial(shared, tokens.stone, { vertical: true, shade: true })), lights), {
    fill: 0.32,
    rim: 0.34,
    wire: 0.42,
  });
  for (const k of ['uOrigin', 'uDraw', 'uScan', 'uBuild'] as const) gunMat.uniforms[k] = mat.uniforms[k]!;
  gunMat.uniforms.uWire = wire;
  const guns = new Mesh(gunsGeo, gunMat);
  guns.frustumCulled = false;
  const gun = new Mesh(fireGeo, gunMat);
  gun.frustumCulled = false;
  const recoilDir = axis.clone().setY(0).normalize().negate();

  const root = new Group();
  root.add(mesh, guns, gun);

  // ── Pick targets: the hero gun (fires it), and the platform. ──
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  const pickGun = new Mesh(pickGeo, pickMat);
  {
    const c = cannons[HERO]!;
    pickGun.position.set(c.x, floor + 1.1, c.z);
    pickGun.rotation.y = heroYaw;
    pickGun.scale.set(4.2, 2.4, 2.0);
  }
  const pick = new Mesh(pickGeo, pickMat);
  {
    const xs = [...fort, ...cannons].map((v) => v.x);
    const zs = [...fort, ...cannons].map((v) => v.z);
    pick.position.set((Math.min(...xs) + Math.max(...xs)) / 2, floor + 1.5, (Math.min(...zs) + Math.max(...zs)) / 2);
    pick.scale.set(Math.max(...xs) - Math.min(...xs) + 4, 4, Math.max(...zs) - Math.min(...zs) + 4);
  }
  root.add(pickGun, pick);
  root.updateMatrixWorld(true);

  // ── The beam: from the tower's lit window, over the hill, diving onto the hero gun's vent. ──
  const from = ctx.previousExit ?? new Vector3(0, floor + 40, 0);
  const inbound = from.clone().sub(vent).setY(0).normalize();
  const beamCurve = new CubicBezierCurve3(
    from,
    from.clone().lerp(vent, 0.33).add(new Vector3(0, 26, 0)),
    vent.clone().addScaledVector(inbound, 30).add(new Vector3(0, 20, 0)),
    vent,
  );
  beamCurve.arcLengthDivisions = 400;
  const L = beamCurve.getLength();
  const TRAIL_M = 70;
  const TRAIL_N = 220;
  const beamGeo = new BufferGeometry();
  beamGeo.setAttribute('position', new BufferAttribute(new Float32Array((TRAIL_N + 2) * 3), 3));
  beamGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(TRAIL_N + 2), 1));
  beamGeo.setAttribute('aSize', new BufferAttribute(new Float32Array(TRAIL_N + 2), 1));
  const beamMat = glowMaterial(shared.uAccent);
  const beam = new Points(beamGeo, beamMat);
  beam.frustumCulled = false;
  beam.renderOrder = 4;
  root.add(beam);

  // ── Sparks: shed by the beam (accent), embers from the muzzle and the vent's fizz (fire). ──
  const fire = { value: new Color() };
  const readFire = () => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--signal-fire').trim() || '#ff7a3d';
    fire.value.setStyle(v);
  };
  readFire();
  const SPARK_N = 140;
  const EMBER_N = 48;
  const FIZZ_N = 14;
  const FX_N = SPARK_N + EMBER_N + FIZZ_N;
  let seed = 11;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const fxDir = Array.from({ length: FX_N }, () => {
    const v = new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
    return { v, r: rand(), s: rand() };
  });
  const fxGeo = new BufferGeometry();
  fxGeo.setAttribute('position', new BufferAttribute(new Float32Array(FX_N * 3), 3));
  fxGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(FX_N), 1));
  fxGeo.setAttribute('aSize', new BufferAttribute(new Float32Array(FX_N), 1));
  {
    const tint = new Float32Array(FX_N);
    tint.fill(1, SPARK_N);
    fxGeo.setAttribute('aTint', new BufferAttribute(tint, 1));
  }
  const fxMat = glowMaterial(shared.uAccent, fire);
  const fx = new Points(fxGeo, fxMat);
  fx.frustumCulled = false;
  fx.renderOrder = 5;
  root.add(fx);

  // ── The shot: flash, ball, ribbon, shockwave, smoke, dust. ──
  const traj = (s: number, out = new Vector3()) => trajectory(muzzle, s, out);
  // The ribbon: a continuous glowing trail behind the ball (late layer: unfogged, over the smoke).
  const ribbon = createRibbon(shared, 72, fire, shared.uAccent);
  ribbon.mesh.renderOrder = 8;
  root.add(late(ribbon.mesh));

  // Flash: a hot core at the muzzle and two lobes along the bore.
  const flashGeo = new BufferGeometry();
  flashGeo.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
  flashGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(3), 1));
  flashGeo.setAttribute('aSize', new BufferAttribute(new Float32Array([-2.2, -4.4, -6.0]), 1));
  /** Phones (the close portrait framing): a smaller, dimmer flash and a tighter shockwave. */
  const small = Math.min(innerWidth, innerHeight) < 700;
  const flashMat = glowMaterial(fire);
  if (small) flashMat.uniforms.uMax!.value = 0.3;
  const flash = new Points(flashGeo, flashMat);
  flash.frustumCulled = false;
  // Late, over the smoke it lights (drawn first, it would vanish behind the burst).
  flash.renderOrder = 9;
  root.add(late(flash));

  // The ball: a white-hot ember core and an amber halo, held to a readable size on screen (late layer).
  const ballGeo = new BufferGeometry();
  ballGeo.setAttribute('position', new BufferAttribute(new Float32Array(6), 3));
  ballGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array([18, 1.4]), 1));
  ballGeo.setAttribute('aSize', new BufferAttribute(new Float32Array([16, 40]), 1));
  const ballMat = glowMaterial(fire);
  const ball = new Points(ballGeo, ballMat);
  ball.frustumCulled = false;
  ball.renderOrder = 9;
  root.add(late(ball));

  // Dust off the platform, in front of the carriage.
  const dust = createDust(shared, 14);
  const dustAt = new Vector3(muzzle.x, floor + 0.1, muzzle.z).addScaledVector(axis.clone().setY(0).normalize(), -1.4);
  root.add(late(dust.mesh));

  const shock = createShockwave(shared);
  shock.material.uniforms.uFire = fire;
  if (small) shock.material.uniforms.uMaxFrac!.value = 0.24;
  shock.material.uniforms.uCentre!.value.copy(muzzle).addScaledVector(axis, 1.2);
  const shockMesh = new Mesh(shock.geometry, shock.material);
  shockMesh.frustumCulled = false;
  shockMesh.renderOrder = 7;
  root.add(shockMesh);

  const smoke = createSmoke(shared, 96);
  const su = smoke.material.uniforms;
  su.uMuzzle!.value.copy(muzzle);
  su.uVent!.value.copy(vent);
  su.uAxis!.value.copy(axis);
  su.uLead!.value = LEAD;
  su.uFire = fire;
  const smokeMesh = new Mesh(smoke.geometry, smoke.material);
  smokeMesh.frustumCulled = false;
  smokeMesh.renderOrder = 6;
  root.add(late(smokeMesh));

  const freeze = fireFromUrl();
  const st = { fired: -1, armed: true, hover: 0, emitted: false };
  const accent = new Color();
  const v = new Vector3();
  const w = new Vector3();
  const tan = new Vector3();
  const side = new Vector3();
  const up = new Vector3(0, 1, 0);
  const chase = { pos: new Vector3(), target: new Vector3() };
  const fwd = new Vector3();
  const span = flightSpan(ctx.timeline);
  /** The route's camera at the `fire` cue, per framing: where the shot's rig starts. */
  const starts = new Map<boolean, CameraShot>();
  const startOf = (portrait: boolean) => {
    let s = starts.get(portrait);
    if (!s) starts.set(portrait, (s = ctx.shotAt(span.fire, portrait)));
    return s;
  };
  /** The harbour's arrival (where the flight's impact pose lines up behind it): stop 2's dwell start. */
  const arrive = ctx.timeline.entries.find((e) => e.entry.id === 'harbour')?.dwellStart ?? span.splash;

  /** Scroll cues (absolute vh), from route.ts. */
  const cue = (f: LandmarkFrame, k: string) => {
    const v = f.entry.cues[k];
    if (v === undefined) throw new Error(`queens-battery: route.ts has no cue '${k}'`);
    return v;
  };
  /** The beam head, 0..1 by arc length along the curve, from scroll. */
  const headAt = (f: LandmarkFrame) => {
    const a = cue(f, 'beamLeaves');
    const b = cue(f, 'vent');
    const k = MathUtils.clamp((f.u - a) / (b - a), 0, 1);
    return MathUtils.lerp(k, k * k * (3 - 2 * k), 0.5);
  };
  /** A point on the beam by arc length; before the window it continues straight back. */
  const beamPoint = (s: number, out: Vector3) => {
    if (s >= 0) return beamCurve.getPointAt(Math.min(s, 1), out);
    beamCurve.getTangentAt(0, tan);
    return out.copy(from).addScaledVector(tan, s * L);
  };
  /** Seconds since the trigger (the gun goes off at LEAD); -1 before; frozen under ?fire= and reduced motion. */
  const tauOf = (f: LandmarkFrame) => {
    if (st.fired < 0) return f.dwell >= 1 ? 99 : -1;
    if (f.reduced) return LEAD + STILL;
    if (freeze !== undefined) return freeze < 0 ? -1 : freeze;
    return f.time - st.fired;
  };
  const fireNow = (time: number) => {
    st.fired = time;
    st.armed = false;
    st.emitted = false;
    readFire();
  };
  /** The ball's own lead (0..sLead): out of the bore after the shot, then it waits for scroll; none under reduced motion. */
  const leadOf = (f: LandmarkFrame, g: number, fired: boolean) => {
    if (!fired || g < 0 || f.reduced) return 0;
    const k = MathUtils.clamp(g / LEAD_T, 0, 1);
    // Fast out of the muzzle, slowing to a stop.
    return flight.sLead * (1 - (1 - k) ** 3);
  };
  /** The harbour's `splashEnd` cue: the ribbon sinks with the spray. */
  const splashEnd = ctx.timeline.entries.find((e) => e.entry.id === 'harbour')?.cues.splashEnd ?? span.splash + 28;

  return {
    root,
    picks: [pickGun, pick],
    exit: SPLASH.clone(),
    camera(f, cam: CameraShot) {
      const portrait = (f.camera as PerspectiveCamera).aspect < 0.9;
      // Ride the beam: a few metres behind its head and a little above, looking along its path.
      const wIn = smooth(cue(f, 'beamLeaves'), cue(f, 'chaseIn'), f.u);
      const wOut = 1 - smooth(cue(f, 'dive'), cue(f, 'chaseOut'), f.u);
      const wc = wIn * wOut;
      if (wc > 0) {
        const h = headAt(f);
        const back = portrait ? 9 : 6;
        beamPoint(h - back / L, chase.pos);
        beamCurve.getTangentAt(MathUtils.clamp(h - back / L, 0, 1), tan);
        side.crossVectors(tan, up).normalize();
        chase.pos.addScaledVector(up, portrait ? 2.6 : 2.0).addScaledVector(side, 2.2);
        beamPoint(Math.min(1, h + 14 / L), chase.target).addScaledVector(up, 0.2);
        cam.pos.lerp(chase.pos, wc);
        cam.target.lerp(chase.target, wc);
        cam.fov = MathUtils.lerp(cam.fov, portrait ? 54 : 50, wc);
      }
      if (!f.active) return;
      // The shot: from the `fire` cue the shot's rig has the camera (it only ever closes on the
      // splash); fired sooner by a click, the camera turns onto the ball where it stands.
      const sBall = progress(span, f.u);
      if (f.u >= span.fire || sBall > 0) flightCamera(muzzle, sBall, startOf(portrait), ctx.shotAt(arrive, portrait), (f.camera as PerspectiveCamera).aspect, cam);
      const tau = tauOf(f);
      const g = tau - LEAD;
      if (f.reduced || g < 0 || tau >= 99) return;
      // A small shake as the gun goes off (the aim only: the camera itself never moves back).
      if (g < 0.7) {
        const amp = Math.exp(-g / 0.13);
        const dist = cam.target.distanceTo(cam.pos);
        const ang = dist * Math.tan(MathUtils.degToRad(0.4)) * amp;
        cam.target.z += Math.sin(g * 97 + 2) * ang;
        cam.target.x += Math.sin(g * 61 + 3) * ang;
        cam.target.y += Math.sin(g * 89 + 4) * ang;
      }
    },
    onPick(f) {
      // Once per arrival: the shot is already on its way after that.
      if (st.fired < 0) fireNow(f.time);
    },
    update(f) {
      const a = f.approach;
      // Re-arm when the visitor leaves the dwell backwards (it fires on every arrival). Going on to the
      // harbour and coming back does not: the ball is out there, and firing again would replay it.
      if (f.dwell <= 0) {
        st.armed = true;
        st.fired = -1;
      }
      const h = headAt(f);
      const travelling = h > 0 && f.dwell <= 0;
      // Hidden until the beam is on its way (unbuilt faces take the sky's colour).
      root.visible = h > 0 || f.dwell > 0;
      if (!root.visible || !f.active) {
        lights.uPoolColor.value.setRGB(0, 0, 0);
        lights.uFlashColor.value.setRGB(0, 0, 0);
      }
      if (!root.visible) return;

      // Build: wire, scan, stone, as the beam comes down.
      const build = Math.max(h, a >= 1 ? 1 : 0);
      const edge = smooth(0.4, 0.78, build);
      const scan = smooth(0.55, 0.9, build);
      const fill = smooth(0.7, 1.0, build);
      const u = mat.uniforms;
      u.uDraw!.value = -1 + 10 * edge;
      u.uScan!.value = -1.5 + 10 * scan;
      u.uBuild!.value = -1.5 + 10 * fill;

      // Hover: the battery's wire takes the accent.
      st.hover += ((f.hovered ? 1 : 0) - st.hover) * (f.reduced ? 1 : 1 - Math.exp(-f.dt * 8));
      accent.copy(shared.uAccent.value);
      wire.value.copy(tokens.wire).lerp(accent, st.hover * 0.85);

      // Fire once per arrival, when scroll passes the `fire` cue (?fire= review: on arrival).
      if (st.armed && (freeze !== undefined ? f.settled : f.u >= span.fire && f.dwell > 0 && f.dwell < 1)) fireNow(f.time);
      const pastDwell = f.dwell >= 1;
      const tau = tauOf(f);
      const g = tau - LEAD; // seconds since the shot
      const fired = tau >= 0 && tau < 99;
      const motion = !f.reduced;

      // ── The beam: head, halo, trail. Rests at the vent as an ember until the gun goes off. ──
      const pos = beamGeo.getAttribute('position') as BufferAttribute;
      const glow = beamGeo.getAttribute('aGlow') as BufferAttribute;
      const size = beamGeo.getAttribute('aSize') as BufferAttribute;
      const consumed = fired ? g >= 0 : tau >= 99;
      beam.visible = h > 0 && !consumed;
      // The trail gathers into the vent as the head arrives.
      const trailFade = 1 - smooth(cue(f, 'vent') - 7, cue(f, 'vent') + 17, f.u);
      if (beam.visible) {
        for (let i = 0; i < TRAIL_N; i++) {
          const k = i / (TRAIL_N - 1); // 0 = tail, 1 = head
          // Packed towards the head, so the near end reads as one streak.
          beamPoint(Math.max(0, h - (1 - k) ** 2 * (TRAIL_M / L)), v).toArray(pos.array, i * 3);
          glow.setX(i, 1.7 * k ** 1.4 * trailFade);
          size.setX(i, 2 + 7 * k * k);
        }
        beamPoint(h, v);
        v.toArray(pos.array, TRAIL_N * 3);
        v.toArray(pos.array, (TRAIL_N + 1) * 3);
        let core = 10;
        let halo = 1.1;
        if (h >= 1) {
          // The ember: a slow pulse at the vent, flaring as the priming burns (the vent spark).
          core = 4 + (motion ? 1.2 * Math.sin(f.time * 5) : 0);
          halo = 0.6;
          if (fired && tau < LEAD) {
            const flick = motion ? 0.75 + 0.25 * Math.sin(tau * 120) : 1;
            core = (7 + 16 * (tau / LEAD)) * flick;
            halo = 0.9;
          }
        }
        glow.setX(TRAIL_N, core);
        size.setX(TRAIL_N, h >= 1 ? -0.16 : -0.38);
        glow.setX(TRAIL_N + 1, halo);
        size.setX(TRAIL_N + 1, h >= 1 ? -0.38 : -2.0);
        pos.needsUpdate = glow.needsUpdate = size.needsUpdate = true;
      }

      // The pool of light the beam sweeps along the ground; a small one at the vent while it smoulders.
      if (f.active) {
        if (travelling && h < 1) {
          beamPoint(h, v);
          const above = Math.max(0, v.y - ctx.groundAt(v.x, v.z));
          lights.uPoolPos.value.copy(v);
          lights.uPoolRadius.value = MathUtils.clamp(5 + 0.35 * above, 5, 18);
          lights.uPoolColor.value.copy(accent).multiplyScalar(2.4 * Math.exp(-above / 28) * smooth(0, 0.04, h));
        } else if (beam.visible) {
          lights.uPoolPos.value.copy(vent);
          lights.uPoolRadius.value = 0.9;
          lights.uPoolColor.value.copy(accent).multiplyScalar(fired && tau < LEAD ? 0.9 : 0.35);
        } else lights.uPoolColor.value.setRGB(0, 0, 0);
      }

      // ── Sparks. ──
      const fp = fxGeo.getAttribute('position') as BufferAttribute;
      const fg = fxGeo.getAttribute('aGlow') as BufferAttribute;
      const fs = fxGeo.getAttribute('aSize') as BufferAttribute;
      // Shed by the beam: each one leaves the head as it passes, falls and fades over ~40 m of the beam's travel.
      for (let i = 0; i < SPARK_N; i++) {
        const d = fxDir[i]!;
        const s0 = (i + d.r) / SPARK_N;
        const t = ((h - s0) * L) / (24 + 22 * d.s);
        if (t <= 0 || t >= 1 || h <= 0 || consumed) {
          fg.setX(i, 0);
          continue;
        }
        beamPoint(s0, v).addScaledVector(d.v, 1.6 * t).add(w.set(0, -3.2 * t * t, 0));
        v.toArray(fp.array, i * 3);
        fg.setX(i, 1.8 * (1 - t) ** 2 * (0.6 + 0.4 * d.s));
        fs.setX(i, 1.6 + 1.6 * d.r);
      }
      // Embers from the muzzle, and the vent's fizz while the priming burns.
      for (let j = 0; j < EMBER_N + FIZZ_N; j++) {
        const i = SPARK_N + j;
        const d = fxDir[i]!;
        const ember = j < EMBER_N;
        const t = ember ? g : tau;
        const life = ember ? 0.9 + 1.0 * d.s : LEAD + 0.15;
        if (!motion || !fired || t <= 0 || t >= life) {
          fg.setX(i, 0);
          continue;
        }
        if (ember) {
          // Out of the muzzle in a cone, with drag and a little gravity.
          const spd = 9 + 16 * d.r;
          const k = 2.4;
          const along = (spd * (1 - Math.exp(-k * t))) / k;
          w.copy(axis).addScaledVector(d.v, 0.55).normalize();
          v.copy(muzzle).addScaledVector(w, along).add(tan.set(0, -2.4 * t * t, 0));
        } else {
          w.copy(d.v).setY(Math.abs(d.v.y) + 0.6).normalize();
          v.copy(vent).addScaledVector(w, 0.9 * t * (0.5 + d.r)).add(tan.set(0, -1.5 * t * t, 0));
        }
        v.toArray(fp.array, i * 3);
        const k = 1 - t / life;
        fg.setX(i, (ember ? 5 : 4) * k * k * (motion ? 0.7 + 0.3 * Math.sin(f.time * 40 + j) : 1));
        fs.setX(i, ember ? 2 + 2.2 * d.r : 1.6 + d.r);
      }
      fp.needsUpdate = fg.needsUpdate = fs.needsUpdate = true;
      fx.visible = h > 0;

      // ── Flash, ball, flash light. ──
      const flashI = fired && g >= 0 && motion ? Math.exp(-g * 12) : 0;
      const fpos = flashGeo.getAttribute('position') as BufferAttribute;
      const fglow = flashGeo.getAttribute('aGlow') as BufferAttribute;
      const fsize = flashGeo.getAttribute('aSize') as BufferAttribute;
      const grow = 1 + 3 * Math.max(0, g);
      v.copy(muzzle).addScaledVector(axis, 0.4).toArray(fpos.array, 0);
      v.copy(muzzle).addScaledVector(axis, 2.2 * grow).toArray(fpos.array, 3);
      v.copy(muzzle).addScaledVector(axis, 5.0 * grow).toArray(fpos.array, 6);
      // Phones: the camera is close to the gun, so the flash is kept small and dim (no orange wash).
      const fk = small ? 0.45 : 1;
      fglow.setX(0, 36 * flashI * fk);
      fglow.setX(1, 16 * flashI * fk);
      fglow.setX(2, 7 * flashI * flashI * fk);
      fsize.setX(1, -4.4 * grow);
      fsize.setX(2, -6.0 * grow);
      fpos.needsUpdate = fglow.needsUpdate = fsize.needsUpdate = true;
      flash.visible = flashI > 0.002;

      // The ball: the journey's one shot (shot.ts): out of the bore on its own, then scroll.
      flight.lead = leadOf(f, g, fired);
      const sBall = progress(span, f.u);
      const ballOn = sBall > 0.0005 && sBall < 1 && (fired ? g > 0 : f.u > span.fire);
      ball.visible = ballOn;
      if (ballOn) {
        const bp = ballGeo.getAttribute('position') as BufferAttribute;
        const bs = ballGeo.getAttribute('aSize') as BufferAttribute;
        traj(sBall, v);
        v.toArray(bp.array, 0);
        v.toArray(bp.array, 3);
        const cam = f.camera as PerspectiveCamera;
        const H = (cam.userData as { height?: number }).height ?? 900;
        const px = ballPx(v.distanceTo(cam.position), cam.fov, H, H * cam.aspect);
        bs.setX(0, px);
        bs.setX(1, px * 1.9);
        bp.needsUpdate = bs.needsUpdate = true;
      }
      // The ribbon: the last RIBBON_M of the arc, from the muzzle at first. It goes within RIBBON_FADE s
      // of the splash (real time, from the harbour's clock) and by the `splashEnd` cue at the latest.
      const sinceSplash = flight.splashAt >= 0 ? f.time - flight.splashAt : -1;
      const sinks =
        f.reduced && f.u >= span.splash ? 0 : (1 - smooth(span.splash, splashEnd, f.u)) * (sinceSplash >= 0 ? 1 - smooth(0, RIBBON_FADE, sinceSplash) : 1);
      ribbon.mesh.visible = sBall > 0.0005 && (fired ? g > 0 : f.u > span.fire) && sinks > 0;
      if (ribbon.mesh.visible) {
        const head = sBall;
        let tail = Math.max(0, head - RIBBON_M / flight.length);
        // Only the part in front of the camera (a strip through the camera plane would break up):
        // the arc moves away from a chasing camera, so the cut is found by bisection.
        const cam = f.camera as PerspectiveCamera;
        cam.getWorldDirection(fwd);
        const ahead = (x: number) => traj(x, v).sub(cam.position).dot(fwd) > 1.5;
        if (!ahead(head)) ribbon.mesh.visible = false;
        else if (!ahead(tail)) {
          let lo = tail;
          let hi = head;
          for (let i = 0; i < 14; i++) {
            const mid = (lo + hi) / 2;
            if (ahead(mid)) hi = mid;
            else lo = mid;
          }
          tail = hi;
        }
        ribbon.setPoints((k, out) => traj(MathUtils.lerp(tail, head, k), out));
        const H = (f.camera as { userData: { height?: number } }).userData.height ?? 900;
        ribbon.material.uniforms.uWidth!.value = 0.45 * ballPx(30, 48, H, H * (f.camera as PerspectiveCamera).aspect) * f.pixelRatio;
        ribbon.material.uniforms.uGain!.value = sinks;
      }
      if (f.active) {
        if (flashI > 0.002) {
          lights.uFlashPos.value.copy(muzzle).addScaledVector(axis, 1.2);
          lights.uFlashRange.value = 9;
          lights.uFlashColor.value.copy(fire.value).multiplyScalar((small ? 2.5 : 13) * flashI);
        } else if (fired && tau < LEAD && motion) {
          lights.uFlashPos.value.copy(vent).add(w.set(0, 0.3, 0));
          lights.uFlashRange.value = 1.2;
          lights.uFlashColor.value.copy(fire.value).multiplyScalar(0.6 * (tau / LEAD) * (0.7 + 0.3 * Math.sin(tau * 120)));
        } else lights.uFlashColor.value.setRGB(0, 0, 0);
      }
      if (fired && g >= 0 && !st.emitted) {
        st.emitted = true;
        ctx.emit('fired');
      }

      // Shockwave: out through the fog in under a second.
      const shockOn = motion && fired && g > 0 && g < 1.1;
      shockMesh.visible = shockOn;
      if (shockOn) {
        shock.material.uniforms.uRadius!.value = 0.5 + 34 * (1 - Math.exp(-g * 3.6));
        shock.material.uniforms.uI!.value = 1.1 * Math.exp(-g * 3.2) * smooth(0.02, 0.08, g);
      }

      // Recoil: the gun and its carriage kick back along the slide, then a slow run-out.
      const recoil = motion && fired && g >= 0 ? 1.2 * (g < 0.06 ? Math.sin((g / 0.06) * Math.PI * 0.5) : 1 - smooth(0.9, 3.6, g)) : 0;
      gun.position.copy(recoilDir).multiplyScalar(recoil);

      // Dust off the platform (the blast pushes it out ahead of the gun).
      dust.set(motion && fired && !pastDwell ? g : -1, dustAt, w.copy(axis).setY(0).normalize());

      // Smoke (the vent's wisp starts with the priming).
      su.uT!.value = fired ? g : -1;
      su.uFlash!.value = flashI * (small ? 0.25 : 1);
      smokeMesh.visible = fired && !pastDwell && g < 13;

      for (const m of [beamMat, flashMat, ballMat, fxMat]) {
        m.uniforms.uPixelRatio!.value = f.pixelRatio;
        m.uniforms.uHeight!.value = (f.camera as { userData: { height?: number } }).userData.height ?? 900;
      }
    },
    dispose() {
      for (const o of [smokeMesh, ribbon.mesh, ball, flash, dust.mesh]) unlate(o);
      ribbon.dispose();
      dust.dispose();
      for (const x of [geo, gunsGeo, fireGeo, pickGeo, beamGeo, fxGeo, flashGeo, ballGeo, shock.geometry, smoke.geometry, smoke.quad]) x.dispose();
      for (const m of [mat, gunMat, pickMat, beamMat, fxMat, flashMat, ballMat, shock.material, smoke.material]) m.dispose();
    },
  };
}

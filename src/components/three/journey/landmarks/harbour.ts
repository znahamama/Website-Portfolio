import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import { HARBOUR_HERO } from '../../../../journey/route';
import { journey, sweepFromUrl } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { withReveal } from '../city/city';
import type { SharedCity } from '../city/shared';
import { createSplash, nanSafe, withEdges } from '../effects';
import { late, unlate } from '../late-pass';
import { addShip, type ShipBox, type ShipSpec } from './ship';
import { loopUnbuild } from './cabot-tower';
import { flight, flightCamera, flightSpan, HERO_GUN, progress, SPLASH } from './shot';
import { projectBox, TagLayer } from './tags';
import type { CameraShot, Landmark, LandmarkContext, LandmarkFrame } from './types';

/**
 * Stop 2: St. John's Harbour → NL Public Tender Radar.
 *
 * The shot fired at Queen's Battery comes down in the basin (shot.ts): the camera
 * rides behind the one ball down its arc (the battery draws it; scroll carries it),
 * the ball hits the water (two rings and the spray),
 * and the downtown waterfront draws itself in around the splash, out and up:
 * OpenStreetMap buildings, tanks, piers and quays (the city layer, city/city.ts),
 * with generic vessels alongside Harbour Drive's berths and at anchor.
 *
 * Then the radar: the splash rings run out over the water, and as a ring reaches
 * each ship the ship is acquired: mono corner brackets lock onto it (TRK, numbered
 * in the order they lock), and three of them flip to amber (MATCH) a moment later:
 * many public tenders swept, the few eligible ones picked out. Every ship has locked
 * about 4 s after the impact. A sweep then turns over the harbour, re-pinging each
 * locked ship as it passes (a brief brighten). Scrolling back above the splash
 * clears every lock, so the chain plays again on the next pass. Tags fade out where
 * they would come near the teaser. The tags are decorative and generic (no data,
 * names or figures); a click on an amber ship opens the chapter, as do the teaser
 * and Enter.
 *
 * Ships: no real vessels. Positions: alongside the OSM berth lines of Harbour Drive
 * (berths 12, 14, 15, 16 and the berth 17 quay; ways 119109773, 119104081,
 * 119104080, 119104083, 1303173647), offset by half a beam into the water, and three
 * at anchor in open water (all checked against the NRCan water mask).
 *
 * Reduced motion: one still frame: the splash ring, the sweep frozen mid-harbour,
 * every ship tagged (the amber ones MATCH). ?sweep=θ freezes the
 * sweep θ degrees past its start, for review.
 */

/** Ships (local metres). Amber: the eligible ones. */
const SHIPS: (ShipSpec & { amber: boolean })[] = [
  { kind: 'supply', x: -978, z: 68, yaw: -0.4, amber: false }, // berth 17 quay
  { kind: 'supply', x: -1231, z: 93, yaw: -2.63, amber: false }, // berth 16
  { kind: 'tug', x: -1343, z: 161, yaw: 0.635, amber: false }, // berth 15
  { kind: 'supply', x: -1440, z: 262, yaw: 0.864, amber: false }, // berth 14
  { kind: 'tug', x: -1537, z: 442, yaw: -2.41, amber: false }, // berth 12
  { kind: 'supply', x: -1330, z: 445, yaw: 1.05, amber: true }, // at anchor, behind the hero: the secondary MATCH
  { kind: 'supply', x: -1460, z: 610, yaw: 0.9, amber: false }, // at anchor
  // The hero (route.ts HARBOUR_HERO): at anchor nearest the splash, the arrival's subject.
  { kind: 'supply', x: HARBOUR_HERO.x, z: HARBOUR_HERO.z, yaw: HARBOUR_HERO.yaw, amber: true },
];
/** The hero's index in SHIPS. */
const HERO = SHIPS.length - 1;
/**
 * Tag hierarchy at the arrival (a radar sorting ships, one subject): the hero's MATCH full; the other eligible ship's
 * MATCH smaller at about 70%; the TRK_LABELS ships nearest the hero on screen keep a faint TRK label; every other
 * lock keeps only a ghost of its brackets.
 */
const TRK_LABELS = 2;
const TIER = { second: { scale: 0.85, level: 0.7 }, trk: { scale: 0.8, level: 0.45 }, ghost: { scale: 0.8, level: 0.18 } };

/** The radar: centred on the splash; the sweep turns clockwise on the map (angle decreasing in x/z). */
const RADAR_R = 640;
const SWEEP_PERIOD = 8;
/** Start bearing (radians, atan2(z, x) from the centre): just east of the berth 17 quay. */
const SWEEP_A0 = MathUtils.degToRad(-60);
/** Under reduced motion: the sweep held this far past its start (degrees). */
const STILL_SWEEP = 75;
/** Seconds from the splash to the first sweep (the ring goes out first). */
const SWEEP_DELAY = 1.6;
/** The ring's speed (m/s): it reaches the farthest ship (about 510 m) in under 4 s. */
const RING_SPEED = 140;
/** Seconds from a lock to an eligible ship's flip to MATCH. */
const MATCH_DELAY = 0.4;
/**
 * During the descent and the impact, city buildings within this many metres of the camera dissolve: the two
 * lone ones on the south-side slope under the impact camera (OSM ways 199699121 and 199699124, about 110 and
 * 330 m off); downtown starts about 520 m away. Back to none by the glide's end.
 */
const NEAR_FADE = 440;
/** Reveal: how far the fronts travel (metres along height + distance from the splash). */
const REVEAL = 1500;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);

export function createHarbour(ctx: LandmarkContext, shared_: SharedCity): Landmark {
  const { shared, tokens } = ctx;
  const root = new Group();

  // ── The city layer (OSM, shared with the stops after this one), revealed from the splash. ──
  const city = shared_.layer;
  const origin = SPLASH.clone();

  // ── Ships: one mesh, the city's reveal, lifted edges so they read at a distance. ──
  const sb = new Builder();
  const boxes: ShipBox[] = SHIPS.map((s) => addShip(sb, s));
  const shipGeo = sb.geometry();
  const shipMat = withEdges(withReveal(nanSafe(structureMaterial(shared, tokens.stone, { vertical: true, shade: true })), 1), {
    fill: 0.22,
    rim: 0.3,
    wire: 0.38,
  });
  for (const k of ['uOrigin', 'uDraw', 'uScan', 'uBuild', 'uSoft', 'uNoiseAmp', 'uRadial'] as const) shipMat.uniforms[k] = city.material.uniforms[k]!;
  const shipWire = { value: tokens.wire.clone() };
  shipMat.uniforms.uWire = shipWire;
  const ships = new Mesh(shipGeo, shipMat);
  ships.frustumCulled = false;
  root.add(ships);

  // ── Radar sweep and splash rings: one disc on the water. ──
  const radarGeo = new PlaneGeometry(RADAR_R * 2, RADAR_R * 2);
  radarGeo.rotateX(-Math.PI / 2);
  const radarMat = new ShaderMaterial({
    uniforms: {
      uAccent: shared.uAccent,
      uHaze: shared.uHaze,
      uWire: shared.uWire,
      uCentre: { value: SPLASH.clone() },
      uR: { value: RADAR_R },
      uAngle: { value: SWEEP_A0 },
      uSwept: { value: 0 },
      uI: { value: 0 },
      uRing: { value: 0 },
      uRingI: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent, uHaze, uWire, uCentre;
      uniform float uR, uAngle, uSwept, uI, uRing, uRingI;
      varying vec3 vW;
      const float TAU = 6.2831853;
      // A line w metres wide, at least a pixel: wider but fainter where the water is seen at a
      // grazing angle (fwidth of its own coordinate), so it neither vanishes nor washes out.
      float line(float x, float w) {
        float a = fwidth(x);
        return exp(-abs(x) / (w + a)) * (w + 0.12 * a) / (w + a);
      }
      void main() {
        vec2 p = vW.xz - uCentre.xz;
        float d = length(p);
        if (d > uR) discard;
        vec3 col = vec3(0.0);
        // The splash: two rings running out over the water; the leading one the brighter.
        col += mix(uHaze, uAccent, 0.45) * uRingI * (1.6 * line(d - uRing, 2.0) + 0.5 * line(d - uRing * 0.62, 1.6));
        if (uI > 0.0) {
          // The sweep turns towards decreasing angle: 'behind' is the angle it has already passed.
          float behind = mod(atan(p.y, p.x) - uAngle, TAU);
          // Only what it has swept since it started glows behind it (no tail on the first pass).
          float trail = behind < uSwept ? exp(-behind / 0.55) : 0.0;
          // Signed distance (metres) across the leading edge, continuous through it.
          float across = (behind > 3.14159 ? behind - TAU : behind) * d;
          float edge = line(across, 2.0) * step(-2.0 * d, across);
          // The wedge: bright just behind the edge, a long phosphor tail.
          float wedge = trail * (0.5 * exp(-behind / 0.18) + 0.5 * exp(-behind / 0.7));
          float rings = line(mod(d + 50.0, 100.0) - 50.0, 0.7);
          // The range ring nearest the camera reads a little brighter (radar, not a searchlight).
          float ringNear = 1.0 + 1.4 * (1.0 - smoothstep(120.0, 420.0, length(vW - cameraPosition)));
          float fade = smoothstep(uR, uR * 0.8, d) * smoothstep(6.0, 30.0, d);
          // Close to the camera the edge would fill the frame: let it fall off.
          float near = smoothstep(50.0, 260.0, length(vW - cameraPosition));
          col += uAccent * uI * fade * near * (0.9 * edge + 0.075 * wedge + rings * (0.08 * ringNear + 0.45 * wedge));
          col += uWire * uI * 0.05 * line(d - uR * 0.985, 0.8);
        }
        if (max(col.r, max(col.g, col.b)) < 0.002) discard;
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const radar = new Mesh(radarGeo, radarMat);
  // (Hidden from Cabot Tower's approach on: the descent at dawn.)
  const endStart = ctx.timeline.entries.find((x) => x.entry.id === 'contact')?.start ?? Infinity;
  radar.position.set(SPLASH.x, 0.4, SPLASH.z);
  radar.frustumCulled = false;
  radar.renderOrder = 2;
  root.add(radar);

  // ── The shot (from stop 1's gun; the battery draws the ball) and the splash's spray. ──
  /** Until the battery is built: the hero gun's muzzle, estimated (a gun's height and length out towards the splash). */
  const estimate = ctx.toWorld(HERO_GUN[0], HERO_GUN[1]).add(new Vector3(0, 1.3, 0));
  estimate.addScaledVector(SPLASH.clone().sub(estimate).setY(0).normalize(), 2.7);
  const muzzleOf = () => flight.muzzle ?? estimate;
  const span = flightSpan(ctx.timeline);
  const starts = new Map<boolean, CameraShot>();
  const startOf = (portrait: boolean) => {
    let s = starts.get(portrait);
    if (!s) starts.set(portrait, (s = ctx.shotAt(span.fire, portrait)));
    return s;
  };
  const rig = { pos: new Vector3(), target: new Vector3(), fov: 46 };

  // The splash: streaks, a crown of droplets and a drifting mist (effects.ts), on the late layer.
  // Fewer particles on small screens (phones).
  const small = Math.min(innerWidth, innerHeight) < 700;
  const splash = createSplash(shared, small ? { streaks: 28, crown: 48, mist: 10 } : { streaks: 46, crown: 80, mist: 18 });
  root.add(late(splash.water), late(splash.mist));
  // Brighter than the default: it is seen from a few hundred metres at the impact.
  (splash.water.material as ShaderMaterial).uniforms.uGain!.value = 1.7;

  // ── Acquisition tags: corner brackets and a mono label per ship (tags.ts: in screen space, late layer). ──
  const N = SHIPS.length;
  // TRK numbers in the order the ring reaches the ships (nearest first); the last row is MATCH.
  const reach = boxes.map((b) => Math.max(0, Math.hypot(b.centre.x - SPLASH.x, b.centre.z - SPLASH.z) - Math.max(b.half.x, b.half.z)));
  const order = reach.map((r, i) => [r, i] as const).sort((a, b) => a[0] - b[0]);
  const trk = new Array<number>(N);
  order.forEach(([, i], k) => (trk[i] = k + 1));
  // The last two rows: MATCH, and a blank (brackets only: a locked ship far from the hero).
  const labels = [...SHIPS.map((_, i) => `TRK ${String(trk[i]).padStart(2, '0')}`), 'MATCH', ''];
  const BLANK = N + 1;

  const tags = new TagLayer(shared, N, labels);
  for (const m of tags.meshes) root.add(m);

  // ── Picks: the amber ships, once locked. ──
  const PICK_OFF = 31;
  const pickMat = new MeshBasicMaterial({ visible: false });
  const pickGeo = new BoxGeometry(1, 1, 1);
  const picks: Mesh[] = [];
  SHIPS.forEach((s, i) => {
    if (!s.amber) return;
    const b = boxes[i]!;
    const p = new Mesh(pickGeo, pickMat);
    p.position.copy(b.centre);
    p.rotation.y = b.yaw;
    p.scale.set(b.half.x * 2 + 8, b.half.y + 6, b.half.z * 2 + 8);
    p.layers.set(PICK_OFF);
    p.userData.ship = i;
    picks.push(p);
    root.add(p);
  });
  root.updateMatrixWorld(true);

  // ── State. ──
  const freeze = sweepFromUrl();
  const bearing = boxes.map((b) => Math.atan2(b.centre.z - SPLASH.z, b.centre.x - SPLASH.x));
  /** Radians past the start at which the sweep reaches each ship. */
  const sweepAt = bearing.map((a) => MathUtils.euclideanModulo(SWEEP_A0 - a, Math.PI * 2));
  /** Seconds after the splash at which the ring reaches each ship (its near edge). */
  const lockT = reach.map((r) => Math.max(0, r - 3) / RING_SPEED);
  const st = { splashAt: -1, hover: 0 };
  const m4 = new Matrix4();
  /** Each ship's tag box corners: the hull and the house (not the mast), so the brackets hug the ship. */
  const shipCorners = boxes.map((b) => {
    const top = b.half.y * 0.66;
    return Array.from({ length: 8 }, (_, k) => new Vector3(k & 1 ? b.half.x : -b.half.x, k & 2 ? top : 0, k & 4 ? b.half.z : -b.half.z));
  });
  const accent = new Color();
  /** The route's camera at the arrival (the dwell's start): where the glide from the splash ends. Fitted per viewport, so read each time. */
  const arrivalOf = (portrait: boolean): CameraShot => ctx.shotAt(arrive, portrait);
  const arrive = ctx.timeline.entries.find((e) => e.entry.id === 'harbour')!.dwellStart;
  const impact = { pos: new Vector3(), target: new Vector3(), fov: 46 };
  const dI = new Vector3();
  const dA = new Vector3();

  const cue = (f: LandmarkFrame, k: string) => {
    const x = f.entry.cues[k];
    if (x === undefined) throw new Error(`harbour: route.ts has no cue '${k}'`);
    return x;
  };
  /** Seconds since the splash (frozen under reduced motion and ?sweep=); -1 above the splash cue. */
  const sinceSplash = (f: LandmarkFrame) => {
    if (f.u < span.splash) return -1;
    if (freeze !== undefined) return SWEEP_DELAY + (MathUtils.degToRad(freeze) / (Math.PI * 2)) * SWEEP_PERIOD;
    if (f.reduced) return SWEEP_DELAY + (STILL_SWEEP / 360) * SWEEP_PERIOD;
    if (st.splashAt < 0) st.splashAt = flight.splashAt = f.time;
    return f.time - st.splashAt;
  };

  /** Seconds since ship i flipped to MATCH (-1: not), at lock time tl. */
  const matchAgeOf = (i: number, splashed: boolean, tl: number) => {
    const age = splashed && tl >= lockT[i]! ? tl - lockT[i]! : -1;
    return SHIPS[i]!.amber && age >= MATCH_DELAY ? age - MATCH_DELAY : -1;
  };

  /**
   * ?debug: over one rotation (1° steps), where the sweep's leading edge shows in the lower half of the frame (below
   * the middle, inside 5% side margins), as the radar shader draws it (its range fades and the fall-off near the
   * camera). Per angle, the visible beam's length there (CSS px); `crosses` once any angle runs a quarter of the width.
   */
  const sweepCheck = (cam: PerspectiveCamera, W: number, H: number) => {
    const p = new Vector3();
    const out: { deg: number; px: number }[] = [];
    for (let deg = 0; deg < 360; deg++) {
      const a = MathUtils.degToRad(deg);
      let len = 0;
      let prev: [number, number] | null = null;
      for (let d = 10; d <= RADAR_R; d += 5) {
        p.set(SPLASH.x + Math.cos(a) * d, 0.4, SPLASH.z + Math.sin(a) * d);
        const vis = (1 - MathUtils.smoothstep(d, RADAR_R * 0.8, RADAR_R)) * MathUtils.smoothstep(d, 6, 30) * MathUtils.smoothstep(p.distanceTo(cam.position), 50, 260);
        const q = p.clone().project(cam);
        const x = ((q.x + 1) / 2) * W;
        const y = ((1 - q.y) / 2) * H;
        const inside = vis > 0.3 && q.z < 1 && x > 0.05 * W && x < 0.95 * W && y > 0.5 * H && y < H;
        if (inside && prev) len += Math.hypot(x - prev[0], y - prev[1]);
        prev = inside ? [x, y] : null;
      }
      if (len > 0) out.push({ deg, px: Math.round(len) });
    }
    const best = out.reduce((m, o) => Math.max(m, o.px), 0);
    const long = out.filter((o) => o.px >= 0.25 * W);
    return { visibleDegrees: out.length, longestPx: best, crosses: long.length > 0, crossingDegrees: long.length, range: long.length ? [long[0]!.deg, long.at(-1)!.deg] : null };
  };

  return {
    root,
    picks,
    camera(f, cam: CameraShot) {
      // Down the arc, the shot's rig (it only ever closes on the splash). From the splash, a glide from
      // where it left the camera (low, east-south-east of the splash) forward and up to the arrival:
      // barely moving while the spray plays (`splash`→`splashEnd`), then on; the route has it after.
      if (f.u >= arrive) return;
      const aspect = (f.camera as PerspectiveCamera).aspect;
      const portrait = aspect < 0.9;
      if (f.u < span.splash) {
        flightCamera(muzzleOf(), progress(span, f.u), startOf(portrait), arrivalOf(portrait), aspect, cam);
        return;
      }
      const a = arrivalOf(portrait);
      flightCamera(muzzleOf(), 1, startOf(portrait), a, aspect, impact);
      const end = cue(f, 'splashEnd');
      const e = 0.06 * smooth(span.splash, end, f.u) + 0.94 * smooth(end, arrive, f.u);
      dI.copy(impact.target).sub(impact.pos).normalize();
      dA.copy(a.target).sub(a.pos);
      const reachA = dA.length();
      dA.divideScalar(reachA);
      cam.pos.lerpVectors(impact.pos, a.pos, e);
      dI.lerp(dA, e).normalize();
      cam.target.copy(cam.pos).addScaledVector(dI, MathUtils.lerp(impact.target.distanceTo(impact.pos), reachA, e));
      cam.fov = MathUtils.lerp(impact.fov, a.fov, e);
    },
    update(f) {
      const visible = f.u >= f.entry.start - 1 || f.dwell > 0;
      // Build the city near the splash ahead of time (a few ms a frame), then near the camera.
      shared_.frame(f, SPLASH, small ? 2.5 : 4);
      // Above the splash cue (wherever the camera is, even far back up the route), every lock is
      // cleared: the chain plays again on the next pass, and after a jump.
      const splashCue = span.splash;
      if (f.u < splashCue) st.splashAt = flight.splashAt = -1;
      // The descent and the impact: lone buildings right under the low camera dissolve; they come back
      // in over the glide up to the arrival.
      const nearOn = f.u >= span.fire && f.u < arrive && !f.reduced;
      // (Only within its own span: a later stop, Jellybean Row, drives the same fade for its own approach.)
      if (f.u < f.entry.end) city.material.uniforms.uNear!.value = nearOn ? NEAR_FADE * (1 - smooth(cue(f, 'splashEnd'), arrive, f.u)) : 0;
      root.visible = visible;
      if (!visible) return;
      // (The end's descent at dawn comes down over the harbour: the ships stay, the radar is the harbour stop's own.)
      radar.visible = f.u < endStart;
      const motion = !f.reduced;
      const t = sinceSplash(f);
      const splashed = t >= 0;

      // ── Reveal: while the ball comes down, the wire races out from where it will land, then the
      // scan and the solid follow, so the lit city is there for the descent and the splash. ──
      const settle = cue(f, 'settle');
      const start = f.entry.start;
      const after = f.dwell > 0 || f.u >= settle + 40;
      const draw = after ? 1 : smooth(start, splashCue - 30, f.u);
      const scan = after ? 1 : smooth(start + 20, splashCue - 10, f.u);
      const fill = after ? 1 : smooth(start + 35, splashCue + 10, f.u);
      // (Not in the loop's un-build: the city's shared frame drives the fronts back to the tower then, city/shared.ts.)
      const lp = ctx.timeline.loop;
      if (!(lp && loopUnbuild(lp, f.u) > 0)) city.setReveal(origin, -20 + (REVEAL + 20) * draw, -30 + (REVEAL + 30) * scan, -30 + (REVEAL + 30) * fill);

      // Hover (an amber ship): the ships' wire takes the accent.
      st.hover += ((f.hovered ? 1 : 0) - st.hover) * (f.reduced ? 1 : 1 - Math.exp(-f.dt * 8));
      accent.copy(shared.uAccent.value);
      shipWire.value.copy(tokens.wire).lerp(accent, st.hover * 0.8);

      // ── Splash: rings out over the water, the water thrown up and falling back. ──
      // Under reduced motion: the rings held well out, faint, and no spray.
      const ringT = motion || freeze !== undefined ? t : 2.6;
      const ring = Math.min(RADAR_R, 3 + RING_SPEED * ringT);
      radarMat.uniforms.uRing!.value = splashed ? ring : 0;
      radarMat.uniforms.uRingI!.value = splashed ? 1.6 * Math.exp(-ringT * 0.3) * smooth(0, 0.08, ringT) * (1 - smooth(RADAR_R * 0.88, RADAR_R, ring)) : 0;
      // Under reduced motion: one still moment (streaks up, the crown near its top, a first mist).
      const sprayT = motion ? t : freeze !== undefined ? t : 0.45;
      splash.set(splashed ? sprayT : -1, SPLASH);

      // ── Sweep. ──
      const ts = t - SWEEP_DELAY;
      const swept = ts > 0 ? (ts / SWEEP_PERIOD) * Math.PI * 2 : 0;
      radarMat.uniforms.uSwept!.value = swept;
      radarMat.uniforms.uAngle!.value = SWEEP_A0 - swept;
      radarMat.uniforms.uI!.value = ts > 0 ? (motion ? smooth(0, 0.5, ts) : 1) : 0;

      // ── Tags: lock as the ring reaches each ship; brackets around its projected hull. ──
      // Where two ships' tags overlap, the amber one (or else the nearer) keeps its tag; tags keep
      // clear of the teaser and the frame's edges (tags.ts).
      const cam = f.camera as PerspectiveCamera;
      cam.updateMatrixWorld();
      const res = shared.uResolution.value;
      // Frozen states (reduced motion, ?sweep=) show every lock settled.
      const frozen = !motion || freeze !== undefined;
      const tl = frozen && splashed ? Math.max(t, 6) : t;
      // Each ship's screen box first: the TRK labels go to the ships nearest the hero on screen (in frame).
      const pbs = boxes.map((b, i) => {
        m4.makeRotationY(b.yaw).setPosition(b.centre.x, 0, b.centre.z);
        return projectBox(shipCorners[i]!, cam, res, m4);
      });
      const hp = pbs[HERO]!;
      // In frame with room for a tag: clear of the edge rule (tags.ts EDGE) and a short label's width.
      const e = 32 * f.pixelRatio;
      const inFrame = (p: (typeof pbs)[number]) => !p.behind && p.cx - p.hx > e && p.cx + p.hx < res.x - e - 40 * f.pixelRatio && p.cy - p.hy > e && p.cy + p.hy < res.y - e;
      // A TRK label only where its brackets (and the label above them) clear the MATCH ships' tags and each other.
      const room = (p: (typeof pbs)[number]) => {
        const lh = 22 * f.pixelRatio;
        return { x0: p.cx - p.hx - 8 * f.pixelRatio, x1: p.cx + p.hx + 8 * f.pixelRatio, y0: p.cy - p.hy - 6 * f.pixelRatio, y1: p.cy + p.hy + lh };
      };
      const clash = (a: ReturnType<typeof room>, b: ReturnType<typeof room>) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      const taken = pbs.filter((p, i) => SHIPS[i]!.amber && !p.behind).map(room);
      const trkShips = new Set<number>();
      for (const [, i] of pbs
        .map((p, i) => [Math.hypot(p.cx - hp.cx, p.cy - hp.cy), i] as const)
        .filter(([, i]) => i !== HERO && !SHIPS[i]!.amber && inFrame(pbs[i]!))
        .sort((a, b) => a[0] - b[0])) {
        if (trkShips.size >= TRK_LABELS) break;
        const r = room(pbs[i]!);
        if (taken.some((t) => clash(r, t))) continue;
        trkShips.add(i);
        taken.push(r);
      }
      boxes.forEach((b, i) => {
        const age = splashed && tl >= lockT[i]! ? tl - lockT[i]! : -1;
        const matchAge = SHIPS[i]!.amber && age >= MATCH_DELAY ? age - MATCH_DELAY : -1;
        // The sweep re-pings a locked ship as its edge passes (only passes after the lock).
        let ping = 0;
        if (ts > 0 && swept >= sweepAt[i]!) {
          const since = (MathUtils.euclideanModulo(swept - sweepAt[i]!, Math.PI * 2) / (Math.PI * 2)) * SWEEP_PERIOD;
          if (t - since >= lockT[i]!) ping = frozen ? 0 : Math.exp(-since / 0.35);
        }
        const pb = pbs[i]!;
        const isHero = i === HERO;
        const tier = isHero ? null : SHIPS[i]!.amber ? TIER.second : trkShips.has(i) ? TIER.trk : TIER.ghost;
        tags.set(i, {
          ...pb,
          age: f.dwell >= 1 ? -1 : age,
          altAge: matchAge,
          // The hero shows its TRK number until it flips; ghosts have no label.
          row: tier === TIER.ghost ? BLANK : i,
          altRow: N,
          ping,
          hidden: pb.behind,
          priority: isHero ? 3 : tier === TIER.second ? 2 : tier === TIER.trk ? 1 : 0,
          distance: b.centre.distanceTo(cam.position),
          scale: tier?.scale ?? 1,
          level: tier?.level ?? 1,
        });
      });
      tags.end(f.dt, f.pixelRatio, frozen);
      for (const p of picks) {
        const i = p.userData.ship as number;
        p.layers.set(tags.visible(i) && matchAgeOf(i, splashed, tl) >= 0 ? 0 : PICK_OFF);
      }
      // ?debug: each drawn tag's box (CSS px from the top left, as tested) and opacity, for review.
      if (journey.traceShot) {
        (journey as unknown as { __locks: unknown }).__locks = SHIPS.map((x, i) => ({ trk: trk[i], amber: x.amber, lock: lockT[i], match: x.amber ? lockT[i]! + MATCH_DELAY : null }));
        (journey as unknown as { __tags: unknown }).__tags = tags.boxes;
        (journey as unknown as { __edge: unknown }).__edge = tags.edgeHidden.map((i) => labels[i]);
        (journey as unknown as { __lost: unknown }).__lost = tags.overlapHidden;
        (journey as unknown as { sweepCheck: unknown }).sweepCheck = () => sweepCheck(cam, res.x / f.pixelRatio, res.y / f.pixelRatio);
        (journey as unknown as { __near: unknown }).__near = tags.teaserHidden.map((i) => labels[i]);
      }
    },
    dispose() {
      unlate(splash.water);
      unlate(splash.mist);
      splash.dispose();
      tags.dispose();
      for (const x of [shipGeo, radarGeo, pickGeo]) x.dispose();
      for (const m of [shipMat, radarMat, pickMat]) m.dispose();
    },
  };
}

import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import { journey, sweepFromUrl } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { CityLayer, withReveal, type CityData } from '../city/city';
import { createSplash, withEdges } from '../effects';
import { late, unlate } from '../late-pass';
import { addShip, type ShipBox, type ShipSpec } from './ship';
import { flight, flightCamera, flightSpan, HERO_GUN, progress, SPLASH } from './shot';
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

/** A ship's tag on screen (device px): brackets and label together. */
type Tag = { i: number; d: number; x0: number; x1: number; y0: number; y1: number };

/** Ships (local metres). Amber: the eligible ones. */
const SHIPS: (ShipSpec & { amber: boolean })[] = [
  { kind: 'supply', x: -978, z: 68, yaw: -0.4, amber: false }, // berth 17 quay
  { kind: 'supply', x: -1231, z: 93, yaw: -2.63, amber: false }, // berth 16
  { kind: 'tug', x: -1343, z: 161, yaw: 0.635, amber: false }, // berth 15
  { kind: 'supply', x: -1440, z: 262, yaw: 0.864, amber: true }, // berth 14
  { kind: 'tug', x: -1537, z: 442, yaw: -2.41, amber: false }, // berth 12
  { kind: 'supply', x: -1262, z: 300, yaw: 1.05, amber: true }, // at anchor
  { kind: 'supply', x: -1420, z: 560, yaw: 0.9, amber: false }, // at anchor
  { kind: 'tug', x: -1130, z: 420, yaw: 2.2, amber: true }, // at anchor
];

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
/** Tags keep this far (CSS px) from the teaser's text block (closer, they are hidden), and start fading out FADE_ZONE further out. */
const TEASER_GAP = 24;
const FADE_ZONE = 48;
/** Reveal: how far the fronts travel (metres along height + distance from the splash). */
const REVEAL = 1500;

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);

export function createHarbour(ctx: LandmarkContext, data: CityData): Landmark {
  const { shared, tokens } = ctx;
  const root = new Group();

  // ── The city layer (OSM), revealed from the splash. ──
  const city = new CityLayer(ctx, data);
  root.add(city.root);
  const origin = SPLASH.clone();
  city.setReveal(origin, -1, -1.5, -1.5);

  // ── Ships: one mesh, the city's reveal, lifted edges so they read at a distance. ──
  const sb = new Builder();
  const boxes: ShipBox[] = SHIPS.map((s) => addShip(sb, s));
  const shipGeo = sb.geometry();
  const shipMat = withEdges(withReveal(structureMaterial(shared, tokens.stone, { vertical: true, shade: true }), 1), {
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
        // The splash: two rings running out over the water.
        col += mix(uHaze, uAccent, 0.35) * uRingI * (line(d - uRing, 1.6) + 0.5 * line(d - uRing * 0.62, 1.6));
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
          float fade = smoothstep(uR, uR * 0.8, d) * smoothstep(6.0, 30.0, d);
          // Close to the camera the edge would fill the frame: let it fall off.
          float near = smoothstep(50.0, 260.0, length(vW - cameraPosition));
          col += uAccent * uI * fade * near * (0.9 * edge + 0.075 * wedge + rings * (0.05 + 0.45 * wedge));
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

  // ── Acquisition tags: corner brackets and a mono label per ship, in screen space (late layer, unfogged). ──
  const N = SHIPS.length;
  // TRK numbers in the order the ring reaches the ships (nearest first); the last row is MATCH.
  const reach = boxes.map((b) => Math.max(0, Math.hypot(b.centre.x - SPLASH.x, b.centre.z - SPLASH.z) - Math.max(b.half.x, b.half.z)));
  const order = reach.map((r, i) => [r, i] as const).sort((a, b) => a[0] - b[0]);
  const trk = new Array<number>(N);
  order.forEach(([, i], k) => (trk[i] = k + 1));
  const labels = [...SHIPS.map((_, i) => `TRK ${String(trk[i]).padStart(2, '0')}`), 'MATCH'];
  const ROW = 32;
  const atlas = document.createElement('canvas');
  atlas.width = 256;
  atlas.height = ROW * (N + 1);
  const atlasTex = new CanvasTexture(atlas);
  atlasTex.minFilter = atlasTex.magFilter = LinearFilter;
  atlasTex.generateMipmaps = false;
  const labelW = new Float32Array(N + 1);
  const drawAtlas = () => {
    const c = atlas.getContext('2d')!;
    const family = getComputedStyle(document.documentElement).getPropertyValue('--signal-mono').trim() || 'monospace';
    c.clearRect(0, 0, atlas.width, atlas.height);
    c.font = `500 20px ${family}`;
    c.textBaseline = 'middle';
    c.fillStyle = '#fff';
    labels.forEach((t, i) => {
      // Letter-spaced like the HUD's mono labels.
      let x = 2;
      for (const ch of t) {
        c.fillText(ch, x, i * ROW + ROW / 2);
        x += c.measureText(ch).width + 2.6;
      }
      labelW[i] = x;
    });
    tagUniforms.uMatchW.value = labelW[N]!;
    atlasTex.needsUpdate = true;
  };

  const quad = new PlaneGeometry(2, 2);
  const tagGeo = new InstancedBufferGeometry();
  tagGeo.index = quad.index;
  tagGeo.setAttribute('position', quad.getAttribute('position'));
  tagGeo.instanceCount = N;
  const aRect = new InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const aState = new InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const aFx = new InstancedBufferAttribute(new Float32Array(N * 4), 4);
  tagGeo.setAttribute('aRect', aRect);
  tagGeo.setAttribute('aState', aState);
  tagGeo.setAttribute('aFx', aFx);
  const tagUniforms = {
    uRes: shared.uResolution,
    uAccent: shared.uAccent,
    uWire: shared.uWire,
    uDpr: { value: 1 },
    uAtlas: { value: atlasTex },
    uMatchW: { value: 0 },
  };
  drawAtlas();
  document.fonts?.ready.then(drawAtlas).catch(() => {});
  const tagVert = (label: boolean) => /* glsl */ `
    attribute vec4 aRect;   // centre (device px), half size (device px)
    attribute vec4 aState;  // age since lock (s, <0 not locked), age since MATCH (s, <0 not), TRK label width (atlas px), index
    attribute vec4 aFx;     // opacity (the teaser fade), sweep ping (0..1)
    uniform vec2 uRes;
    uniform float uDpr, uMatchW;
    varying vec2 vP;
    varying vec2 vHalf;
    varying vec4 vState;
    varying vec4 vFx;
    varying vec2 vUv;
    void main() {
      vState = aState;
      vFx = aFx;
      if (aState.x < 0.0 || aFx.x < 0.003) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      // The lock: brackets close in from 1.5x over a quarter second; a ping pops them a little.
      float k = 1.0 + 0.5 * exp(-aState.x * 14.0) + 0.1 * aFx.y;
      vec2 hs = aRect.zw * k + 6.0 * uDpr;
      vHalf = hs;
      vec2 px;
      ${
        label
          ? `
      // The label sits on the bracket's top-left corner, above it.
      bool match = aState.y >= 0.0;
      float lw = match ? uMatchW : aState.z;
      float row = match ? ${N}.0 : aState.w;
      vec2 size = vec2(lw, 32.0) * 0.5 * uDpr * 0.55;
      vec2 c = aRect.xy + vec2(-hs.x + size.x, hs.y + size.y + 3.0 * uDpr);
      px = c + position.xy * size;
      vUv = vec2((position.x * 0.5 + 0.5) * lw / 256.0, 1.0 - (row + 0.5 - position.y * 0.5) / ${N + 1}.0);`
          : `
      px = aRect.xy + position.xy * hs;
      vP = position.xy * hs;
      vUv = vec2(0.0);`
      }
      gl_Position = vec4(px / uRes * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const tagColour = /* glsl */ `
    float matched = vState.y >= 0.0 ? smoothstep(0.0, 0.08, vState.y) : 0.0;
    vec3 tint = mix(uWire * 0.62, uAccent * 1.15, matched) * (1.0 + 0.9 * vFx.y);
    float on = smoothstep(0.0, 0.06, vState.x) * vFx.x;
    float blink = matched > 0.0 ? 0.82 + 0.18 * step(0.5, fract(vState.y * 1.6)) * (1.0 - step(2.0, vState.y)) : 1.0;
  `;
  const bracketMat = new ShaderMaterial({
    uniforms: tagUniforms,
    vertexShader: tagVert(false),
    fragmentShader: /* glsl */ `
      uniform vec3 uWire, uAccent;
      uniform float uDpr;
      varying vec2 vP;
      varying vec2 vHalf;
      varying vec4 vState;
      varying vec4 vFx;
      void main() {
        ${tagColour}
        vec2 q = vHalf - abs(vP);      // distance in from each edge (px)
        float len = min(12.0 * uDpr, min(vHalf.x, vHalf.y) * 0.45);
        float w = 1.3 * uDpr;
        float h = step(q.y, w) * step(q.x, len);
        float v = step(q.x, w) * step(q.y, len);
        float a = max(h, v);
        if (a <= 0.0) discard;
        gl_FragColor = vec4(tint * blink, on);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: NormalBlending,
    toneMapped: false,
  });
  const labelMat = new ShaderMaterial({
    uniforms: tagUniforms,
    vertexShader: tagVert(true),
    fragmentShader: /* glsl */ `
      uniform vec3 uWire, uAccent;
      uniform sampler2D uAtlas;
      varying vec4 vState;
      varying vec4 vFx;
      varying vec2 vUv;
      void main() {
        ${tagColour}
        // Types on after the brackets lock, and again as it flips to MATCH.
        float shown = smoothstep(0.12, 0.3, vState.x) * (vState.y >= 0.0 ? smoothstep(0.0, 0.12, vState.y) : 1.0) * vFx.x;
        float a = texture2D(uAtlas, vUv).a * shown;
        if (a < 0.02) discard;
        gl_FragColor = vec4(tint * blink, a);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: NormalBlending,
    toneMapped: false,
  });
  const brackets = late(new Mesh(tagGeo, bracketMat));
  const tagLabels = late(new Mesh(tagGeo, labelMat));
  for (const m of [brackets, tagLabels]) {
    m.frustumCulled = false;
    m.renderOrder = 20;
    root.add(m);
  }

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
  /** Which ships' tags were placed last frame (for the overlap test's grace), and each tag's opacity. */
  const shown = SHIPS.map(() => false);
  const alpha = SHIPS.map(() => 0);
  const corner = new Vector3();
  const m4 = new Matrix4();
  const accent = new Color();
  /** The route's camera at the arrival (the dwell's start), per framing: where the glide from the splash ends. */
  const arrivals = new Map<boolean, CameraShot>();
  const arrivalOf = (portrait: boolean) => {
    let a = arrivals.get(portrait);
    if (!a) arrivals.set(portrait, (a = ctx.shotAt(arrive, portrait)));
    return a;
  };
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
    if (st.splashAt < 0) st.splashAt = f.time;
    return f.time - st.splashAt;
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
        flightCamera(muzzleOf(), progress(span, f.u), startOf(portrait), aspect, cam);
        return;
      }
      flightCamera(muzzleOf(), 1, startOf(portrait), aspect, impact);
      const a = arrivalOf(portrait);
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
      city.update(visible ? f.camera.position : SPLASH, 1700, f.reduced ? 50 : small ? 2.5 : 4);
      // Under reduced motion frames come on demand: ask for more until the city is built.
      if (f.reduced && city.pending()) journey.invalidate();
      // Above the splash cue (wherever the camera is, even far back up the route), every lock is
      // cleared: the chain plays again on the next pass, and after a jump.
      const splashCue = span.splash;
      if (f.u < splashCue) st.splashAt = -1;
      root.visible = visible;
      if (!visible) return;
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
      city.setReveal(origin, -20 + (REVEAL + 20) * draw, -30 + (REVEAL + 30) * scan, -30 + (REVEAL + 30) * fill);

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

      // ── Tags: lock as the ring reaches each ship; brackets around its projected box. ──
      // Brackets never overlap another ship's: where two ships overlap on screen, the amber one
      // (or else the nearer one) keeps its tag and the other's is hidden, recomputed every frame.
      // Nor do they come within TEASER_GAP of the teaser's text: those fade out.
      const cam = f.camera as PerspectiveCamera;
      cam.updateMatrixWorld();
      const res = shared.uResolution.value;
      const dpr = f.pixelRatio;
      tagUniforms.uDpr.value = dpr;
      // Frozen states (reduced motion, ?sweep=) show every lock settled.
      const frozen = !motion || freeze !== undefined;
      const tl = frozen && splashed ? Math.max(t, 6) : t;
      const avoid = journey.avoid;
      /** Whether a tag's box comes within `gap` (CSS px) of the teaser block (device px from the bottom, like the tags). */
      const within = (t: Tag, gap: number) => {
        if (!avoid) return false;
        const g = gap * dpr;
        return t.x0 < avoid.x1 * dpr + g && avoid.x0 * dpr - g < t.x1 && t.y0 < res.y - avoid.y0 * dpr + g && res.y - avoid.y1 * dpr - g < t.y1;
      };
      const cands: Tag[] = [];
      /** Near the teaser: fading out (FADE_ZONE), or hidden outright (TEASER_GAP). */
      const near = SHIPS.map(() => false);
      const touching = SHIPS.map(() => false);
      boxes.forEach((b, i) => {
        const age = splashed && tl >= lockT[i]! ? tl - lockT[i]! : -1;
        const matchAge = SHIPS[i]!.amber && age >= MATCH_DELAY ? age - MATCH_DELAY : -1;
        // The sweep re-pings a locked ship as its edge passes (only passes after the lock).
        let ping = 0;
        if (ts > 0 && swept >= sweepAt[i]!) {
          const since = (MathUtils.euclideanModulo(swept - sweepAt[i]!, Math.PI * 2) / (Math.PI * 2)) * SWEEP_PERIOD;
          if (t - since >= lockT[i]!) ping = frozen ? 0 : Math.exp(-since / 0.35);
        }
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let behind = false;
        m4.makeRotationY(b.yaw).setPosition(b.centre.x, 0, b.centre.z);
        for (let k = 0; k < 8; k++) {
          corner.set(k & 1 ? b.half.x : -b.half.x, k & 2 ? b.half.y : 0, k & 4 ? b.half.z : -b.half.z).applyMatrix4(m4);
          corner.applyMatrix4(cam.matrixWorldInverse);
          if (corner.z > -1) behind = true;
          corner.applyMatrix4(cam.projectionMatrix);
          const x = (corner.x * 0.5 + 0.5) * res.x;
          const y = (corner.y * 0.5 + 0.5) * res.y;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
        const hx = Math.max(6, (maxX - minX) / 2);
        const hy = Math.max(6, (maxY - minY) / 2);
        aRect.setXYZW(i, (minX + maxX) / 2, (minY + maxY) / 2, hx, hy);
        aState.setXYZW(i, -1, matchAge, labelW[i]!, i);
        aFx.setY(i, ping);
        if (behind || age < 0 || f.dwell >= 1) return;
        // The brackets' box and the label's (device px), as the vertex shader places them (at the
        // lock's full 1.5x and the label's wider MATCH width, so nothing grows into the teaser).
        const bx = hx * 1.5 + 6 * dpr;
        const by = hy * 1.5 + 6 * dpr;
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const lw = Math.max(labelW[i]!, SHIPS[i]!.amber ? labelW[N]! : 0);
        const tag = {
          i,
          d: b.centre.distanceTo(cam.position),
          x0: cx - bx,
          x1: Math.max(cx + bx, cx - bx + lw * dpr * 0.55 + 8 * dpr),
          y0: cy - by,
          y1: cy + by + 22 * dpr,
        };
        aState.setX(i, age);
        near[i] = within(tag, TEASER_GAP + FADE_ZONE);
        touching[i] = within(tag, TEASER_GAP);
        cands.push(tag);
      });
      // Amber first, then nearer; a tag that would overlap one already placed is left out. A tag
      // shown last frame gets a few pixels of grace, so one at the edge of an overlap doesn't flicker.
      cands.sort((a, b) => Number(SHIPS[b.i]!.amber) - Number(SHIPS[a.i]!.amber) || a.d - b.d);
      const placed: Tag[] = [];
      for (const c of cands) {
        if (near[c.i]) {
          shown[c.i] = false;
          continue;
        }
        const m = (shown[c.i] ? -3 : 3) * dpr;
        const hit = placed.some((p) => c.x0 - m < p.x1 && p.x0 < c.x1 + m && c.y0 - m < p.y1 && p.y0 < c.y1 + m);
        shown[c.i] = !hit;
        if (!hit) placed.push(c);
      }
      // Each tag fades in and out over 0.15 s (at once under reduced motion); a tag nearing the teaser
      // fades out, one within TEASER_GAP of it or overlapping another is hidden at once.
      const fade = frozen ? 1 : 1 - Math.exp(-f.dt / 0.15);
      for (let i = 0; i < N; i++) {
        const isCand = cands.some((c) => c.i === i);
        if (!isCand) shown[i] = false;
        const goal = shown[i] ? 1 : 0;
        if (!isCand || touching[i] || (!shown[i] && !near[i])) alpha[i] = goal;
        else alpha[i] = alpha[i]! + (goal - alpha[i]!) * fade;
        aFx.setX(i, alpha[i]!);
        const pick = picks.find((p) => p.userData.ship === i);
        if (pick) pick.layers.set(shown[i] && aState.getY(i) >= 0 ? 0 : PICK_OFF);
      }
      aRect.needsUpdate = aState.needsUpdate = aFx.needsUpdate = true;
      // ?debug: each drawn tag's box (CSS px from the top left, as tested above) and opacity, for review.
      if (journey.traceShot) {
        (journey as unknown as { __locks: unknown }).__locks = SHIPS.map((x, i) => ({ trk: trk[i], amber: x.amber, lock: lockT[i], match: x.amber ? lockT[i]! + MATCH_DELAY : null }));
        (journey as unknown as { __tags: unknown }).__tags = cands
          .filter((c) => alpha[c.i]! > 0.005)
          .map((c) => ({ i: c.i, label: aState.getY(c.i) >= 0 ? 'MATCH' : labels[c.i], alpha: alpha[c.i], x0: c.x0 / dpr, x1: c.x1 / dpr, y0: (res.y - c.y1) / dpr, y1: (res.y - c.y0) / dpr }));
      }
    },
    dispose() {
      unlate(brackets);
      unlate(splash.water);
      unlate(splash.mist);
      splash.dispose();
      unlate(tagLabels);
      city.dispose();
      for (const x of [shipGeo, radarGeo, quad, tagGeo, pickGeo]) x.dispose();
      for (const m of [shipMat, radarMat, bracketMat, labelMat, pickMat]) m.dispose();
      atlasTex.dispose();
    },
  };
}

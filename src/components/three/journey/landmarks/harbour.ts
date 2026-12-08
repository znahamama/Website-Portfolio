import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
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
  Points,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import { journey, sweepFromUrl } from '../../../journey/state';
import { structureMaterial } from '../../signal/materials';
import { Builder } from '../build';
import { CityLayer, withReveal, type CityData } from '../city/city';
import { glowMaterial, withEdges } from '../effects';
import { late, unlate } from '../late-pass';
import { addShip, type ShipBox, type ShipSpec } from './ship';
import { HERO_GUN, SPLASH, trajectory } from './shot';
import type { CameraShot, Landmark, LandmarkContext, LandmarkFrame } from './types';

/**
 * Stop 2: St. John's Harbour → NL Public Tender Radar.
 *
 * The shot fired at Queen's Battery comes down in the basin (shot.ts): the camera
 * rides behind the ball down its arc, the ball hits the water (a ring and spray),
 * and the downtown waterfront draws itself in around the splash, out and up:
 * OpenStreetMap buildings, tanks, piers and quays (the city layer, city/city.ts),
 * with generic vessels alongside Harbour Drive's berths and at anchor.
 *
 * Then the radar: the splash ring becomes the first ping and a sweep turns over
 * the harbour. As its leading edge passes each ship, the ship is acquired: mono
 * corner brackets lock onto it. Most lock grey (TRK); three lock amber (MATCH):
 * many public tenders swept, the few eligible ones picked out. The tags are
 * decorative and generic (no data, names or figures); a click on an amber ship
 * opens the chapter, as do the teaser and Enter.
 *
 * Ships: no real vessels. Positions: alongside the OSM berth lines of Harbour Drive
 * (berths 12, 14, 15, 16 and the berth 17 quay; ways 119109773, 119104081,
 * 119104080, 119104083, 1303173647), offset by half a beam into the water, and three
 * at anchor in open water (all checked against the NRCan water mask).
 *
 * Reduced motion: one still frame: the splash ring, the sweep frozen mid-harbour,
 * the ships it has passed already tagged (one of them amber). ?sweep=θ freezes the
 * sweep θ degrees past its start, for review.
 */

/** Ships (local metres). Amber: the eligible ones. */
const SHIPS: (ShipSpec & { amber: boolean })[] = [
  { kind: 'supply', x: -978, z: 68, yaw: -0.4, amber: false }, // berth 17 quay
  { kind: 'supply', x: -1231, z: 93, yaw: -2.63, amber: true }, // berth 16
  { kind: 'tug', x: -1343, z: 161, yaw: 0.635, amber: false }, // berth 15
  { kind: 'supply', x: -1440, z: 262, yaw: 0.864, amber: true }, // berth 14
  { kind: 'tug', x: -1537, z: 442, yaw: -2.41, amber: false }, // berth 12
  { kind: 'supply', x: -1262, z: 300, yaw: 1.05, amber: true }, // at anchor
  { kind: 'supply', x: -1420, z: 560, yaw: 0.9, amber: false }, // at anchor
  { kind: 'tug', x: -1130, z: 420, yaw: 2.2, amber: false }, // at anchor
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
/** The ring's speed (m/s) and the spray's life (s). */
const RING_SPEED = 70;
const SPRAY_N = 140;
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

  // ── The ball (from stop 1's gun) and the splash's spray. ──
  const muzzle = ctx.toWorld(HERO_GUN[0], HERO_GUN[1]).add(new Vector3(0, 1.3, 0));
  /** The shot's direction in plan. */
  const heading = SPLASH.clone().sub(muzzle).setY(0).normalize();
  muzzle.addScaledVector(heading, 2.7);
  const fire = { value: new Color() };
  fire.value.setStyle(getComputedStyle(document.documentElement).getPropertyValue('--signal-fire').trim() || '#ff7a3d');
  const ballGeo = new BufferGeometry();
  ballGeo.setAttribute('position', new BufferAttribute(new Float32Array(6), 3));
  ballGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(2), 1));
  ballGeo.setAttribute('aSize', new BufferAttribute(new Float32Array([-0.9, -4]), 1));
  const ballMat = glowMaterial(fire);
  const ball = new Points(ballGeo, ballMat);
  ball.frustumCulled = false;
  ball.renderOrder = 8;
  root.add(ball);

  let seed = 23;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const spray = Array.from({ length: SPRAY_N }, (_, i) => {
    const column = i < SPRAY_N * 0.45;
    const a = rand() * Math.PI * 2;
    const out = column ? 0.6 + 1.4 * rand() : 5 + 7 * rand();
    return {
      v: new Vector3(Math.cos(a) * out, column ? 16 + 14 * rand() : 6 + 7 * rand(), Math.sin(a) * out),
      r: rand(),
    };
  });
  const sprayGeo = new BufferGeometry();
  sprayGeo.setAttribute('position', new BufferAttribute(new Float32Array(SPRAY_N * 3), 3));
  sprayGeo.setAttribute('aGlow', new BufferAttribute(new Float32Array(SPRAY_N), 1));
  sprayGeo.setAttribute('aSize', new BufferAttribute(new Float32Array(SPRAY_N), 1));
  const sprayColor = { value: tokens.wire.clone() };
  const sprayMat = glowMaterial(sprayColor);
  const sprayPts = new Points(sprayGeo, sprayMat);
  sprayPts.frustumCulled = false;
  sprayPts.renderOrder = 7;
  root.add(sprayPts);

  // ── Acquisition tags: corner brackets and a mono label per ship, in screen space (late layer, unfogged). ──
  const N = SHIPS.length;
  const labels = SHIPS.map((s, i) => (s.amber ? 'MATCH' : `TRK ${String(SHIPS.slice(0, i + 1).filter((x) => !x.amber).length).padStart(2, '0')}`));
  const ROW = 32;
  const atlas = document.createElement('canvas');
  atlas.width = 256;
  atlas.height = ROW * N;
  const atlasTex = new CanvasTexture(atlas);
  atlasTex.minFilter = atlasTex.magFilter = LinearFilter;
  atlasTex.generateMipmaps = false;
  const labelW = new Float32Array(N);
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
    atlasTex.needsUpdate = true;
  };
  drawAtlas();
  document.fonts?.ready.then(drawAtlas).catch(() => {});

  const quad = new PlaneGeometry(2, 2);
  const tagGeo = new InstancedBufferGeometry();
  tagGeo.index = quad.index;
  tagGeo.setAttribute('position', quad.getAttribute('position'));
  tagGeo.instanceCount = N;
  const aRect = new InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const aState = new InstancedBufferAttribute(new Float32Array(N * 4), 4);
  tagGeo.setAttribute('aRect', aRect);
  tagGeo.setAttribute('aState', aState);
  const tagUniforms = {
    uRes: shared.uResolution,
    uAccent: shared.uAccent,
    uWire: shared.uWire,
    uDpr: { value: 1 },
    uAtlas: { value: atlasTex },
    uRows: { value: N },
  };
  const tagVert = (label: boolean) => /* glsl */ `
    attribute vec4 aRect;   // centre (device px), half size (device px)
    attribute vec4 aState;  // age since lock (s, <0 not locked), amber, label width (atlas px), index
    uniform vec2 uRes;
    uniform float uDpr;
    varying vec2 vP;
    varying vec2 vHalf;
    varying vec4 vState;
    varying vec2 vUv;
    void main() {
      vState = aState;
      if (aState.x < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      // The lock: brackets close in from 1.5x over a quarter second.
      float k = 1.0 + 0.5 * exp(-aState.x * 14.0);
      vec2 hs = aRect.zw * k + 6.0 * uDpr;
      vHalf = hs;
      vec2 px;
      ${
        label
          ? `
      // The label sits on the bracket's top-left corner, above it.
      vec2 size = vec2(aState.z, 32.0) * 0.5 * uDpr * 0.55;
      vec2 c = aRect.xy + vec2(-hs.x + size.x, hs.y + size.y + 3.0 * uDpr);
      px = c + position.xy * size;
      vUv = vec2((position.x * 0.5 + 0.5) * aState.z / 256.0, 1.0 - (aState.w + 0.5 - position.y * 0.5) / ${N}.0);`
          : `
      px = aRect.xy + position.xy * hs;
      vP = position.xy * hs;
      vUv = vec2(0.0);`
      }
      gl_Position = vec4(px / uRes * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const tagColour = /* glsl */ `
    vec3 tint = mix(uWire * 0.62, uAccent * 1.15, vState.y);
    float on = smoothstep(0.0, 0.06, vState.x);
    float blink = vState.y > 0.5 ? 0.82 + 0.18 * step(0.5, fract(vState.x * 1.6)) * (1.0 - step(2.0, vState.x)) : 1.0;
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
      varying vec2 vUv;
      void main() {
        ${tagColour}
        // Types on after the brackets lock (a width of 0: left out, it would overlap another).
        float shown = smoothstep(0.12, 0.3, vState.x) * step(1.0, vState.z);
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
  const lockAt = bearing.map((a) => MathUtils.euclideanModulo(SWEEP_A0 - a, Math.PI * 2));
  const st = { splashAt: -1, hover: 0 };
  const v = new Vector3();
  const w = new Vector3();
  const tan = new Vector3();
  const corner = new Vector3();
  const m4 = new Matrix4();
  const up = new Vector3(0, 1, 0);
  const chase = { pos: new Vector3(), target: new Vector3() };
  const accent = new Color();

  const cue = (f: LandmarkFrame, k: string) => {
    const x = f.entry.cues[k];
    if (x === undefined) throw new Error(`harbour: route.ts has no cue '${k}'`);
    return x;
  };
  /** The ball, 0..1 along the arc, from scroll. */
  const ballAt = (f: LandmarkFrame) => {
    const k = MathUtils.clamp((f.u - cue(f, 'follow')) / (cue(f, 'splash') - cue(f, 'follow')), 0, 1);
    return MathUtils.lerp(k, k * k * (3 - 2 * k), 0.35);
  };
  /** Seconds since the splash (frozen under reduced motion and ?sweep=); -1 before it. */
  const sinceSplash = (f: LandmarkFrame) => {
    if (f.u < cue(f, 'splash')) return -1;
    if (freeze !== undefined) return SWEEP_DELAY + (MathUtils.degToRad(freeze) / (Math.PI * 2)) * SWEEP_PERIOD;
    if (f.reduced) return SWEEP_DELAY + (STILL_SWEEP / 360) * SWEEP_PERIOD;
    if (st.splashAt < 0) st.splashAt = f.time;
    return f.time - st.splashAt;
  };

  return {
    root,
    picks,
    camera(f, cam: CameraShot) {
      // Ride behind the ball, down its arc, until it hits the water.
      const wIn = smooth(cue(f, 'follow'), cue(f, 'follow') + 20, f.u);
      const wOut = 1 - smooth(cue(f, 'splash') - 6, cue(f, 'splash') + 30, f.u);
      const wc = wIn * wOut;
      if (wc <= 0) return;
      const portrait = (f.camera as PerspectiveCamera).aspect < 0.9;
      const s = Math.min(ballAt(f), 1);
      trajectory(muzzle, s, v);
      // Behind and above the ball in plan (not along its tangent, which turns steeply down):
      // the harbour and its horizon stay in the frame, and the splash happens just ahead.
      chase.pos.copy(v).addScaledVector(heading, portrait ? -85 : -70).addScaledVector(up, portrait ? 28 : 22);
      chase.target.copy(v).addScaledVector(heading, 90).addScaledVector(up, -30);
      cam.pos.lerp(chase.pos, wc);
      cam.target.lerp(chase.target, wc);
      cam.fov = MathUtils.lerp(cam.fov, portrait ? 52 : 46, wc);
    },
    update(f) {
      const visible = f.u >= f.entry.start - 1 || f.dwell > 0;
      // Build the city near the splash ahead of time (a few ms a frame), then near the camera.
      city.update(visible ? f.camera.position : SPLASH, 1700, f.reduced ? 50 : 4);
      // Under reduced motion frames come on demand: ask for more until the city is built.
      if (f.reduced && city.pending()) journey.invalidate();
      root.visible = visible;
      if (!visible) return;
      const motion = !f.reduced;
      const splashCue = cue(f, 'splash');
      if (f.u < splashCue - 4) st.splashAt = -1;
      const t = sinceSplash(f);
      const splashed = t >= 0;

      // ── Reveal: wire races out from the splash, then the scan and the solid follow. ──
      const settle = cue(f, 'settle');
      const after = f.dwell > 0 || f.u >= settle + 40;
      const draw = after ? 1 : smooth(splashCue - 2, splashCue + 70, f.u);
      const scan = after ? 1 : smooth(splashCue + 8, settle, f.u);
      const fill = after ? 1 : smooth(splashCue + 20, settle + 30, f.u);
      city.setReveal(origin, -20 + (REVEAL + 20) * draw, -30 + (REVEAL + 30) * scan, -30 + (REVEAL + 30) * fill);

      // Hover (an amber ship): the ships' wire takes the accent.
      st.hover += ((f.hovered ? 1 : 0) - st.hover) * (f.reduced ? 1 : 1 - Math.exp(-f.dt * 8));
      accent.copy(shared.uAccent.value);
      shipWire.value.copy(tokens.wire).lerp(accent, st.hover * 0.8);

      // ── Ball. ──
      const s = ballAt(f);
      const bp = ballGeo.getAttribute('position') as BufferAttribute;
      const bg = ballGeo.getAttribute('aGlow') as BufferAttribute;
      const flying = f.u >= cue(f, 'follow') && s < 1 && !splashed;
      ball.visible = flying;
      if (flying) {
        trajectory(muzzle, s, v);
        v.toArray(bp.array, 0);
        v.toArray(bp.array, 3);
        bg.setX(0, 7);
        bg.setX(1, 0.8);
        bp.needsUpdate = bg.needsUpdate = true;
      }

      // ── Splash: rings out over the water, spray up and back down. ──
      // Under reduced motion: the rings held well out, faint, and no spray.
      const ringT = motion || freeze !== undefined ? t : 2.6;
      radarMat.uniforms.uRing!.value = splashed ? Math.min(RADAR_R, 3 + RING_SPEED * ringT) : 0;
      radarMat.uniforms.uRingI!.value = splashed ? 1.6 * Math.exp(-ringT * 0.45) * smooth(0, 0.08, ringT) : 0;
      const sp = sprayGeo.getAttribute('position') as BufferAttribute;
      const sg = sprayGeo.getAttribute('aGlow') as BufferAttribute;
      const ss = sprayGeo.getAttribute('aSize') as BufferAttribute;
      const sprayT = motion ? t : 0.45;
      sprayPts.visible = splashed && sprayT < 3.2 && (motion || freeze !== undefined);
      if (sprayPts.visible) {
        for (let i = 0; i < SPRAY_N; i++) {
          const d = spray[i]!;
          const tt = Math.max(0, sprayT - d.r * 0.08);
          v.set(SPLASH.x + d.v.x * tt, Math.max(0, d.v.y * tt - 4.9 * tt * tt), SPLASH.z + d.v.z * tt);
          v.toArray(sp.array, i * 3);
          const life = MathUtils.clamp(1 - tt / (1.6 + 1.4 * d.r), 0, 1) * (v.y > 0 || tt < 0.05 ? 1 : 0);
          sg.setX(i, 2.4 * life * life * (0.6 + 0.4 * d.r));
          ss.setX(i, -(0.9 + 1.4 * d.r));
        }
        sp.needsUpdate = sg.needsUpdate = ss.needsUpdate = true;
      }

      // ── Sweep. ──
      const ts = t - SWEEP_DELAY;
      const swept = ts > 0 ? (ts / SWEEP_PERIOD) * Math.PI * 2 : 0;
      radarMat.uniforms.uSwept!.value = swept;
      radarMat.uniforms.uAngle!.value = SWEEP_A0 - swept;
      radarMat.uniforms.uI!.value = ts > 0 ? (motion ? smooth(0, 0.5, ts) : 1) : 0;

      // ── Tags: lock when the sweep's edge passes; brackets around each ship's projected box. ──
      const cam = f.camera as PerspectiveCamera;
      cam.updateMatrixWorld();
      const res = shared.uResolution.value;
      tagUniforms.uDpr.value = f.pixelRatio;
      const labelBoxes: { x0: number; x1: number; y0: number; y1: number; i: number }[] = [];
      boxes.forEach((b, i) => {
        const lockS = ts > 0 && swept >= lockAt[i]! ? ts - (lockAt[i]! / (Math.PI * 2)) * SWEEP_PERIOD : -1;
        // Frozen states show locks as settled.
        const age = lockS < 0 ? -1 : motion && freeze === undefined ? lockS : 3;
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
        const show = !behind && age >= 0 && f.dwell < 1;
        aRect.setXYZW(i, (minX + maxX) / 2, (minY + maxY) / 2, Math.max(6, (maxX - minX) / 2), Math.max(6, (maxY - minY) / 2));
        aState.setXYZW(i, show ? age : -1, SHIPS[i]!.amber ? 1 : 0, labelW[i]!, i);
        if (show) {
          // The label's box (device px), as the vertex shader places it.
          const hx = Math.max(6, (maxX - minX) / 2) + 6 * f.pixelRatio;
          const hy = Math.max(6, (maxY - minY) / 2) + 6 * f.pixelRatio;
          const x0 = (minX + maxX) / 2 - hx;
          const y0 = (minY + maxY) / 2 + hy;
          labelBoxes.push({ x0, x1: x0 + labelW[i]! * f.pixelRatio * 0.55 + 8 * f.pixelRatio, y0, y1: y0 + 22 * f.pixelRatio, i });
        }
        const pick = picks.find((p) => p.userData.ship === i);
        if (pick) pick.layers.set(show ? 0 : PICK_OFF);
      });
      // Labels never overlap: amber ones first, then nearer ships; a label that would collide is left out.
      labelBoxes.sort((a, b) => Number(SHIPS[b.i]!.amber) - Number(SHIPS[a.i]!.amber) || boxes[a.i]!.centre.distanceTo(f.camera.position) - boxes[b.i]!.centre.distanceTo(f.camera.position));
      const placed: typeof labelBoxes = [];
      for (const l of labelBoxes) {
        if (placed.some((p) => l.x0 < p.x1 && p.x0 < l.x1 && l.y0 < p.y1 && p.y0 < l.y1)) aState.setZ(l.i, 0);
        else placed.push(l);
      }
      aRect.needsUpdate = aState.needsUpdate = true;

      for (const m of [ballMat, sprayMat]) {
        m.uniforms.uPixelRatio!.value = f.pixelRatio;
        m.uniforms.uHeight!.value = (f.camera as { userData: { height?: number } }).userData.height ?? 900;
      }
    },
    dispose() {
      unlate(brackets);
      unlate(tagLabels);
      city.dispose();
      for (const x of [shipGeo, radarGeo, ballGeo, sprayGeo, quad, tagGeo, pickGeo]) x.dispose();
      for (const m of [shipMat, radarMat, ballMat, sprayMat, bracketMat, labelMat, pickMat]) m.dispose();
      atlasTex.dispose();
    },
  };
}

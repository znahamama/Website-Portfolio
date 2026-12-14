import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  BufferAttribute,
  BufferGeometry,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import { LOOP, TRANSMIT } from '../../../../journey/route';
import { journey } from '../../../journey/state';
import { buildTower, TOWER_ROTATION_Y } from '../../signal/tower';
import { late, unlate } from '../late-pass';
import { applyGrade, bindGrade, GRADE, MORNING_BEARING, sunBearing, sunDir } from '../sky-grade';
import { createLoopOrbit, type OrbitPose } from './loop-orbit';
import type { Landmark, LandmarkContext } from './types';

/**
 * Cabot Tower, stop 6 (route.ts TRANSMIT): the morning, and TRANSMITTING. The tower itself is stop 0's (cabot-tower.ts,
 * always loaded); this module drives the light and adds what the morning brings:
 *  - the grade (sky-grade.ts): the morning's weight and the sun's elevation, by scroll (TRANSMIT.day, TRANSMIT.sun). The
 *    light's elevation never drops under the dawn's (3°), so the approved dawn under the deck is unchanged;
 *  - the sun: a soft white core in nested warm falloffs (as the dawn's from orbit: no hard disc), depth-tested on the late
 *    layer so the sea and the hill hide it until it clears them, dimmed and reddened near the horizon;
 *  - its glitter path on the sea: where the water's ripples can tilt a facet to mirror the sun (an analytic slope
 *    spread, so it holds at any distance), sparkling near the camera;
 *  - TRANSMITTING (from `transmit`): the opening's RECEIVING reversed, its shader run outwards (same line weight,
 *    colour and rhythm): pulses leave the mast top, (( · )), and the arcs roll out over the sea from the foot of the
 *    hill, through the Narrows' mouth and behind the tower (a wider sector than the opening's, so both shots have
 *    them), brighter by the morning's weight. Reduced motion: a still frame of them.
 * And the loop (J4d step B, route.ts LOOP): the camera's orbit round the tower to the opening frame (loop-orbit.ts, the
 * rig below); the time-lapse over it: the sun swings round the south to the December sunset's bearing and sets where the
 * orbit looks at it (behind Signal Hill, seen from the sea), the morning goes, the dawn's palette carries the dusk and
 * goes (night-sky.ts, GRADE.night), the clouds clear (GRADE.clear), the stars come in; TRANSMITTING fades; the stars go
 * again with the un-build, so the opening frame has none. Reduced motion: the same, by scroll; the stars still.
 */
const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
/** The dawn light's elevation (sky-grade.ts DAWN, as approved): the morning's light starts there. */
const DAWN_EL = 3;
/** The morning sun's bearing (sky-grade.ts MORNING_BEARING): the loop's time-lapse starts from it. */
const TRANSMIT_MORNING = MORNING_BEARING;
/** The Morse S: three onsets `DOT` s apart, the cycle `CYCLE` s (the opening's arcs). */
const DOT = 0.64;
const CYCLE = 2.56;
/**
 * The arcs' sector, centred on TRANSMIT.out, TRANSMIT.half each side: out through the Narrows' mouth in the wide shot
 * and over the open sea behind the tower once the camera has pushed in (the opening's sector, towards Cornwall, lies
 * behind the hill from the harbour side). As the shader's angle: from east, counter-clockwise (north = −z).
 */
const OUT_ANGLE = MathUtils.degToRad(90 - TRANSMIT.out);
const OUT_HALF = MathUtils.degToRad(TRANSMIT.half);
/** The pulses leaving the mast: speed (m/s); they fade in by 5 m and out over 24–40 m from the mast top (about two
 * towers' heights: a radio sign over the tower, never a bubble round it). */
const MAST_SPEED = 20;
/** The sea arcs' speed (m/s): faster than the opening's 520, so within the same 2.56 s rhythm the fronts roll out
 * past the Narrows' mouth over the open sea the harbour side can see (the near sea lies behind the hill). */
const SEA_SPEED = 1300;

// The pulses leaving the mast top: the same arcs (the opening's edge, tail, Morse S and envelope, in pixels), drawn on
// a plane facing the camera, as a pair of sectors either side of the mast, (( · )): a horizontal disc at the mast's
// height is seen edge-on from the harbour and collapses into streaks.
const MAST_VS = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const MAST_FS = /* glsl */ `
  uniform vec3 uAccent;
  uniform float uStrength, uPhase;
  varying vec2 vP;
  void main() {
    float r = length(vP);
    float ang = atan(abs(vP.y), abs(vP.x));
    float cone = 1.0 - smoothstep(0.42, 0.72, ang);
    float px = max(fwidth(r), 1e-3);
    float sum = 0.0;
    for (int i = 0; i < 3; i++) {
      float age = mod(uPhase - float(i) * ${DOT.toFixed(2)} + ${CYCLE.toFixed(2)}, ${CYCLE.toFixed(2)});
      float behind = age * ${MAST_SPEED.toFixed(1)} - r;
      float w = behind > 0.0 ? 1.3 * px : 0.6 * px;
      float edge = exp(-(behind * behind) / (w * w));
      float tail = behind > 0.0 ? 0.22 * exp(-behind / (14.0 * px)) : 0.0;
      float envelope = smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(1.5, 2.4, age));
      sum += (edge + tail) * envelope;
    }
    float reach = smoothstep(2.0, 5.0, r) * (1.0 - smoothstep(24.0, 40.0, r));
    gl_FragColor = vec4(uAccent * (sum * cone * reach * uStrength * 0.6), 1.0);
  }`;

const SUN_VS = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
// The quad spans ±SPAN° about the sun's centre. The low morning sun (review 2026-12-14: the brightest thing in the
// frame): a small, crisp warm-white disc (the real sun's 0.27°), a tight bright yellow-gold glow round it (its glare)
// and a faint wide one. Near the horizon it warms a little (uLow:
// 0 high, 1 at the horizon); it is never dimmed into the sky.
const SUN_FS = /* glsl */ `
  uniform float uI, uLow, uSpan;
  varying vec2 vUv;
  void main() {
    float ang = length(vUv) * uSpan * 0.0174533; // radians from the centre
    const float R = 0.0047; // the disc's angular radius (rad)
    // The disc covers the sky (premultiplied alpha), crisp and antialiased, a warm white a little past 1 (with green and
    // blue together); its glare is
    // drawn here, a tight bright yellow-gold glow and a softer wider one, not left to the bloom. Nothing else of it passes 1
    // in green or blue: the bloom blends by screen (base + b − base·b), which darkens a channel past 1 and inverts
    // once the bloom itself passes 1, so a hotter core came out with a lilac or pink ring round it and a bluish rim
    // inside it, and the neutral tone mapping turns warm colours past 1 salmon.
    float core = (1.0 - smoothstep(0.86 * R, 1.1 * R, ang)) * uI;
    vec3 hot = mix(vec3(1.0, 0.97, 0.88), vec3(1.0, 0.94, 0.8), uLow) * 1.2;
    float o = max(ang - R, 0.0);
    vec3 glow = (vec3(1.0, 0.84, 0.5) * 0.62 * exp(-o / 0.004)
      + vec3(1.0, 0.74, 0.4) * 0.24 * exp(-o / 0.018)
      + vec3(1.0, 0.66, 0.34) * 0.1 * exp(-o / 0.08)) * uI;
    float edge = 1.0 - smoothstep(0.82, 1.0, length(vUv));
    gl_FragColor = vec4((glow * (1.0 - core) + hot * core) * edge, core * edge);
  }`;

// The morning sea far out (review 2026-12-14: in the pushed-in frame the distant water read as a flat orange band, the
// lab's water flattening its ripples past 2.5 km into a mirror of the sky's gold, and the arcs on it read as a second
// horizon). Drawn over the lab's water from ~0.4 km out (late layer: after the harbour fog, so the sea itself is barely
// hazed while the hill keeps its aerial perspective) and, past the far plane, by a full-screen fill that meets each
// ray with the sea's plane, so the sea runs to a crisp horizon. A fresnel reflection of the sky's gradient, darker than
// the sky, brightest just under the horizon and deepening and cooling towards the camera; ripples whose octaves fade
// only as they shrink under a pixel (the long ones survive at distance); sparkle that twinkles along the sun's path.
// Nothing past 1 in green or blue (the bloom's screen blend and the tone mapping turn that pink).
const SEA_COMMON = /* glsl */ `
  uniform vec3 uHaze, uFog, uInk, uLightDir, uSun, uDeep;
  uniform float uAmt, uT;
  float sh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float sn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(sh(i), sh(i + vec2(1, 0)), u.x), mix(sh(i + vec2(0, 1)), sh(i + vec2(1, 1)), u.x), u.y);
  }
  vec3 skyC(vec3 d) {
    float h = d.y;
    vec3 c = mix(uHaze, uFog, smoothstep(0.0, 0.2, h));
    c = mix(c, uInk, smoothstep(0.1, 0.7, h));
    float s = max(dot(d, uLightDir), 0.0);
    return c + uHaze * (0.22 * pow(s, 5.0) + 0.18 * pow(s, 48.0));
  }
  // One octave's slope (wavelength lam, metres), faded out as it shrinks under the pixel's footprint fp.
  float fadeW(float lam, float fp) { return 1.0 - smoothstep(0.12, 0.45, fp / lam); }
  vec2 oct(vec2 p, float lam, float fp, vec2 drift) {
    float w = fadeW(lam, fp);
    if (w <= 0.0) return vec2(0.0);
    vec2 q = p / lam + drift;
    float e = 0.25;
    return w * vec2(sn(q + vec2(e, 0.0)) - sn(q - vec2(e, 0.0)), sn(q + vec2(0.0, e)) - sn(q - vec2(0.0, e))) / (2.0 * e);
  }
  vec4 sea(vec3 wp, vec3 V, float dist) {
    float fp = max(length(fwidth(wp.xz)), 0.01);
    vec2 sl = oct(wp.xz, 7.0, fp, vec2(uT * 0.11, uT * 0.05)) * 0.05
            + oct(wp.xz, 34.0, fp, vec2(-uT * 0.03, uT * 0.04)) * 0.06
            + oct(wp.xz, 160.0, fp, vec2(uT * 0.008, -uT * 0.006)) * 0.07
            + oct(wp.xz, 700.0, fp, vec2(-uT * 0.002, 0.0)) * 0.06;
    vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    // The octaves too small to see still roughen the sea: their lost slope keeps the reflection from going to a
    // flat mirror of the horizon's gold far out (that was a bright band under the horizon, a step from the ripples).
    float lost = (1.0 - fadeW(7.0, fp)) * 0.05 + (1.0 - fadeW(34.0, fp)) * 0.06
               + (1.0 - fadeW(160.0, fp)) * 0.07 + (1.0 - fadeW(700.0, fp)) * 0.06;
    float F = 0.02 + 0.98 * pow(1.0 - clamp(max(dot(N, V), 0.42 * lost), 0.0, 1.0), 5.0);
    vec3 col = mix(uDeep, skyC(R) * 0.6, F);
    // The sun's path: smooth far out (past the glitter sheet's reach), and sparkle everywhere along it: cells sized
    // to the footprint (two sizes blended), each flashing on its own clock.
    vec3 H = normalize(V + uSun);
    float c2 = max(H.y * H.y, 1e-4);
    float tan2 = (1.0 - c2) / c2;
    float path = exp(-tan2 / 0.02);
    float wide = exp(-tan2 / 0.06);
    float l = log2(max(1.5, 2.5 * fp));
    float c0 = exp2(floor(l));
    float tw = 0.0;
    for (int k = 0; k < 2; k++) {
      float c = c0 * (k == 0 ? 1.0 : 2.0);
      vec2 cell = floor(wp.xz / c);
      float ph = sh(cell + 7.3);
      float on = step(0.9, sh(cell + floor(uT * 5.0 + ph * 5.0)));
      tw += on * (k == 0 ? 1.0 - fract(l) : fract(l));
    }
    vec3 sunC = vec3(1.0, 0.86, 0.6);
    col += sunC * (path * 0.28 * smoothstep(9000.0, 16000.0, dist) + tw * wide * 0.55 * (0.4 + 0.6 * F));
    // A little air over the far sea (the sea's own; the harbour fog is not on it).
    col = mix(col, skyC(vec3(-V.x, 0.0, -V.z)) * 0.8, 0.1 * smoothstep(3000.0, 60000.0, dist));
    float a = uAmt * smoothstep(350.0, 1200.0, dist);
    return vec4(min(col, vec3(0.97)) * a, a);
  }`;
const SEA_SHEET_VS = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const SEA_SHEET_FS = /* glsl */ `
  ${SEA_COMMON}
  varying vec3 vW;
  void main() {
    vec3 v = cameraPosition - vec3(vW.x, 0.0, vW.z);
    float dist = length(v);
    gl_FragColor = sea(vec3(vW.x, 0.0, vW.z), v / dist, dist);
  }`;
// The fill: at the far depth, so anything drawn (land, the sheet, the lab's water) hides it; it shows only where the
// frame is empty below the horizon (past the far plane).
const SEA_FILL_VS = /* glsl */ `
  uniform mat4 uInvProj, uCamWorld;
  varying vec3 vRay;
  void main() {
    vec4 p = uInvProj * vec4(position.xy, 1.0, 1.0);
    vRay = (uCamWorld * vec4(p.xyz / p.w, 0.0)).xyz;
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }`;
const SEA_FILL_FS = /* glsl */ `
  ${SEA_COMMON}
  varying vec3 vRay;
  void main() {
    vec3 d = normalize(vRay);
    if (d.y > -1e-5 || cameraPosition.y <= 0.0) discard;
    float t = min(-cameraPosition.y / d.y, 4.0e5);
    vec3 wp = cameraPosition + d * t;
    gl_FragColor = sea(vec3(wp.x, 0.0, wp.z), -d, t);
  }`;

// The arcs over the sea: the opening's wave material run outwards (rolling out from the shore to the horizon).
const ARC_VS = /* glsl */ `
  varying vec2 vXZ;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vXZ = w.xz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const ARC_FS = /* glsl */ `
  uniform vec3 uAccent;
  uniform vec2 uCentre;
  uniform float uStrength, uPhase, uBearing, uHalf;
  // Where the fronts start (m from the centre), and where they fade in and out. The opening's shader, run outwards.
  uniform float uR0;
  uniform vec4 uReach;
  varying vec2 vXZ;
  uniform float uSpeed;
  void main() {
    vec2 d = vXZ - uCentre;
    float r = length(d);
    float a = abs(atan(-d.y, d.x) - uBearing);
    float cone = 1.0 - smoothstep(0.25 * uHalf, uHalf, a);
    float px = max(fwidth(r), 0.25);
    float sum = 0.0;
    for (int i = 0; i < 3; i++) {
      float age = mod(uPhase - float(i) * ${DOT.toFixed(2)} + ${CYCLE.toFixed(2)}, ${CYCLE.toFixed(2)});
      // Out from the hill towards the horizon (Poldhu): the tail trails behind, towards the shore.
      float behind = (uR0 + age * uSpeed) - r; // > 0 behind the front (nearer the shore)
      float w = behind > 0.0 ? 1.3 * px : 0.6 * px;
      float edge = exp(-(behind * behind) / (w * w));
      float tail = behind > 0.0 ? 0.22 * exp(-behind / (14.0 * px)) : 0.0;
      float envelope = smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(1.5, 2.4, age));
      sum += (edge + tail) * envelope;
    }
    float reach = smoothstep(uReach.x, uReach.y, r) * (1.0 - smoothstep(uReach.z, uReach.w, r));
    // On the water, not on the horizon (review 2026-12-14): a front lying flat on the sea far off is a straight bright
    // line, which read as a second horizon. They fade out with the distance from the eye, and break up along their
    // length as light on the ripples does.
    float camD = length(vXZ - cameraPosition.xz);
    float near = 1.0 - smoothstep(1600.0, 3000.0, camD);
    vec2 q = vXZ / 22.0 + vec2(uPhase * 0.7, 0.0);
    vec2 iq = floor(q), fq = fract(q);
    vec2 uq = fq * fq * (3.0 - 2.0 * fq);
    float h00 = fract(sin(dot(iq, vec2(127.1, 311.7))) * 43758.5453);
    float h10 = fract(sin(dot(iq + vec2(1, 0), vec2(127.1, 311.7))) * 43758.5453);
    float h01 = fract(sin(dot(iq + vec2(0, 1), vec2(127.1, 311.7))) * 43758.5453);
    float h11 = fract(sin(dot(iq + vec2(1, 1), vec2(127.1, 311.7))) * 43758.5453);
    float rip = mix(mix(h00, h10, uq.x), mix(h01, h11, uq.x), uq.y);
    float broken = 0.45 + 0.75 * smoothstep(0.25, 0.75, rip);
    gl_FragColor = vec4(uAccent * (sum * cone * reach * near * broken * uStrength * 0.6), 1.0);
  }`;

// The glitter path: the sun mirrored by the ripples. A facet mirrors the sun where its normal is the half vector H;
// with the slopes spread about vertical (Cox–Munk, σ² = uSlope), the share that does is exp(−tan²θ_H / σ²). Near the
// camera it breaks into sparkles (moving noise), far off it is the smooth path.
const GLITTER_VS = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const GLITTER_FS = /* glsl */ `
  uniform vec3 uSun;
  uniform float uI, uT, uSlope;
  varying vec3 vW;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  void main() {
    vec3 toCam = cameraPosition - vW;
    float dist = length(toCam);
    vec3 V = toCam / dist;
    vec3 H = normalize(V + uSun);
    float c2 = max(H.y * H.y, 1e-4);
    float path = exp(-((1.0 - c2) / c2) / uSlope);
    // (Brighter towards grazing, as the sea's Fresnel; out at the horizon's haze.)
    float fres = 0.25 + 0.75 * pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
    float far = 1.0 - smoothstep(6000.0, 14000.0, dist);
    vec2 q = vW.xz * 0.22 + vec2(uT * 0.6, uT * 0.25);
    float n = vnoise(q) * 0.6 + vnoise(q * 2.7 - uT * 0.4) * 0.4;
    float sparkle = mix(1.0, 0.35 + 2.6 * smoothstep(0.55, 0.85, n), 1.0 - smoothstep(300.0, 1800.0, dist));
    vec3 c = vec3(1.0, 0.9, 0.74) * path * fres * far * sparkle * uI;
    // (Screen-blended: never past 1 over the bright sea near the horizon, where an added glow tone-mapped pink.)
    gl_FragColor = vec4(min(c, vec3(0.9)), 1.0);
  }`;

// The stars (the loop's night): points on a sphere round the camera, depth-tested on the late layer so the hills hide
// them; fading into the haze towards the horizon; a slow twinkle (none under reduced motion). Never past 0.85 (a warm
// white past 1 tone-maps pink).
const STAR_VS = /* glsl */ `
  attribute float aSize;
  attribute float aSeed;
  uniform float uPx, uT, uI;
  varying float vA;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    vec3 d = normalize(position);
    float tw = 0.75 + 0.25 * sin(uT * (0.7 + 1.9 * aSeed) + aSeed * 40.0);
    vA = uI * smoothstep(0.03, 0.22, d.y) * (0.3 + 0.7 * aSeed * aSeed) * tw;
    gl_PointSize = aSize * uPx;
  }`;
const STAR_FS = /* glsl */ `
  varying float vA;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c) * 2.0;
    float a = vA * (1.0 - smoothstep(0.2, 1.0, r));
    if (a <= 0.002) discard;
    gl_FragColor = vec4(vec3(0.86, 0.88, 0.92) * a, 1.0);
  }`;
const STARS = 2600;
const STAR_R = 14000;

export function createTransmit(ctx: LandmarkContext): Landmark {
  const { shared, anchor, timeline } = ctx;
  const te = timeline.entries.find((x) => x.entry.id === 'contact')!;
  const at = (vh: number) => te.start + vh;
  bindGrade(shared, ctx.tokens, ctx.stage, ctx.terrain.water, ctx.lights);

  const tower = buildTower();
  const origin = new Vector3(anchor.x, anchor.y, anchor.z);
  const mastTop = tower.mastTop.clone().applyAxisAngle(new Vector3(0, 1, 0), TOWER_ROTATION_Y).add(origin);
  tower.body.dispose();

  const root = new Group();

  // ── The sun ──
  const SPAN = 14;
  const SUN_DIST = 15000;
  const sunGeo = new PlaneGeometry(2, 2);
  const sunMat = new ShaderMaterial({
    uniforms: { uI: { value: 0 }, uLow: { value: 1 }, uSpan: { value: SPAN } },
    vertexShader: SUN_VS,
    fragmentShader: SUN_FS,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    toneMapped: false,
  });
  const sun = late(new Mesh(sunGeo, sunMat));
  sun.frustumCulled = false;
  sun.scale.setScalar(SUN_DIST * Math.tan(MathUtils.degToRad(SPAN)));
  root.add(sun);

  // ── The glitter path: a sheet just over the sea round the camera (the land hides it where it stands) ──
  const glitterGeo = new PlaneGeometry(36000, 36000);
  glitterGeo.rotateX(-Math.PI / 2);
  const glitterMat = new ShaderMaterial({
    uniforms: { uSun: { value: new Vector3() }, uI: { value: 0 }, uT: { value: 0 }, uSlope: { value: 0.02 } },
    vertexShader: GLITTER_VS,
    fragmentShader: GLITTER_FS,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcColorFactor,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
  });
  const glitter = late(new Mesh(glitterGeo, glitterMat));
  glitter.frustumCulled = false;
  root.add(glitter);

  // ── The morning sea far out: a sheet over the lab's water, and the fill past the far plane ──
  const seaUniforms = {
    uHaze: shared.uHaze,
    uFog: shared.uFog,
    uInk: shared.uInk,
    uLightDir: shared.uLightDir,
    uSun: { value: new Vector3() },
    uDeep: { value: new Color(0.028, 0.05, 0.085) },
    uAmt: { value: 0 },
    uT: { value: 0 },
  };
  const seaBlend = {
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    toneMapped: false,
  } as const;
  // (Past the far plane on every side: the far plane clips it, and the fill takes over exactly there.)
  const seaSheetGeo = new PlaneGeometry(90000, 90000, 1, 1);
  seaSheetGeo.rotateX(-Math.PI / 2);
  const seaSheetMat = new ShaderMaterial({
    uniforms: seaUniforms,
    vertexShader: SEA_SHEET_VS,
    fragmentShader: SEA_SHEET_FS,
    ...seaBlend,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const seaSheet = late(new Mesh(seaSheetGeo, seaSheetMat));
  seaSheet.frustumCulled = false;
  seaSheet.renderOrder = -2;
  root.add(seaSheet);
  const seaFillGeo = new PlaneGeometry(2, 2);
  const seaFillMat = new ShaderMaterial({
    uniforms: { ...seaUniforms, uInvProj: { value: new Matrix4() }, uCamWorld: { value: new Matrix4() } },
    vertexShader: SEA_FILL_VS,
    fragmentShader: SEA_FILL_FS,
    ...seaBlend,
  });
  const seaFill = late(new Mesh(seaFillGeo, seaFillMat));
  seaFill.frustumCulled = false;
  seaFill.renderOrder = -3;
  root.add(seaFill);
  glitter.renderOrder = -1;

  // ── TRANSMITTING: the opening's arcs, run outwards over the sea from the foot of the hill ──
  const arcMat = (r0: number, reach: [number, number, number, number]) =>
    new ShaderMaterial({
      uniforms: {
        uAccent: shared.uAccent,
        uStrength: { value: 0 },
        uPhase: { value: 0 },
        uCentre: { value: new Vector2(mastTop.x, mastTop.z) },
        uBearing: { value: OUT_ANGLE },
        uHalf: { value: OUT_HALF },
        uR0: { value: r0 },
        uSpeed: { value: SEA_SPEED },
        uReach: { value: new Vector4(...reach) },
      },
      vertexShader: ARC_VS,
      fragmentShader: ARC_FS,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: DoubleSide,
      toneMapped: false,
    });
  // (Further than the opening's, on the late layer: after the harbour's fog, which would dim them to nothing over
  // the bright morning sea; depth-tested, so the hill still hides them.)
  const seaGeo = new CircleGeometry(4400, 160, OUT_ANGLE - OUT_HALF, 2 * OUT_HALF);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMat = arcMat(300, [300, 650, 3400, 4400]);
  const seaArcs = late(new Mesh(seaGeo, seaMat));
  seaArcs.position.set(mastTop.x, 1.5, mastTop.z);
  seaArcs.frustumCulled = false;
  root.add(seaArcs);
  // The pulses leaving the mast top.
  const mastGeo = new PlaneGeometry(90, 90);
  const mastMat = new ShaderMaterial({
    uniforms: { uAccent: shared.uAccent, uStrength: { value: 0 }, uPhase: { value: 0 } },
    vertexShader: MAST_VS,
    fragmentShader: MAST_FS,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const mastArcs = late(new Mesh(mastGeo, mastMat));
  mastArcs.position.copy(mastTop);
  mastArcs.frustumCulled = false;
  root.add(mastArcs);

  // ── The loop's stars ──
  const starGeo = new BufferGeometry();
  {
    const pos = new Float32Array(STARS * 3);
    const size = new Float32Array(STARS);
    const seed = new Float32Array(STARS);
    // (A fixed sky: the same stars every visit.)
    let h = 1234567;
    const rnd = () => ((h = (Math.imul(h, 1103515245) + 12345) >>> 0) / 4294967296);
    for (let i = 0; i < STARS; i++) {
      const y = rnd() ** 0.8;
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(a) * r * STAR_R, y * STAR_R, Math.sin(a) * r * STAR_R], i * 3);
      const k = rnd();
      size[i] = 1.6 + 2.2 * k * k * k;
      seed[i] = rnd();
    }
    starGeo.setAttribute('position', new BufferAttribute(pos, 3));
    starGeo.setAttribute('aSize', new BufferAttribute(size, 1));
    starGeo.setAttribute('aSeed', new BufferAttribute(seed, 1));
  }
  const starMat = new ShaderMaterial({
    uniforms: { uPx: { value: 1 }, uT: { value: 0 }, uI: { value: 0 } },
    vertexShader: STAR_VS,
    fragmentShader: STAR_FS,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  const stars = late(new Points(starGeo, starMat));
  stars.frustumCulled = false;
  stars.renderOrder = -4;
  root.add(stars);

  // ── The loop's orbit (loop-orbit.ts), solved per framing from the route's own poses: the contact view where the loop
  // begins, the opening frame where it ends (and the opening's first move, so the camera carries on through the wrap). ──
  const lp = timeline.loop;
  const towerTop = new Vector3(anchor.x, anchor.y + 15, anchor.z);
  const orbits = new Map<string, { at: (t: number, out: OrbitPose) => OrbitPose; setAt: number }>();
  const pose: OrbitPose = { pos: new Vector3(), target: new Vector3(), fov: 30 };
  const orbitFor = (portrait: boolean) => {
    if (!lp) return null;
    const a = ctx.shotAt(lp.start, portrait);
    const a0 = ctx.shotAt(lp.start - 0.5, portrait);
    const b = ctx.shotAt(0, portrait);
    const b1 = ctx.shotAt(0.5, portrait);
    const key = [portrait, ...a.pos.toArray(), ...a.target.toArray(), a.fov, ...b.pos.toArray(), ...b.target.toArray(), b.fov].map((x) => (typeof x === 'number' ? x.toFixed(3) : x)).join();
    let o = orbits.get(key);
    if (!o) {
      const orbit = createLoopOrbit(
        { waypoints: LOOP.orbit, approach: LOOP.approach, lean: LOOP.lean, length: LOOP.length },
        a,
        b,
        a.pos.clone().sub(a0.pos).multiplyScalar(2),
        b1.pos.clone().sub(b.pos).multiplyScalar(2),
        towerTop,
      );
      // Where the view comes round to the sunset's bearing (loop vh): the sun sets there, behind Signal Hill.
      let setAt = LOOP.length / 2;
      let best = Infinity;
      const p = { pos: new Vector3(), target: new Vector3(), fov: 30 };
      for (let i = 0; i <= 400; i++) {
        const t = 0.25 + (0.5 * i) / 400;
        orbit.at(t, p);
        const hd = MathUtils.radToDeg(Math.atan2(p.target.x - p.pos.x, -(p.target.z - p.pos.z)));
        const off = Math.abs(((hd - LOOP.sunset + 540) % 360) - 180);
        if (off < best) {
          best = off;
          setAt = t * LOOP.length;
        }
      }
      orbits.clear();
      o = { at: orbit.at, setAt };
      orbits.set(key, o);
    }
    return o;
  };
  const portraitOf = (c: unknown) => ((c as PerspectiveCamera).aspect ?? 1.6) < 0.9;

  const st = { emission: -1, setAt: -1 };
  const dir = new Vector3();
  const sunKeys = TRANSMIT.sun;
  const sunAt = (u: number) => {
    const v = u - te.start;
    if (v <= sunKeys[0]![0]) return sunKeys[0]![1];
    for (let i = 1; i < sunKeys.length; i++) {
      const [a, ea] = sunKeys[i - 1]!;
      const [b, eb] = sunKeys[i]!;
      if (v <= b) return MathUtils.lerp(ea, eb, smooth(a, b, v) * 0.5 + ((v - a) / (b - a)) * 0.5);
    }
    return sunKeys[sunKeys.length - 1]![1];
  };

  return {
    root,
    picks: [],
    camera(f, cam) {
      // The loop: the orbit round the tower onto the opening frame (exactly it at the loop's end).
      if (!lp || f.u <= lp.start) return;
      const o = orbitFor(portraitOf(f.camera));
      if (!o) return;
      o.at((f.u - lp.start) / (lp.end - lp.start), pose);
      cam.pos.copy(pose.pos);
      cam.target.copy(pose.target);
      cam.fov = pose.fov;
    },
    update(f) {
      const u = f.u;
      // The morning, and the sun's elevation (the light never under the dawn's).
      let day = smooth(at(TRANSMIT.day[0]), at(TRANSMIT.day[1]), u);
      let el = sunAt(u);
      // The loop's time-lapse (route.ts LOOP): the sun round the south to the sunset's bearing, setting where the orbit
      // looks at it; the morning, then the dusk (night-sky.ts) going; the clouds clearing; the stars.
      const x = lp ? u - lp.start : -1;
      let bearing = Number.NaN;
      let starsI = 0;
      let night = 0;
      let clear = 0;
      const S = lp ? (orbitFor(portraitOf(f.camera))?.setAt ?? LOOP.length / 2) : 0;
      // (The page's daylight, journey.css .daylight, ends where the dusk is down to the weight it came in at: the
      // morning's smoothstep at a third of its way, 0.26.)
      if (lp && f.live !== false && S !== st.setAt) {
        st.setAt = S;
        journey.emit('loop-dusk', lp.start + S + LOOP.day[0] + (LOOP.day[1] - LOOP.day[0]) * (2 / 3));
      }
      if (lp && x > 0) {
        const k = Math.min(1, x / S);
        bearing = TRANSMIT_MORNING + (LOOP.sunset - TRANSMIT_MORNING) * (k * k * (3 - 2 * k));
        // (Up to ~9° by the middle of the day, down to the horizon at S, then under it.)
        el = x <= S ? el * (1 - k) + 9 * Math.sin(Math.PI * k) ** 1.3 : Math.max(-14, -(x - S) * LOOP.sink);
        day *= 1 - smooth(S + LOOP.day[0], S + LOOP.day[1], x);
        night = smooth(S + LOOP.dusk[0], S + LOOP.dusk[1], x);
        clear = smooth(S + LOOP.clouds[0], S + LOOP.clouds[1], x);
        const ub = lp.unbuild;
        starsI = smooth(S + LOOP.stars[0], S + LOOP.stars[1], x) * (1 - smooth(ub[0], ub[0] + (ub[1] - ub[0]) * 0.6, u));
      }
      GRADE.bearing = bearing;
      GRADE.night = night;
      GRADE.clear = clear;
      GRADE.day = day;
      GRADE.sunEl = day > 0 ? Math.max(DAWN_EL, el) : DAWN_EL;
      applyGrade(f.time);

      // (Nothing of it is left by the loop's un-build's end: hidden, as in the opening frame.)
      const here = u >= at(TRANSMIT.day[0]) - 2 && !(lp && u >= lp.unbuild[1]);
      root.visible = here;
      if (!here) {
        st.emission = -1;
        return;
      }
      // The sun: on its bearing, `el` up, far off along it from the camera; dim and red at the horizon.
      sunDir(el, dir, Number.isNaN(bearing) ? sunBearing(day) : bearing);
      sun.position.copy(f.camera.position).addScaledVector(dir, SUN_DIST);
      sun.quaternion.copy(f.camera.quaternion);
      const sunI = day * smooth(-0.6, 0.5, el);
      sunMat.uniforms.uLow!.value = 1 - smooth(0, 3, el);
      sunMat.uniforms.uI!.value = sunI;
      sun.visible = sunI > 0;
      // Its path on the sea (only once it is up).
      glitter.position.set(f.camera.position.x, 0.05, f.camera.position.z);
      (glitterMat.uniforms.uSun!.value as Vector3).copy(dir);
      glitterMat.uniforms.uI!.value = day * smooth(-0.2, 1.2, el) * 0.75;
      glitterMat.uniforms.uT!.value = f.reduced ? 0 : f.time;
      glitter.visible = glitterMat.uniforms.uI!.value > 0;
      // The sea far out, with the morning.
      seaUniforms.uAmt.value = day;
      seaUniforms.uT.value = f.reduced ? 0 : f.time;
      seaUniforms.uSun.value.copy(dir);
      seaSheet.position.set(f.camera.position.x, 0.06, f.camera.position.z);
      seaFillMat.uniforms.uInvProj!.value.copy(f.camera.projectionMatrixInverse);
      seaFillMat.uniforms.uCamWorld!.value.copy(f.camera.matrixWorld);
      seaSheet.visible = seaFill.visible = day > 0;

      // The stars, round the camera.
      stars.position.copy(f.camera.position);
      starMat.uniforms.uI!.value = starsI * 0.9;
      starMat.uniforms.uT!.value = f.reduced ? 0 : f.time;
      starMat.uniforms.uPx!.value = f.pixelRatio;
      stars.visible = starsI > 0;

      // TRANSMITTING: from the arrival on (in the loop, handed back to the opening's RECEIVING: LOOP.tx).
      const on = smooth(te.dwellStart - 6, te.dwellStart, u) * (lp ? 1 - smooth(lp.tx[0], lp.tx[1], u) : 1);
      if (on === 0) st.emission = -1;
      else if (st.emission < 0) st.emission = f.time;
      const phase = f.reduced ? 1.7 : (f.time - st.emission) % CYCLE;
      // (Brighter than the night's, by the morning's weight: the same additive accent over a sea several times as
      // bright reads far fainter; strong enough to glow through bloom, as RECEIVING's do over the night sea.)
      seaMat.uniforms.uStrength!.value = on * (1.5 + 4 * day);
      seaMat.uniforms.uPhase!.value = phase;
      seaArcs.visible = on > 0;
      mastMat.uniforms.uStrength!.value = on * (1.4 + 1.6 * day);
      mastMat.uniforms.uPhase!.value = phase;
      mastArcs.quaternion.copy(f.camera.quaternion);
      mastArcs.visible = on > 0;
    },
    dispose() {
      for (const o of [sun, glitter, seaSheet, seaFill, seaArcs, mastArcs, stars]) unlate(o);
      starGeo.dispose();
      starMat.dispose();
      GRADE.bearing = Number.NaN;
      GRADE.night = 0;
      GRADE.clear = 0;
      sunGeo.dispose();
      sunMat.dispose();
      glitterGeo.dispose();
      seaSheetGeo.dispose();
      seaSheetMat.dispose();
      seaFillGeo.dispose();
      seaFillMat.dispose();
      glitterMat.dispose();
      seaGeo.dispose();
      seaMat.dispose();
      mastGeo.dispose();
      mastMat.dispose();
      GRADE.day = 0;
      GRADE.sunEl = DAWN_EL;
      applyGrade();
    },
  };
}

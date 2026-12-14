import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  NearestFilter,
  RGBAFormat,
  RedFormat,
  UnsignedByteType,
  Group,
  HalfFloatType,
  LineSegments,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  NoColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  Vector4,
  type Texture,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { JOURNEY_LAT0, NIGHT_SKY, ORIGIN, type OrbitKey } from '../../../../journey/route';
import { withBase } from '../../../../lib/url';
import { journey } from '../../../journey/state';
import { ORBIT } from '../orbit-pass';
import { applyGrade, bindGrade, GRADE } from '../sky-grade';
import type { Landmark, LandmarkContext, LandmarkFrame } from './types';
import { cellIn, cellsAt, dateLabel, loadSky, monthLabel, yearShare, type SkyData } from './night-sky-data';

/**
 * The night sky (a passing moment), J4c v2 step 1: the rise into orbit and the Earth's look (route.ts NIGHT_SKY).
 *
 * Two scales, one move. Below the cloud layer the world's camera rises over the campus and the city (route.ts keys).
 * The cloud layer is drawn in the orbit frame for both (orbit-pass.ts): the world's camera converted, a thin shell of
 * stratus ray-marched between NIGHT_SKY.cloud's base and top, lit from below by the city. Inside it, at `swap`, its veil
 * is whole, and the orbit scene (here: Earth radii, its own camera) replaces the world: the camera's first key is the
 * world's at `swap`, converted, so nothing jumps. It climbs on (altitude interpolated in log, the keys' other values by a
 * monotone cubic) to the curve of the Earth over Newfoundland and out to the globe.
 *
 * The globe is drawn analytically (a ray–sphere test per pixel: exact at every height, no faceting a metre over the
 * cloud nor at 55,000 km): dark oceans, the ground's own tone, NASA Black Marble 2016's city lights on the night side
 * in the accent, a day–night terminator (NIGHT_SKY.sun: St. John's still in the night), a thin atmospheric rim. Natural
 * Earth's coasts and borders are fine lines over it, hidden past the horizon by the sphere's own test (no depth: the
 * scene draws without a depth buffer, so its precision never matters). Data: scripts/build-globe.mjs.
 *
 * The years (step 2, GCAT's catalogue: night-sky-data.ts, scripts/build-satellites.mjs): over the pass scroll is the date
 * (route.ts NIGHT_SKY.dates), 1957 to the catalogue's last launch (FEB 2025). The countries glow by the objects they own
 * (log scale, the accent; through a country raster and a per-country table, uGlowLut); the shells (LEO, MEO, GEO) fill
 * as the catalogue did, one point per share of the objects; each launch is a streak from a point of its origin country,
 * its brightness and its sparks (one per satellite aboard, up to SPARKS) from its payloads; in 1957 one ring spreads from
 * Sputnik's owner. Nothing is time-based: everything is a function of the date, so scrolling back rewinds it. The
 * filters and the country shown come from the page (journey.sky). Orbits and trajectories are illustrative; the counts
 * are the catalogue's.
 *
 * Reduced motion: from the light well's top (40 vh) a still view of the globe; no clouds, nothing drifts; the years in
 * whole-year still frames, no streaks, sparks, ring or flash.
 */

const R_M = 6371008.8;
const R_KM = R_M / 1000;
const M_PER_DEG_LAT = (Math.PI / 180) * R_M;
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((JOURNEY_LAT0 * Math.PI) / 180);
const D2R = Math.PI / 180;
const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);

/** The clouds' centre and the city's glow under them: downtown St. John's (deg). */
const CITY = { lat: 47.562, lon: -52.712 };
/** The shells' points (desktop / phones): every catalogued object to the date, one point per `budget`-th share. */
const SHELL_BUDGET = [9000, 4500] as const;
/** Streaks alive at once at most (desktop / phones): past it the oldest (the faintest, fading) are left out. */
const STREAK_CAP = [320, 200] as const;
/** A streak's life (years of the date), its height and its sweep along its heading (Earth radii, rad). */
const STREAK = { life: 0.8 };
const STREAK_H = 0.3;
const STREAK_SWEEP = 0.22;
/** The most sparks one launch shows (one per satellite aboard, up to this), and how far they fan out (Earth radii). */
const SPARKS = 24;
const SPARK_SPREAD = 0.09;
/** Segments per streak. */
const STREAK_SEGS = 10;
/** Sputnik's ring: its life (years of the date) and how far it spreads (rad). */
const RING = { life: 1.1, reach: 0.75 };

// ── Geometry of the sphere ──────────────────────────────────────────────────
/** The unit normal at a latitude/longitude (deg): y north, lon 0 towards +z, east towards +x. */
function normalAt(lat: number, lon: number, out = new Vector3()) {
  const la = lat * D2R;
  const lo = lon * D2R;
  return out.set(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo));
}
function eastAt(lon: number, out = new Vector3()) {
  const lo = lon * D2R;
  return out.set(Math.cos(lo), 0, -Math.sin(lo));
}
function northAt(lat: number, lon: number, out = new Vector3()) {
  const la = lat * D2R;
  const lo = lon * D2R;
  return out.set(-Math.sin(la) * Math.sin(lo), Math.cos(la), -Math.sin(la) * Math.cos(lo));
}

/** A pose in the orbit frame: the point under the camera, its height, its view (as OrbitKey), lens and shift. */
interface GeoPose {
  lat: number;
  lon: number;
  /** ln of the height over the sea (m). */
  logAlt: number;
  heading: number;
  pitch: number;
  fov: number;
  sx: number;
  sy: number;
}

/** The world's camera (scene metres: x east, z south, y over the sea) as a GeoPose. */
function geoOfWorld(pos: Vector3, fwd: Vector3, fov: number): GeoPose {
  const lat = ORIGIN.lat - pos.z / M_PER_DEG_LAT;
  const lon = ORIGIN.lon + pos.x / M_PER_DEG_LON;
  const h = Math.hypot(fwd.x, fwd.z);
  return {
    lat,
    lon,
    logAlt: Math.log(Math.max(1, pos.y)),
    heading: Math.atan2(fwd.x, -fwd.z) / D2R,
    pitch: Math.atan2(fwd.y, h) / D2R,
    fov,
    sx: 0,
    sy: 0,
  };
}

/**
 * The HUD's altitude: "ALT 4.2 KM" under 10 km, whole kilometres to 1,000, then tens, then hundreds past 10,000 (a
 * readout that rises steadily, not a counter of noise).
 */
function altLabel(m: number) {
  const km = m / 1000;
  const r = km < 10 ? km.toFixed(1) : Math.round(km / (km < 1000 ? 1 : km < 10000 ? 10 : 100)) * (km < 1000 ? 1 : km < 10000 ? 10 : 100);
  return `ALT ${typeof r === 'string' ? r : r.toLocaleString('en-US')} KM`;
}

/** The sun's height over the camera's horizon, the Earth's limb (deg: + over it, seen). NIGHT_SKY.sun is fixed. */
const SUN_N = normalAt(NIGHT_SKY.sun.lat, NIGHT_SKY.sun.lon);
const tmpN = new Vector3();
function sunMargin(p: GeoPose) {
  const el = Math.asin(MathUtils.clamp(normalAt(p.lat, p.lon, tmpN).dot(SUN_N), -1, 1));
  const dip = Math.acos(1 / (1 + Math.exp(p.logAlt) / R_M));
  return (el + dip) / D2R;
}

/** Monotone cubic (Fritsch–Carlson) through (xs, ys): never overshoots, so a rising height only rises. */
function monotone(xs: number[], ys: number[]) {
  const n = xs.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!));
  const m: number[] = [d[0] ?? 0];
  for (let i = 1; i < n - 1; i++) m.push(harmonic(d[i - 1]!, d[i]!, xs[i]! - xs[i - 1]!, xs[i + 1]! - xs[i]!));
  m.push(d[n - 2] ?? 0);
  return (x: number) => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs[n - 1]!) return ys[n - 1]!;
    let i = 0;
    while (x > xs[i + 1]!) i++;
    const h = xs[i + 1]! - xs[i]!;
    const t = (x - xs[i]!) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i]! + (t3 - 2 * t2 + t) * h * m[i]! + (-2 * t3 + 3 * t2) * ys[i + 1]! + (t3 - t2) * h * m[i + 1]!;
  };
}
/** Fritsch–Butland's weighted harmonic mean of the neighbouring slopes (monotone, C¹). */
function harmonic(d0: number, d1: number, h0: number, h1: number) {
  if (d0 * d1 <= 0) return 0;
  const w1 = 2 * h1 + h0;
  const w2 = h1 + 2 * h0;
  return (w1 + w2) / (w1 / d0 + w2 / d1);
}

// ── GLSL ────────────────────────────────────────────────────────────────────
const RAY = /* glsl */ `
  uniform vec3 uRight;
  uniform vec3 uUpV;
  uniform vec3 uFwd;
  uniform vec2 uTan;
  uniform vec2 uShift;
  varying vec2 vNdc;
  vec3 rayDir() {
    vec2 q = (vNdc - uShift) * uTan;
    return normalize(uFwd + q.x * uRight + q.y * uUpV);
  }
`;
const FULLSCREEN_VS = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

function fullscreen() {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  return g;
}

/** The globe: ray–sphere per pixel (the camera at (1 + uAlt)·uCamUp; uAlt in Earth radii, so low heights keep their precision). */
const GLOBE_FS = /* glsl */ `
  precision highp float;
  ${RAY}
  uniform float uAlt;
  uniform vec3 uCamUp;
  uniform vec3 uSun;
  uniform sampler2D uLights;
  uniform sampler2D uLightsNL;
  uniform vec4 uNLBox;
  uniform float uNLMix;
  uniform float uHasLights;
  uniform vec3 uSpace;
  uniform vec3 uCityC;
  uniform float uCityI;
  uniform float uNearI;
  // The years (step 2): the country raster (ids), each country's glow / hover / flash (uGlowLut, by id), Sputnik's ring.
  uniform sampler2D uIds;
  uniform sampler2D uGlowLut;
  uniform vec2 uIdSize;
  uniform float uHasIds;
  uniform vec3 uGlowC;
  uniform vec3 uHoverC;
  uniform vec4 uRing;
  uniform float uRingA;
  // The years' layer (the countries' glow): faded out over the descent's first vh.
  uniform float uData;
  // Dawn (step 3): the sun's disc and glow at its real direction (uSun), seen only where the ray misses the Earth (the
  // sphere's own test: it rises over the limb exactly), its strength uSunI, amber → white by uSunWhite, the short flare
  // uFlare; the dawn band over the limb towards the sun (uDawn, its width uDawnW in rad: thin from orbit, a sky low down).
  uniform float uSunI;
  uniform float uSunWhite;
  uniform float uFlare;
  uniform float uDawn;
  uniform float uDawnW;
  const float PI = 3.14159265;

  vec3 sunColour() { return mix(vec3(1.0, 0.46, 0.14), vec3(1.0, 0.93, 0.84), uSunWhite); }
  /** The sun's glow round its direction (no disc): over the limb as well as the sky (the air it shines through). */
  vec3 sunGlow(vec3 d) {
    float ang = acos(clamp(dot(d, uSun), -1.0, 1.0));
    // Nested falloffs, each wider one warmer: a small white core, a peach middle, the amber halo, and the flare's wide
    // haze. Brightness and colour both fall smoothly outwards, so nothing reads as a disc's edge: a core pushed far past 1,
    // or a white glow meeting the amber at one radius, blooms or tone-maps into a hard pink ring. The flare is the halo's.
    vec3 white = vec3(1.0, 0.96, 0.9);
    vec3 a = sunColour();
    vec3 c = white * exp(-ang / 0.005) * 1.1
      + mix(white, a, 0.55) * exp(-ang / 0.025) * 0.32 * (1.0 + 0.8 * uFlare)
      + a * exp(-ang / 0.09) * 0.2 * (1.0 + 2.5 * uFlare)
      + a * exp(-ang / 0.35) * 0.12 * uFlare;
    return c * uSunI;
  }
  /** The dawn band: over the horizon, strongest towards the sun's bearing. */
  vec3 dawnBand(vec3 d, float r0) {
    float up = dot(d, uCamUp);
    float hz = up + sqrt(max(1.0 - 1.0 / (r0 * r0), 0.0));
    vec3 dh = d - uCamUp * up;
    vec3 sh = uSun - uCamUp * dot(uSun, uCamUp);
    float fa = max(dot(dh, sh) * inversesqrt(max(dot(dh, dh) * dot(sh, sh), 1e-12)), 0.0);
    float band = exp(-max(hz, 0.0) / uDawnW) * smoothstep(-0.01, 0.0, hz);
    vec3 warm = mix(vec3(0.34, 0.12, 0.07), vec3(0.42, 0.24, 0.10), pow(fa, 4.0));
    return warm * band * (0.18 + 0.82 * pow(fa, 2.5)) * uDawn;
  }

  /** One raster texel's country: its glow, hover and flash. */
  vec3 lutAt(ivec2 p) {
    int w = int(uIdSize.x);
    p.x = (p.x % w + w) % w;
    p.y = clamp(p.y, 0, int(uIdSize.y) - 1);
    float id = texelFetch(uIds, p, 0).r * 255.0;
    return texelFetch(uGlowLut, ivec2(int(id + 0.5), 0), 0).rgb;
  }
  /** The countries at a point of the sphere: four texels' values, blended (soft edges, no stair-steps). */
  vec3 countryAt(vec3 n) {
    float lat = asin(clamp(n.y, -1.0, 1.0));
    float lon = atan(n.x, n.z);
    vec2 p = vec2(lon / (2.0 * PI) + 0.5, lat / PI + 0.5) * uIdSize - 0.5;
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p);
    vec3 a = mix(lutAt(i), lutAt(i + ivec2(1, 0)), f.x);
    vec3 b = mix(lutAt(i + ivec2(0, 1)), lutAt(i + ivec2(1, 1)), f.x);
    return mix(a, b, f.y);
  }

  vec3 rimColour(float s) {
    vec3 night = vec3(0.006, 0.010, 0.020);
    vec3 day = vec3(0.16, 0.32, 0.74);
    vec3 dusk = vec3(0.85, 0.42, 0.16);
    return mix(night, day, smoothstep(-0.06, 0.4, s)) + dusk * exp(-pow((s + 0.03) / 0.07, 2.0)) * 0.32;
  }

  vec4 lightsAt(vec3 n) {
    float lat = asin(clamp(n.y, -1.0, 1.0));
    float lon = atan(n.x, n.z);
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, lat / PI + 0.5);
    // (No seam at the antimeridian: the gradient of the continuous of the two longitudes.)
    vec2 uv2 = vec2(fract(uv.x + 0.5), uv.y);
    vec2 gx = abs(dFdx(uv.x)) < abs(dFdx(uv2.x)) ? vec2(dFdx(uv.x), dFdx(uv.y)) : vec2(dFdx(uv2.x), dFdx(uv.y));
    vec2 gy = abs(dFdy(uv.x)) < abs(dFdy(uv2.x)) ? vec2(dFdy(uv.x), dFdy(uv.y)) : vec2(dFdy(uv2.x), dFdy(uv.y));
    vec4 t = textureGrad(uLights, uv, gx, gy);
    // Newfoundland: the finer crop, near.
    vec2 b = (vec2(lon, lat) - uNLBox.xy) / (uNLBox.zw - uNLBox.xy);
    if (uNLMix > 0.0 && b.x > 0.0 && b.x < 1.0 && b.y > 0.0 && b.y < 1.0) {
      float edge = smoothstep(0.0, 0.04, min(min(b.x, 1.0 - b.x), min(b.y, 1.0 - b.y)));
      t = mix(t, texture(uLightsNL, b), uNLMix * edge);
    }
    return t;
  }

  void main() {
    vec3 d = rayDir();
    float r0 = 1.0 + uAlt;
    float b = r0 * dot(uCamUp, d);
    float c = uAlt * (2.0 + uAlt);
    float disc = b * b - c;
    vec3 col = uSpace;
    // The atmosphere's rim: by how close the ray passes to the ground (its closest point, ahead of the camera).
    float dmin = b < 0.0 ? sqrt(max(r0 * r0 - b * b, 0.0)) : r0;
    vec3 q = uCamUp * r0 + d * max(-b, 0.0);
    float sq = dot(normalize(q), uSun);
    bool hit = disc > 0.0 && (-b - sqrt(disc)) > 0.0;
    if (!hit) {
      float g = exp(-max(dmin - 1.0, 0.0) / 0.0062);
      col += rimColour(sq) * g * 1.15;
      col += dawnBand(d, r0);
      // The disc (0.27°), only where the ray clears the Earth.
      float ang = acos(clamp(dot(d, uSun), -1.0, 1.0));
      // (A soft white core, no edge: the bloom gives it its size. Never a hard rim in the sun's own amber.)
      vec3 coreC = mix(sunColour(), vec3(1.0, 0.97, 0.92), 0.8);
      col += coreC * uSunI * exp(-(ang * ang) / (0.0034 * 0.0034)) * 14.0;
      col += sunGlow(d);
    } else {
      float t = -b - sqrt(disc);
      // (The hit point relative to the camera's ground point, then the normal: no 1 − 1 cancellation near the ground.)
      vec3 n = normalize(uCamUp * r0 + d * t);
      float s = dot(n, uSun);
      float day = smoothstep(-0.10, 0.14, s);
      vec4 lt = uHasLights > 0.5 ? lightsAt(n) : vec4(0.0);
      float lights = lt.r * lt.r;
      float ground = lt.g;
      float land = smoothstep(0.03, 0.09, ground);
      // (Land a very faint fill over the black sea, so an island reads as land and not only its outline.)
      vec3 nightC = mix(vec3(0.0011, 0.0016, 0.0026), vec3(0.017, 0.018, 0.020) + ground * 0.018, land);
      vec3 dayC = mix(vec3(0.006, 0.012, 0.022), vec3(0.020, 0.021, 0.020) + ground * 0.10, land) * (0.3 + 0.7 * max(s, 0.0));
      col = mix(nightC, dayC, day);
      col += uCityC * lights * uCityI * uNearI * (1.0 - day);
      // The terminator: a faint warm band where the sun is on the horizon.
      col += vec3(0.05, 0.022, 0.008) * exp(-pow(s / 0.05, 2.0)) * land * 0.25;
      // The countries: each glows by its objects owned up to the date (log scale, the accent); the one shown, a fill and
      // its edge (where the blend of its texels is half: h(1 − h)); a flash (Sputnik's owner, 1957).
      if (uHasIds > 0.5) {
        vec3 L = countryAt(n);
        col += uGlowC * (L.r * 0.012 + pow(L.r, 3.0) * 0.2) * uData;
        col += uGlowC * L.b * 0.35 * uData;
        col += uHoverC * (L.g * 0.035 + L.g * (1.0 - L.g) * 4.0 * 0.22) * uData;
      }
      // Sputnik: one ring spreading over the ground from its owner's shape.
      if (uRingA > 0.0) {
        float ang = acos(clamp(dot(n, uRing.xyz), -1.0, 1.0));
        col += uGlowC * exp(-pow((ang - uRing.w) / 0.012, 2.0)) * uRingA * 0.9;
      }
      // The limb's haze: the rim's colour over the ground, towards the horizon.
      float mu = max(dot(n, -d), 0.0);
      vec3 haze = mix(rimColour(s), rimColour(max(s, 0.25)) * smoothstep(-0.2, 0.1, s), 0.5);
      col = mix(col, haze, pow(1.0 - mu, 4.0) * 0.75);
      // The sun behind the limb lights the air over it (and the ground's haze just under it).
      col += sunGlow(d) * pow(1.0 - mu, 6.0) * 0.6;
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

const AVOID = /* glsl */ `
  uniform vec4 uAvoid;
  uniform vec4 uAvoidHud;
  uniform float uPad;
  // Phones: points and lines fade out near the text (drawing-buffer px): a rounded box's distance, feathered over uPad,
  // eased, so there is no edge to see. Never anything else (the globe, its air and land).
  float clearBox(vec4 box) {
    vec2 c = 0.5 * (box.xy + box.zw);
    vec2 h = 0.5 * (box.zw - box.xy);
    float rr = min(min(h.x, h.y), uPad);
    vec2 q = abs(gl_FragCoord.xy - c) - h + rr;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
    float k = smoothstep(-0.25 * uPad, uPad, d);
    return k * k * (3.0 - 2.0 * k);
  }
  /** The satellites: clear of the teaser's text (journey.avoid) and of the bottom HUD. */
  float clearOfText() { return clearBox(uAvoid) * clearBox(uAvoidHud); }
  /** The coasts and borders: clear of the bottom HUD only. */
  float clearOfHud() { return clearBox(uAvoidHud); }
`;

const LINES_VS = /* glsl */ `
  attribute float aKind;
  varying float vA;
  varying vec3 vP;
  void main() {
    vP = position;
    vA = aKind == 1.0 ? 0.42 : 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const LINES_FS = /* glsl */ `
${AVOID}
  uniform vec3 uColor;
  uniform vec3 uCam;
  uniform float uLimb;
  varying vec3 vP;
  uniform float uI;
  varying float vA;
  void main() {
    if (vA <= 0.001) discard;
    // Over the horizon: hidden, per pixel (the sphere's own test, on the point of the surface under this one: a segment
    // that crosses the limb is cut there, never drawn on into the sky); towards the limb the ground goes under the
    // atmosphere's haze, and its lines with it.
    vec3 n = normalize(vP);
    vec3 v = uCam - n;
    float mu = dot(n, v) / max(length(v), 1e-7);
    if (mu <= 0.0) discard;
    float a = smoothstep(0.0, 0.05, mu) * (1.0 - pow(1.0 - mu, 6.0)) * smoothstep(0.0, uLimb, mu);
    gl_FragColor = vec4(uColor * uI * vA * a * clearOfHud(), 1.0);
  }
`;

const SATS_VS = /* glsl */ `
  attribute vec4 aOrb;
  attribute float aSpeed;
  attribute vec3 aColor;
  /** The date this point's share of its band's objects is reached (fractional year), and its cell (type · 4 + band). */
  attribute float aBirth;
  attribute float aCell;
  uniform vec3 uCam;
  uniform float uTime;
  uniform float uSize;
  uniform float uDpr;
  uniform float uDate;
  uniform float uType;
  uniform float uOrbit;
  /** A filter picks a type or an orbit: what it shows, brighter and larger (the subject). */
  uniform float uEmph;
  varying vec3 vColor;
  void main() {
    float t = floor(aCell / 4.0 + 0.01);
    float o = aCell - t * 4.0;
    float shown = (uType < 0.5 || abs(t - (uType - 1.0)) < 0.5) && (uOrbit < 0.5 || abs(o - (uOrbit - 1.0)) < 0.5) ? 1.0 : 0.0;
    shown *= smoothstep(aBirth, aBirth + 0.3, uDate);
    float ph = aOrb.w + uTime * aSpeed;
    vec3 p = vec3(cos(ph), 0.0, sin(ph)) * aOrb.x;
    float ci = cos(aOrb.y), si = sin(aOrb.y);
    p = vec3(p.x, -p.z * si, p.z * ci);
    float cr = cos(aOrb.z), sr = sin(aOrb.z);
    p = vec3(p.x * cr + p.z * sr, p.y, -p.x * sr + p.z * cr);
    vec3 v = p - uCam;
    float L = length(v);
    vec3 dir = v / L;
    float b = dot(uCam, dir);
    float c = dot(uCam, uCam) - 1.0;
    float disc = b * b - c;
    float behind = (disc > 0.0 && -b - sqrt(disc) > 0.0 && -b - sqrt(disc) < L) ? 0.0 : 1.0;
    vColor = aColor * behind * shown * (1.0 + 1.4 * uEmph);
    gl_PointSize = clamp(uSize / L, 1.0, 2.6) * (1.0 + 0.45 * uEmph) * uDpr * behind * step(0.001, shown);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const SATS_FS = /* glsl */ `
${AVOID}
  uniform float uI;
  varying vec3 vColor;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.05, r);
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vColor * a * uI * clearOfText(), 1.0);
  }
`;

/** Whether a point (Earth radii) is hidden from the camera by the Earth. */
const BEHIND = /* glsl */ `
  float visibleFrom(vec3 p, vec3 cam) {
    vec3 v = p - cam;
    float L = length(v);
    vec3 dir = v / L;
    float b = dot(cam, dir);
    float c = dot(cam, cam) - 1.0;
    float disc = b * b - c;
    float t = -b - sqrt(max(disc, 0.0));
    return (disc > 0.0 && t > 0.0 && t < L - 1e-5) ? 0.0 : 1.0;
  }
`;

/**
 * A launch's path (streaks and sparks share it): from a point of its origin country, up and along aE (its heading on the
 * ground), to STREAK.h Earth radii; illustrative (the catalogue gives no trajectory). Its age is the date's distance
 * from the launch in lifetimes (uDate − date) / uLife: scroll alone moves it, so scrolling back rewinds it.
 */
const PATH = /* glsl */ `
  attribute vec3 aO;
  attribute vec3 aE;
  /** date (fractional year), brightness, seed, payloads aboard. */
  attribute vec4 aL;
  uniform float uDate;
  uniform float uLife;
  uniform vec3 uCam;
  vec3 pathAt(float s) {
    vec3 d = normalize(aO + aE * (${STREAK_SWEEP} * s));
    return d * (1.002 + ${STREAK_H} * pow(s, 0.85));
  }
  float ageOf() { return (uDate - aL.x) / uLife; }
  /** The head's progress along the path (eased out: fast off the ground). */
  float headOf(float age) { float k = clamp(age / 0.5, 0.0, 1.0); return 1.0 - (1.0 - k) * (1.0 - k); }
`;

const STREAK_VS = /* glsl */ `
  attribute float aS;
  varying float vA;
  ${BEHIND}
  ${PATH}
  void main() {
    float age = ageOf();
    float s = aS * headOf(age);
    vec3 p = pathAt(s);
    float live = age >= 0.0 && age <= 1.0 ? 1.0 - smoothstep(0.45, 1.0, age) : 0.0;
    vA = live * pow(aS, 1.6) * aL.y * visibleFrom(p, uCam);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const STREAK_FS = /* glsl */ `
${AVOID}
  uniform vec3 uColor;
  uniform float uI;
  varying float vA;
  void main() {
    if (vA <= 0.002) discard;
    gl_FragColor = vec4(uColor * vA * uI * clearOfText(), 1.0);
  }
`;

/** Sparks: point 0 the streak's head while it climbs; 1..n the satellites aboard (n = payloads, up to SPARKS), fanning out from the top. */
const SPARK_VS = /* glsl */ `
  attribute float aJ;
  uniform float uDpr;
  uniform vec3 uHead;
  uniform vec3 uSpark;
  varying vec3 vC;
  ${BEHIND}
  ${PATH}
  void main() {
    float age = ageOf();
    float n = min(${SPARKS}.0, aL.w);
    vec3 p;
    float a;
    float size;
    if (aJ < 0.5) {
      p = pathAt(headOf(age));
      a = (age >= 0.0 ? 1.0 : 0.0) * (1.0 - smoothstep(0.4, 0.6, age)) * aL.y;
      vC = uHead;
      size = 3.0;
    } else {
      vec3 top = pathAt(1.0);
      vec3 up = normalize(top);
      vec3 f = normalize(aE - dot(aE, up) * up);
      vec3 side = cross(up, f);
      float t = clamp((age - 0.46) / 0.54, 0.0, 1.0);
      float k = n > 1.0 ? (aJ - 1.0) / (n - 1.0) - 0.5 : 0.0;
      float ang = k * 2.2 + (fract(aL.z * 7.13 + aJ * 0.618) - 0.5) * 0.3;
      float r = ${SPARK_SPREAD} * sqrt(t) * (0.8 + 0.4 * fract(aL.z * 3.7 + aJ * 0.37));
      p = top + (f * cos(ang) * 0.7 + side * sin(ang)) * r;
      a = (aJ <= n && age >= 0.46 && age <= 1.0 ? 1.0 : 0.0) * smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.55, 1.0, t));
      vC = uSpark;
      size = 2.2;
    }
    a *= visibleFrom(p, uCam);
    vC *= a;
    gl_PointSize = size * uDpr * step(0.002, a);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const SPARK_FS = /* glsl */ `
${AVOID}
  uniform float uI;
  varying vec3 vC;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.05, r);
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vC * a * uI * clearOfText(), 1.0);
  }
`;

/**
 * The cloud layer: a shell between uBase and uTop (Earth radii over the sea), ray-marched in the frame of the city
 * (uOff: the camera's offset from it, from the CPU in double precision), so the shell's metres stay exact either side of
 * the swap. Night stratocumulus: cells a few kilometres across with gaps between them, thicker cores darker, the
 * undersides lit faintly warm by the city, the tops a cool grey; far off it fades into the haze. Inside the deck
 * (uInside) it brightens towards a soft grey-white and wisps stream past the camera (a short march close in, through
 * noise fixed in space: the camera rises through it); uVeil makes it whole (the swap is hidden in it). Thinning out
 * away from the city and as the camera climbs (uAmount).
 */
const CLOUD_FS = /* glsl */ `
  precision highp float;
  ${RAY}
  uniform float uAlt;
  uniform vec3 uCamUp;
  uniform vec3 uOff;
  uniform vec3 uE;
  uniform vec3 uN;
  uniform float uBase;
  uniform float uTop;
  uniform float uTime;
  uniform float uAmount;
  uniform float uVeil;
  uniform float uInside;
  uniform float uHorizon;
  uniform float uAbove;
  uniform vec3 uSkyHaze;
  uniform vec3 uSkyFog;
  uniform vec3 uCloudC;
  uniform vec3 uHazeC;
  uniform vec3 uCityC;
  uniform float uSteps;
  // Dawn (the descent): the sun's direction (orbit frame), the world's light (skyColor's sun, uLightDir in this frame),
  // and the weight: the deck's tops pink-gold from the side, its far haze and its underside warm towards the sun.
  uniform vec3 uSunD;
  uniform vec3 uLight;
  uniform float uDawn;
  // Cabot Tower's morning (sky-grade.ts GRADE.day): the deck breaks up into cells lit gold on their sunward sides, the far
  // haze thins, and the gaps show the morning's sky (its zenith, uSkyInk) so the sun can clear the sea under it.
  uniform float uDay;
  uniform vec3 uSkyInk;
  // The world's depth (the descent under the deck, uUseDepth): a ray's clouds and haze stop at what it meets (Signal Hill
  // a kilometre off, not the deck's base eight kilometres on). uNearFar: the world camera's planes.
  uniform sampler2D uDepth;
  uniform float uUseDepth;
  uniform vec2 uNearFar;
  const float R_KM = ${R_KM.toFixed(4)};

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int k = 0; k < 4; k++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return s;
  }
  /** Height over the sea (Earth radii) at distance t along the ray (no 1 − 1 cancellation). */
  float heightAt(float t, float b) {
    float num = 2.0 * uAlt + uAlt * uAlt + 2.0 * t * b + t * t;
    return num / (sqrt(1.0 + num) + 1.0);
  }
  vec2 groundKm(vec3 d, float t) {
    vec3 q = uOff + d * t;
    return vec2(dot(q, uE), dot(q, uN)) * R_KM;
  }

  void main() {
    vec3 d = rayDir();
    float r0 = 1.0 + uAlt;
    float b = r0 * dot(uCamUp, d);
    float T = 1.0;
    vec3 colAcc = vec3(0.0);
    // Inside: a soft grey-white, warmer underneath.
    vec3 white = uCloudC * mix(1.0, 1.3, uInside) + uCityC * 0.06;
    // (Towards the sun's bearing, 0..1: where dawn lights the deck.)
    vec3 dh = d - uCamUp * dot(d, uCamUp);
    vec3 sh = uSunD - uCamUp * dot(uSunD, uCamUp);
    float fa = max(dot(dh, sh) * inversesqrt(max(dot(dh, dh) * dot(sh, sh), 1e-12)), 0.0);
    // (The same towards the world's own light: the morning's sun, whose bearing is not the dawn's.)
    vec3 shL = uLight - uCamUp * dot(uLight, uCamUp);
    float faL = max(dot(dh, shL) * inversesqrt(max(dot(dh, dh) * dot(shL, shL), 1e-12)), 0.0);
    white = mix(white, white * vec3(1.12, 0.96, 0.9) + vec3(0.03, 0.012, 0.004), uDawn);
    vec3 hazeC = mix(uHazeC, mix(vec3(0.16, 0.085, 0.07), vec3(0.34, 0.16, 0.08), pow(fa, 3.0)), uDawn * 0.85);
    hazeC = mix(hazeC, mix(uSkyFog, uSkyHaze, 0.55 * pow(faL, 2.0)), uDay);
    // (The morning: the deck opens round the sun, so it stands clear over the sea, and the cloud edges near it glow.)
    float toSun = dot(d, uLight);
    float sunGap = uDay * smoothstep(0.966, 0.995, toSun);
    vec3 sunRim = vec3(1.0, 0.8, 0.55) * uDay * pow(max(toSun, 0.0), 40.0) * 0.9;
    float j = hash(gl_FragCoord.xy);
    // (What the ray meets, Earth radii along it: none without depth, or where nothing was drawn.)
    float tGeo = 1e9;
    if (uUseDepth > 0.5) {
      float zb = texture2D(uDepth, vNdc * 0.5 + 0.5).r;
      if (zb < 0.99999) {
        float n0 = uNearFar.x, f0 = uNearFar.y;
        float z = n0 * f0 / (f0 - zb * (f0 - n0));
        tGeo = z / max(dot(d, uFwd), 1e-4) / (R_KM * 1000.0);
      }
    }

    // Wisps: close in (15–650 m), only while the camera is in the deck.
    if (uInside > 0.0 && uAmount > 0.0) {
      // (Fixed distances, no per-pixel jitter: soft sheets. The noise is fixed in space and stretched along the height,
      // so as the camera rises through it the wisps stream down past it.)
      for (int i = 0; i < 7; i++) {
        float tk = (18.0 * pow(1.75, float(i))) / (R_KM * 1000.0);
        vec2 xy = groundKm(d, tk) * 1000.0;
        float hk = heightAt(tk, b) * R_KM * 1000.0;
        vec3 q = vec3(xy.x / 55.0 + uTime * 0.02, xy.y / 55.0, hk / 160.0);
        float n = vnoise(q.xy + q.z * vec2(0.6, -0.4) + float(i) * 3.7) * 0.65 + vnoise(q.xy * 2.3 - q.z * vec2(0.3, 0.9)) * 0.35;
        float dens = smoothstep(0.45, 0.8, n) * uInside;
        float seg = tk * 0.6;
        float a = (1.0 - exp(-dens * 4.0 * seg * R_KM * 1000.0 / 60.0)) * 0.85;
        colAcc += T * a * white;
        T *= 1.0 - a;
      }
    }

    // Under the deck: the far ground and the gap up to the deck's base go into the haze (a ray's distance to the sea, or
    // to the base looking up, past 5 km), so the terrain's edge never shows as a band on the horizon.
    if (uHorizon > 0.0 && uAlt < uBase) {
      float up = dot(uCamUp, d);
      float tq = up < 0.0 ? uAlt / max(-up, 1e-6) : (uBase - uAlt) / max(up, 1e-6);
      float a = smoothstep(4.0, 11.0, min(tq, tGeo) * R_KM) * uHorizon;
      // (The world's own sky and fog colour along this ray: materials.ts skyColor, so it meets the fogged ground exactly.)
      vec3 hc = mix(uSkyHaze, uSkyFog, smoothstep(0.0, 0.2, up));
      hc = mix(hc, uSkyFog * 0.85, smoothstep(0.0, -0.3, up));
      // (skyColor's sun, as the world's sky draws it.)
      float sn = max(dot(d, uLight), 0.0);
      hc += uSkyHaze * (0.22 * pow(sn, 5.0) + 0.18 * pow(sn, 48.0));
      colAcc += T * a * hc;
      T *= 1.0 - a;
    }

    float cT = (uAlt - uTop) * (2.0 + uAlt + uTop);
    float cB = (uAlt - uBase) * (2.0 + uAlt + uBase);
    float dT = b * b - cT;
    if (dT > 0.0 && uAmount > 0.0 && T > 0.02) {
      float tA = max(-b - sqrt(dT), 0.0);
      float tB = -b + sqrt(dT);
      float dB = b * b - cB;
      float t0 = tA, t1 = tB;
      if (dB > 0.0) {
        float iA = -b - sqrt(dB), iB = -b + sqrt(dB);
        if (iA > tA) t1 = min(tB, iA); else t0 = max(tA, iB);
      }
      // (Out to 30 km: past that the haze has it. Never past what the ray meets.)
      t1 = min(t1, tGeo);
      float tMax = t0 + 30.0 / R_KM;
      // (How much of the ray's path in the deck lies past that: a smooth ramp, so no edge shows where it starts.)
      float far = smoothstep(12.0, 30.0, (t1 - t0) * R_KM);
      t1 = min(t1, tMax);
      if (t1 > t0) {
        float dt = (t1 - t0) / uSteps;
        for (int i = 0; i < 32; i++) {
          if (float(i) >= uSteps || T < 0.02) break;
          float t = t0 + (float(i) + j) * dt;
          vec2 xy = groundKm(d, t);
          float hr = clamp((heightAt(t, b) - uBase) / (uTop - uBase), 0.0, 1.0);
          vec2 w = xy * 0.42 + vec2(uTime * 0.01, uTime * 0.004);
          float cells = fbm(w);
          float detail = fbm(w * 4.1 + 7.3);
          float cov = cells + 0.28 * (detail - 0.5);
          // Each cell domes up: thicker cores reach higher.
          float topH = 0.35 + 0.65 * smoothstep(0.42, 0.75, cov);
          float dist = length(xy);
          float core = smoothstep(0.45 + 0.05 * uDay, 0.62 + 0.05 * uDay, cov);
          float dens = core * smoothstep(0.0, 0.12, hr) * smoothstep(topH, topH - 0.22, hr) * (1.0 - smoothstep(50.0, 120.0, dist));
          // (The morning thins the deck overhead: the near cells clear, the far ones stay, as the dawn deck's rows.)
          dens *= mix(1.0, smoothstep(10.0, 22.0, t * R_KM), smoothstep(0.0, 0.45, uDay));
          float sigma = dens * 7.0 * uAmount * (1.0 - sunGap);
          float a = 1.0 - exp(-sigma * dt * R_KM);
          // Lit from below by the city (warm, near downtown), the tops cooler and lighter, the cores darker.
          float under = pow(1.0 - hr, 2.0);
          vec3 c = uCloudC * (0.55 + 0.6 * hr) * mix(1.0, 0.62, core * (1.0 - hr)) * mix(1.0, 0.3, uAbove);
          c += uCityC * 0.06 * exp(-dist / 5.0) * under * mix(1.0, 0.25, uAbove);
          // Dawn: the tops lit from the side, pink-gold (brighter towards the sun's bearing, the cells' sunward flanks);
          // the undersides a faint warm far off towards it.
          vec3 top = mix(vec3(0.56, 0.24, 0.27), vec3(0.82, 0.5, 0.2), pow(fa, 2.0));
          c = mix(c, c * 0.45 + top * smoothstep(0.25, 1.0, hr) * (0.45 + 0.55 * pow(fa, 1.5)) + vec3(0.05, 0.035, 0.04), uDawn);
          c += vec3(0.16, 0.07, 0.04) * uDawn * under * pow(fa, 2.0) * smoothstep(2.0, 20.0, t * R_KM);
          // (Undersides the sky's blue-grey, darker in the cores; the tops lit gold on their sunward flanks.)
          vec3 dayC = mix(uSkyFog * mix(0.95, 0.6, core * (1.0 - hr)), vec3(1.0, 0.8, 0.55) * 1.1, smoothstep(0.35, 1.0, hr) * (0.2 + 0.8 * pow(faL, 1.5)));
          c = mix(c, dayC, uDay) + sunRim;
          c = mix(c, white, uInside * 0.7);
          // Far off, into the haze.
          float hz = smoothstep(4.0, 26.0, t * R_KM);
          c = mix(c, mix(hazeC, white, uInside), hz);
          colAcc += T * a * c;
          T *= 1.0 - a;
        }
        // (A ray still in the deck past 30 km: the haze closes it.)
        if (far > 0.0) {
          float a = 0.85 * uAmount * far * (1.0 - 0.8 * uDay);
          colAcc += T * a * mix(hazeC, white, uInside);
          T *= 1.0 - a;
        }
      }
    }
    // Under the deck at dawn, the world's view: through the deck's gaps, the world's own sky as skyColor draws it
    // (materials.ts), but without its fade into the night zenith (uInk): a gap high enough to reach it showed as a black
    // notch in the cloud. Low gaps are unchanged (the ink's weight is 0 there).
    if (uUseDepth > 0.5 && uDawn > 0.0 && uAlt < uBase && dot(uCamUp, d) > 0.0 && tGeo > 1e8) {
      float up = dot(uCamUp, d);
      vec3 sky = mix(uSkyHaze, uSkyFog, smoothstep(0.0, 0.2, up));
      sky = mix(sky, uSkyInk, smoothstep(0.1, 0.7, up) * uDay);
      float sn = max(dot(d, uLight), 0.0);
      sky += uSkyHaze * (0.22 * pow(sn, 5.0) + 0.18 * pow(sn, 48.0));
      float w = uDawn * smoothstep(0.1, 0.25, up);
      colAcc += T * w * sky;
      T *= 1.0 - w;
    }
    float alpha = 1.0 - T;
    colAcc = mix(colAcc, white, uVeil);
    alpha = mix(alpha, 1.0, uVeil);
    gl_FragColor = vec4(colAcc, alpha);
  }
`;

// ── Data ─────────────────────────────────────────────────────────────────────
/** lines.bin (scripts/build-globe.mjs) → line segments on the unit sphere, with each vertex's kind (0 coast, 1 border, 2 Newfoundland's coast). */
function parseLines(buf: ArrayBuffer) {
  const dv = new DataView(buf);
  const groups = dv.getUint32(4, true);
  let o = 8;
  const pos: number[] = [];
  const kind: number[] = [];
  const n = new Vector3();
  for (let g = 0; g < groups; g++) {
    const lines = dv.getUint32(o, true);
    const verts = dv.getUint32(o + 4, true);
    const w = dv.getFloat32(o + 8, true);
    const s = dv.getFloat32(o + 12, true);
    const e = dv.getFloat32(o + 16, true);
    const nn = dv.getFloat32(o + 20, true);
    o += 24;
    const lens: number[] = [];
    for (let i = 0; i < lines; i++) lens.push(dv.getUint16(o + i * 2, true));
    o += Math.ceil((lines * 2) / 4) * 4;
    let k = o;
    for (const len of lens) {
      let px = 0;
      let py = 0;
      let pz = 0;
      for (let i = 0; i < len; i++) {
        const lon = w + (dv.getUint16(k, true) / 65535) * (e - w);
        const lat = s + (dv.getUint16(k + 2, true) / 65535) * (nn - s);
        k += 4;
        normalAt(lat, lon, n);
        if (i > 0) {
          pos.push(px, py, pz, n.x, n.y, n.z);
          kind.push(g, g);
        }
        px = n.x;
        py = n.y;
        pz = n.z;
      }
    }
    o += verts * 4;
  }
  return { pos: new Float32Array(pos), kind: new Float32Array(kind) };
}

/** Seeded PRNG (mulberry32). */
function rng(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash of an integer to 0..1 (stable per launch). */
const hash01 = (i: number) => {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * The shells: every object in a LEO, MEO or GEO cell, one point per `k` objects (k from the budget), each born on the
 * date its band and type's cumulative count reaches its share (the counts' own curve inverted), so the shells fill as the
 * real catalogue did. The orbits themselves are illustrative (a few inclinations; the bands' heights).
 */
function shellPoints(sky: SkyData, budget: number) {
  const r = rng(1957);
  // Per cell (type · 4 + band, bands 0–2): the objects launched each year, all owners.
  const per = Array.from({ length: 12 }, () => new Float64Array(sky.ny));
  for (let c = 0; c < sky.nc; c++)
    for (let y = 0; y < sky.ny; y++) for (let k = 0; k < 12; k++) per[k]![y]! += sky.counts[(c * sky.ny + y) * 12 + k]!;
  const cells = [0, 1, 2, 4, 5, 6, 8, 9, 10];
  const total = cells.reduce((a, k) => a + per[k]!.reduce((x, y) => x + y, 0), 0);
  const per1 = total / budget;
  const end = sky.meta.end.year;
  const orb: number[] = [];
  const speed: number[] = [];
  const col: number[] = [];
  const birth: number[] = [];
  const cell: number[] = [];
  // (Satellites a cool white, rocket bodies a warm grey, debris a dusty red: told apart once a filter picks one.)
  const colours = [
    [0.62 * 0.55, 0.68 * 0.55, 0.74 * 0.55],
    [0.58 * 0.4, 0.52 * 0.4, 0.42 * 0.4],
    [0.66 * 0.36, 0.34 * 0.36, 0.26 * 0.36],
  ];
  const incs = [53, 53, 70, 97.6, 43, 87, 65, 98.5, 28.5, 51.6];
  for (const k of cells) {
    const yr = per[k]!;
    const T = yr.reduce((a, b) => a + b, 0);
    const n = Math.round(T / per1);
    const before: number[] = [];
    let acc = 0;
    for (let y = 0; y < sky.ny; y++) {
      before.push(acc);
      acc += yr[y]!;
    }
    const F = (d: number) => {
      const { y, s } = yearShare(sky, d);
      return before[y]! + s * yr[y]!;
    };
    const type = (k / 4) | 0;
    const band = k % 4;
    for (let i = 0; i < n; i++) {
      // (Inverted by bisection: F only rises.)
      const want = ((i + 0.5) / n) * T;
      let lo = sky.y0;
      let hi = end;
      for (let it = 0; it < 36; it++) {
        const mid = (lo + hi) / 2;
        if (F(mid) < want) lo = mid;
        else hi = mid;
      }
      birth.push(hi);
      cell.push(k);
      const c = colours[type]!;
      col.push(c[0]!, c[1]!, c[2]!);
      if (band === 0) {
        const p = (r() * 96) | 0;
        const inc = incs[p % incs.length]! * D2R;
        orb.push(1 + (420 + r() * r() * 900) / R_KM, inc, (p / 96) * Math.PI * 2 + r() * 0.05, r() * Math.PI * 2);
        speed.push(0.016 + r() * 0.004);
      } else if (band === 1) {
        orb.push(1 + (19000 + r() * 4500) / R_KM, (55 + (r() - 0.5) * 10) * D2R, (((r() * 6) | 0) / 6) * Math.PI * 2, r() * Math.PI * 2);
        speed.push(0.0045);
      } else {
        // (The geostationary ring: still, as the Earth doesn't turn here.)
        orb.push(1 + (35786 + (r() - 0.5) * 300) / R_KM, r() * 0.4 * D2R, 0, r() * Math.PI * 2);
        speed.push(0);
      }
    }
  }
  const g = new BufferGeometry();
  const n = speed.length;
  g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aOrb', new BufferAttribute(new Float32Array(orb), 4));
  g.setAttribute('aSpeed', new BufferAttribute(new Float32Array(speed), 1));
  g.setAttribute('aColor', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('aBirth', new BufferAttribute(new Float32Array(birth), 1));
  g.setAttribute('aCell', new BufferAttribute(new Float32Array(cell), 1));
  return g;
}

// ── The landmark ─────────────────────────────────────────────────────────────
export async function createNightSky(ctx: LandmarkContext): Promise<Landmark> {
  const { tokens, timeline } = ctx;
  const te = timeline.entries.find((x) => x.entry.id === 'night-sky')!;
  const C = NIGHT_SKY.cues;
  const at = (k: keyof typeof C) => te.start + C[k];
  /** The descent (step 3, route.ts NIGHT_SKY.down): vh from the night sky's start → journey position. */
  const D = NIGHT_SKY.down;
  const atv = (vh: number) => te.start + vh;
  const phone = matchMedia('(max-width: 640px), (pointer: coarse) and (max-width: 1024px)').matches;

  // The orbit scene.
  const scene = new Scene();
  scene.matrixWorldAutoUpdate = true;
  const cam = new PerspectiveCamera(50, 1, 1e-6, 20);
  const sun = normalAt(NIGHT_SKY.sun.lat, NIGHT_SKY.sun.lon);
  const [bw, bs, be, bn] = NIGHT_SKY.nlBox;
  const common = () => ({
    uRight: { value: new Vector3() },
    uUpV: { value: new Vector3() },
    uFwd: { value: new Vector3() },
    uTan: { value: new Vector2(1, 1) },
    uShift: { value: new Vector2() },
    uAlt: { value: 0 },
    uCamUp: { value: new Vector3(0, 1, 0) },
  });
  const space = tokens.ink.clone();
  /** The teaser's text block in drawing-buffer px (bottom-left origin), shared by the lines and the satellites. */
  const avoidPx = new Vector4(-1e6, -1e6, -1e6, -1e6);
  /** Phones: the bottom HUD's band (its readout and the chapter dots), drawing-buffer px. */
  const avoidHud = new Vector4(-1e6, -1e6, -1e6, -1e6);
  const hudEls = [document.querySelector<HTMLElement>('.hud--bl'), document.querySelector<HTMLElement>('.dots'), document.querySelector<HTMLElement>('[data-sky]')];
  /** The teaser's text block, as last seen (CSS px): the globe's framing keeps clear of it. */
  let lastAvoid: { x1: number; y1: number; w: number; h: number } | null = null;
  /** The chapter panel's weight (0..1, eased): the globe moves beside it. */
  let panelK = 0;
  const tmp2 = new Vector3();
  // Each country's glow (R), shown (G) and flash (B), by raster id (0 none).
  const glowBytes = new Uint8Array(256 * 4);
  const glowLut = new DataTexture(glowBytes, 256, 1, RGBAFormat, UnsignedByteType);
  glowLut.magFilter = glowLut.minFilter = NearestFilter;
  glowLut.generateMipmaps = false;
  glowLut.colorSpace = NoColorSpace;
  glowLut.needsUpdate = true;
  const globeMat = new ShaderMaterial({
    vertexShader: FULLSCREEN_VS,
    fragmentShader: GLOBE_FS,
    uniforms: {
      ...common(),
      uSun: { value: sun },
      uLights: { value: null as Texture | null },
      uLightsNL: { value: null as Texture | null },
      uNLBox: { value: [bw * D2R, bs * D2R, be * D2R, bn * D2R] },
      uNLMix: { value: 0 },
      uHasLights: { value: 0 },
      uSpace: { value: space },
      uCityC: { value: tokens.accent.clone() },
      uCityI: { value: 1.7 },
      uNearI: { value: 1 },
      uIds: { value: null as Texture | null },
      uGlowLut: { value: glowLut },
      uIdSize: { value: new Vector2(1, 1) },
      uHasIds: { value: 0 },
      uGlowC: { value: tokens.accent.clone() },
      uHoverC: { value: tokens.wire.clone().multiplyScalar(1.4) },
      uRing: { value: new Vector4(0, 1, 0, 0) },
      uRingA: { value: 0 },
      uData: { value: 1 },
      uSunI: { value: 0 },
      uSunWhite: { value: 0 },
      uFlare: { value: 0 },
      uDawn: { value: 0 },
      uDawnW: { value: 0.02 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const globe = new Mesh(fullscreen(), globeMat);
  globe.frustumCulled = false;
  globe.renderOrder = 0;
  scene.add(globe);

  const linesMat = new ShaderMaterial({
    vertexShader: LINES_VS,
    fragmentShader: LINES_FS,
    uniforms: { uCam: { value: new Vector3() }, uColor: { value: tokens.wire.clone() }, uI: { value: 0.85 }, uLimb: { value: 0.12 }, uAvoid: { value: avoidPx }, uAvoidHud: { value: avoidHud }, uPad: { value: 24 } },
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  const lines = new LineSegments(new BufferGeometry(), linesMat);
  lines.frustumCulled = false;
  lines.renderOrder = 1;
  scene.add(lines);

  const satsMat = new ShaderMaterial({
    vertexShader: SATS_VS,
    fragmentShader: SATS_FS,
    uniforms: { uCam: { value: new Vector3() }, uTime: { value: 0 }, uSize: { value: 18 }, uDpr: { value: 1 }, uI: { value: 0 }, uDate: { value: 0 }, uType: { value: 0 }, uOrbit: { value: 0 }, uEmph: { value: 0 }, uAvoid: { value: avoidPx }, uAvoidHud: { value: avoidHud }, uPad: { value: 24 } },
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  const sats = new Points(new BufferGeometry(), satsMat);
  sats.frustumCulled = false;
  sats.renderOrder = 2;
  scene.add(sats);

  // The launches: a pool of streaks (lines) and their sparks (points), sharing one set of per-launch attributes.
  const cap = STREAK_CAP[phone ? 1 : 0];
  const aO = new InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(DynamicDrawUsage);
  const aE = new InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(DynamicDrawUsage);
  const aL = new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage);
  const pathUniforms = { uDate: { value: 0 }, uLife: { value: STREAK.life }, uCam: { value: new Vector3() } };
  const streakGeo = new InstancedBufferGeometry();
  {
    const sv: number[] = [];
    for (let j = 0; j < STREAK_SEGS; j++) sv.push(j / STREAK_SEGS, (j + 1) / STREAK_SEGS);
    streakGeo.setAttribute('position', new BufferAttribute(new Float32Array(sv.length * 3), 3));
    streakGeo.setAttribute('aS', new BufferAttribute(new Float32Array(sv), 1));
  }
  const sparkGeo = new InstancedBufferGeometry();
  sparkGeo.setAttribute('position', new BufferAttribute(new Float32Array((SPARKS + 1) * 3), 3));
  sparkGeo.setAttribute('aJ', new BufferAttribute(new Float32Array(Array.from({ length: SPARKS + 1 }, (_, j) => j)), 1));
  for (const geo of [streakGeo, sparkGeo]) {
    geo.setAttribute('aO', aO);
    geo.setAttribute('aE', aE);
    geo.setAttribute('aL', aL);
    geo.instanceCount = 0;
  }
  const avoidU = () => ({ uAvoid: { value: avoidPx }, uAvoidHud: { value: avoidHud }, uPad: { value: 24 } });
  const streakMat = new ShaderMaterial({
    vertexShader: STREAK_VS,
    fragmentShader: STREAK_FS,
    uniforms: { ...pathUniforms, ...avoidU(), uColor: { value: tokens.accent.clone().multiplyScalar(2.2) }, uI: { value: 1 } },
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  const streaks = new LineSegments(streakGeo, streakMat);
  streaks.frustumCulled = false;
  streaks.renderOrder = 3;
  scene.add(streaks);
  const sparkMat = new ShaderMaterial({
    vertexShader: SPARK_VS,
    fragmentShader: SPARK_FS,
    uniforms: {
      ...pathUniforms,
      ...avoidU(),
      uDpr: { value: 1 },
      uHead: { value: tokens.accent.clone().lerp(new Color(1, 1, 1), 0.45).multiplyScalar(1.6) },
      uSpark: { value: tokens.wire.clone().multiplyScalar(1.8) },
      uI: { value: 1 },
    },
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  const sparks = new Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  sparks.renderOrder = 4;
  scene.add(sparks);

  // The cloud layer (its own scene: drawn over the world, or over the orbit scene).
  const cloudScene = new Scene();
  const cityN = normalAt(CITY.lat, CITY.lon);
  const cloudMat = new ShaderMaterial({
    vertexShader: FULLSCREEN_VS,
    fragmentShader: CLOUD_FS,
    uniforms: {
      ...common(),
      uOff: { value: new Vector3() },
      uE: { value: eastAt(CITY.lon) },
      uN: { value: northAt(CITY.lat, CITY.lon) },
      uBase: { value: NIGHT_SKY.cloud.base / R_M },
      uTop: { value: NIGHT_SKY.cloud.top / R_M },
      uTime: { value: 0 },
      uAmount: { value: 0 },
      uVeil: { value: 0 },
      uInside: { value: 0 },
      uHorizon: { value: 0 },
      uAbove: { value: 0 },
      uSkyHaze: { value: tokens.haze.clone() },
      uSkyFog: { value: tokens.fog.clone() },
      // (The haze token, lifted: the grey-white of being in it; the fog token for the deck far off.)
      uCloudC: { value: tokens.haze.clone().multiplyScalar(2.6) },
      uHazeC: { value: tokens.fog.clone().multiplyScalar(0.9) },
      uCityC: { value: tokens.accent.clone() },
      uSteps: { value: phone ? 18 : 26 },
      uSunD: { value: sun },
      uLight: { value: new Vector3(0, 1, 0) },
      uDawn: { value: 0 },
      uDay: { value: 0 },
      uSkyInk: { value: tokens.ink.clone() },
      uDepth: { value: null as Texture | null },
      uUseDepth: { value: 0 },
      uNearFar: { value: new Vector2(0.5, 20000) },
    },
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const cloud = new Mesh(fullscreen(), cloudMat);
  cloud.frustumCulled = false;
  cloudScene.add(cloud);
  // The clouds are soft: drawn at a third of the frame's resolution, then laid over it (premultiplied).
  const CLOUD_SCALE = 3;
  const cloudRT = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  const compMat = new ShaderMaterial({
    vertexShader: FULLSCREEN_VS,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform vec2 uTexel;
      varying vec2 vNdc;
      // (A small tent blur on the way up: the march's per-pixel jitter averages out instead of showing as grain.)
      void main() {
        vec2 uv = vNdc * 0.5 + 0.5;
        vec4 c = texture2D(uTex, uv) * 0.4;
        c += texture2D(uTex, uv + vec2(uTexel.x, 0.0)) * 0.15;
        c += texture2D(uTex, uv - vec2(uTexel.x, 0.0)) * 0.15;
        c += texture2D(uTex, uv + vec2(0.0, uTexel.y)) * 0.15;
        c += texture2D(uTex, uv - vec2(0.0, uTexel.y)) * 0.15;
        gl_FragColor = c;
      }
    `,
    uniforms: { uTex: { value: cloudRT.texture }, uTexel: { value: new Vector2(1, 1) } },
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const compScene = new Scene();
  const comp = new Mesh(fullscreen(), compMat);
  comp.frustumCulled = false;
  compScene.add(comp);

  // Data, in the background (the rise starts long before it is needed).
  const loader = new TextureLoader();
  const tex = (url: string) =>
    loader.loadAsync(withBase(url)).then((t) => {
      t.colorSpace = NoColorSpace;
      t.minFilter = LinearMipmapLinearFilter;
      t.magFilter = LinearFilter;
      t.anisotropy = 4;
      return t;
    });
  void Promise.all([tex(`journey/nightsky/${phone ? 'lights-1k' : 'lights-2k'}.webp`), tex('journey/nightsky/lights-nl.webp')]).then(([g, nl]) => {
    globeMat.uniforms.uLights!.value = g;
    globeMat.uniforms.uLightsNL!.value = nl;
    globeMat.uniforms.uHasLights!.value = 1;
    journey.invalidate();
  });
  void fetch(withBase('journey/nightsky/lines.bin'))
    .then((r) => r.arrayBuffer())
    .then((buf) => {
      const { pos, kind } = parseLines(buf);
      lines.geometry.setAttribute('position', new BufferAttribute(pos, 3));
      lines.geometry.setAttribute('aKind', new BufferAttribute(kind, 1));
      journey.invalidate();
    });

  // The years' data (GCAT, scripts/build-satellites.mjs).
  let sky: SkyData | null = null;
  /** Per launch (all of them): its origin point (unit normal) and heading on the ground. */
  let launchO = new Float32Array(0);
  let launchE = new Float32Array(0);
  /** Country i's glow at the catalogue's end, under each filter (the log scale's top): by `${type},${orbit}`. */
  const maxOf = new Map<string, number>();
  void loadSky()
    .then((d) => {
      sky = d;
      const [W, H] = d.meta.raster;
      const ids = new DataTexture(d.ids, W, H, RedFormat, UnsignedByteType);
      ids.magFilter = ids.minFilter = NearestFilter;
      ids.generateMipmaps = false;
      ids.colorSpace = NoColorSpace;
      ids.unpackAlignment = 1;
      ids.needsUpdate = true;
      globeMat.uniforms.uIds!.value = ids;
      (globeMat.uniforms.uIdSize!.value as Vector2).set(W, H);
      globeMat.uniforms.uHasIds!.value = 1;
      // Each country's pixels (a sample of up to 256): where its launches rise from.
      const pix: number[][] = Array.from({ length: d.nc }, () => []);
      const seen = new Uint32Array(d.nc);
      const r = rng(4589);
      for (let i = 0; i < d.ids.length; i++) {
        const v = d.ids[i]!;
        if (!v) continue;
        const c = v - 1;
        const k = seen[c]!++;
        if (k < 256) pix[c]!.push(i);
        else {
          const j = Math.floor(r() * (k + 1));
          if (j < 256) pix[c]![j] = i;
        }
      }
      const L = d.launch;
      launchO = new Float32Array(L.n * 3);
      launchE = new Float32Array(L.n * 3);
      const o = new Vector3();
      const ea = new Vector3();
      const no = new Vector3();
      for (let i = 0; i < L.n; i++) {
        const list = pix[L.origin[i]!]!;
        const px = list.length ? list[Math.floor(hash01(i) * list.length)]! : 0;
        const lat = -90 + (((px / W) | 0) + 0.5) * (180 / H);
        const lon = -180 + ((px % W) + 0.5) * (360 / W);
        normalAt(lat, lon, o);
        eastAt(lon, ea);
        northAt(lat, lon, no);
        // (Most launches head east; some go polar, north or south. Illustrative: the catalogue has no trajectories.)
        const h2 = hash01(i + 7919);
        const head = h2 < 0.72 ? (h2 / 0.72 - 0.5) * 1.0 : (h2 < 0.86 ? 0 : Math.PI) + (hash01(i + 31) - 0.5) * 0.4;
        const dir = h2 < 0.72 ? ea.clone().multiplyScalar(Math.cos(head)).addScaledVector(no, Math.sin(head)) : no.clone().multiplyScalar(Math.cos(head)).addScaledVector(ea, Math.sin(head) * 0.3);
        o.toArray(launchO, i * 3);
        dir.normalize().toArray(launchE, i * 3);
      }
      sats.geometry.dispose();
      sats.geometry = shellPoints(d, SHELL_BUDGET[phone ? 1 : 0]);
      last.key = '';
      journey.invalidate();
    })
    .catch((err) => console.warn('[night-sky] data', err));

  /** Country c's objects to the date under the filter. */
  const cells = new Float32Array(12);
  const filtered = (c: number, date: number, type: number, orbit: number) => {
    cellsAt(sky!, c, date, cells);
    let v = 0;
    for (let k = 0; k < 12; k++) if (cellIn(k, type, orbit)) v += cells[k]!;
    return v;
  };
  /** What was last uploaded (the LUT's and the streak pool's keys), and the HUD's last values. */
  const last = { key: '', pool: '', year: null as string | null, finding: false, count: -1 };

  // The page side (SkyPanel.astro): the country under a point of the viewport, and a country's objects to the date.
  const ray = new Vector3();
  journey.sky.pick = (cx, cy) => {
    if (!sky || !st.on) return -1;
    ray.set((cx / innerWidth) * 2 - 1, 1 - (cy / innerHeight) * 2, 0.5).unproject(cam).sub(cam.position).normalize();
    const p = cam.position;
    const b = p.dot(ray);
    const disc = b * b - (p.lengthSq() - 1);
    if (disc <= 0) return -1;
    const t = -b - Math.sqrt(disc);
    if (t <= 0) return -1;
    const hit = tmp2.copy(p).addScaledVector(ray, t).normalize();
    const lat = Math.asin(MathUtils.clamp(hit.y, -1, 1)) / D2R;
    const lon = Math.atan2(hit.x, hit.z) / D2R;
    const [W, H] = sky.meta.raster;
    const x = Math.min(W - 1, Math.floor(((lon + 180) / 360) * W));
    const y = Math.min(H - 1, Math.floor(((lat + 90) / 180) * H));
    return sky.ids[y * W + x]! - 1;
  };
  journey.sky.info = (id) => {
    if (!sky || id < 0 || id >= sky.nc) return null;
    const c = sky.meta.countries[id]!;
    cellsAt(sky, id, st.date, cells);
    const by = (t: number) => Math.round(cells[t * 4]! + cells[t * 4 + 1]! + cells[t * 4 + 2]! + cells[t * 4 + 3]!);
    return { id, name: c.name, incl: c.incl ?? [], ...(c.note ? { note: c.note } : {}), first: c.first, to: monthLabel(sky, st.date), counts: [by(0), by(1), by(2)] };
  };

  /** The date at journey position u: linear over NIGHT_SKY.dates.run, from `from` to the catalogue's end. */
  const dateAt = (u: number) => {
    const [a, b] = NIGHT_SKY.dates.run;
    const k = MathUtils.clamp((u - te.start - a) / (b - a), 0, 1);
    return NIGHT_SKY.dates.from + ((sky?.meta.end.year ?? NIGHT_SKY.years[1]) - NIGHT_SKY.dates.from) * k;
  };
  /**
   * The globe's turn at u (deg added to the view's longitude): 0 to the pass's start; eased to the first key by
   * `turn.lead`; then by the date through the keys to a whole turn (360: the step 1 framing) at the catalogue's end.
   */
  const base = NIGHT_SKY.keys.at(-2)!.lon;
  let turnFn: { end: number; f: (d: number) => number } | null = null;
  const turnAt = (u: number) => {
    const T = NIGHT_SKY.turn;
    const a = te.start + 40 + NIGHT_SKY.rise;
    const b = te.start + T.lead;
    if (u <= a) return 0;
    if (u < b) return MathUtils.smoothstep(u, a, b) * (T.keys[0][1] - base);
    const end = sky?.meta.end.year ?? NIGHT_SKY.years[1];
    if (!turnFn || turnFn.end !== end) {
      const xs = [...T.keys.map((k) => k[0] as number), end];
      const ys = [...T.keys.map((k) => (k[1] as number) - base), 360];
      turnFn = { end, f: monotone(xs, ys) };
    }
    return turnFn.f(Math.min(dateAt(u), end));
  };
  /** The years' framing weight at u (0..1): in once the teaser has gone, out by the run's end. */
  const frameK = (u: number) => {
    const [a, b, c, d] = NIGHT_SKY.frame.at.map((x) => te.start + x) as [number, number, number, number];
    return MathUtils.smoothstep(u, a, b) * (1 - MathUtils.smoothstep(u, c, d));
  };
  /** Phones: the lift's weight at u (up through the pass, down over the descent's first vh). */
  const phoneK = (u: number) => {
    const F = NIGHT_SKY.frame;
    const x = u - te.start;
    return MathUtils.smoothstep(x, F.phoneAt[0], F.phoneAt[1]) * (1 - MathUtils.smoothstep(x, F.phoneOut[0], F.phoneOut[1]));
  };
  // ?debug: the journey position (vh) at a date, for review captures.
  (journey as unknown as { skyU?: (year: number) => number }).skyU = (year) => {
    const [a, b] = NIGHT_SKY.dates.run;
    const end = sky?.meta.end.year ?? NIGHT_SKY.years[1];
    return te.start + a + ((year - NIGHT_SKY.dates.from) / (end - NIGHT_SKY.dates.from)) * (b - a);
  };

  // ── The orbit camera's path ──
  /**
   * The keys for one framing: the world's camera at `swap` (converted), NIGHT_SKY.keys, the descent's keys, and the
   * world's camera at the descent's `land` (converted: the cut back to the world is hidden in the veil, as the rise's).
   */
  const pathFor = (portrait: boolean) => {
    const worldAt = (u: number) => {
      const s = ctx.shotAt(u, portrait);
      return geoOfWorld(s.pos, s.target.clone().sub(s.pos).normalize(), s.fov);
    };
    const first = worldAt(at('swap'));
    const keys: { at: number; g: GeoPose }[] = [{ at: C.swap, g: first }];
    for (const k of [...NIGHT_SKY.keys, ...D.keys]) {
      const v: OrbitKey = portrait && k.phone ? { ...k, ...k.phone } : k;
      keys.push({ at: k.at, g: { lat: v.lat, lon: v.lon, logAlt: Math.log(v.alt), heading: v.heading, pitch: v.pitch, fov: v.fov, sx: v.shift?.[0] ?? 0, sy: v.shift?.[1] ?? 0 } });
    }
    // (The globe the years ran over: reduced motion's still.)
    const globe = { ...keys[NIGHT_SKY.keys.length]!.g };
    keys.push({ at: D.land, g: worldAt(atv(D.land)) });
    // (Headings unwrapped, so the turn takes the short way.)
    for (let i = 1; i < keys.length; i++) {
      let h = keys[i]!.g.heading;
      const p = keys[i - 1]!.g.heading;
      while (h - p > 180) h -= 360;
      while (h - p < -180) h += 360;
      keys[i]!.g.heading = h;
    }
    const xs = keys.map((k) => te.start + k.at);
    const f = (Object.keys(first) as (keyof GeoPose)[]).map((name) => [name, monotone(xs, keys.map((k) => k.g[name]))] as const);
    const pose = (u: number, out: GeoPose) => {
      for (const [name, fn] of f) out[name] = fn(u);
      return out;
    };
    // Where the sun clears the eastern limb on the way down (its margin over the limb crosses 0 rising): the flare's peak.
    let flareU = Infinity;
    {
      const p: GeoPose = { ...first };
      let prev = -Infinity;
      for (let u = atv(D.out); u <= atv(D.land); u += 0.05) {
        pose(u, p);
        const m = sunMargin(p);
        if (prev < 0 && m >= 0 && flareU === Infinity && u > atv(D.dawn[0])) flareU = u;
        prev = m;
      }
    }
    return { at: pose, last: globe, flareU };
  };
  const paths = { desktop: pathFor(false), portrait: pathFor(true) };

  // ── Per frame ──
  const g: GeoPose = { lat: 0, lon: 0, logAlt: 0, heading: 0, pitch: 0, fov: 50, sx: 0, sy: 0 };
  const n = new Vector3();
  const e = new Vector3();
  const nn = new Vector3();
  const fwd = new Vector3();
  const right = new Vector3();
  const up = new Vector3();
  const m4 = new Matrix4();
  const tmp = new Vector3();
  const st = { on: false, cloud: 0, veil: 0, alt: 0, altText: null as string | null, date: 0, alive: 0, sun: -90, dawn: -1 };

  /**
   * The world at dawn (under the deck, on the way down; route.ts NIGHT_SKY.down.world): the shared sky and fog colours
   * warm (skyColor's horizon, uHaze; its fog, uFog), its light swings low into the east-south-east (the sun's bearing at
   * St. John's, 3° up: the warm glow on the horizon there), and the city's windows dim a little (ORBIT.dawn). Written only
   * when the weight changes; 0 puts the tokens back exactly.
   */
  // (The colours and the light: sky-grade.ts, shared with Cabot Tower's morning.)
  bindGrade(ctx.shared, tokens, ctx.stage, ctx.terrain.water, ctx.lights);
  const worldDawn = (k: number) => {
    if (k === st.dawn) return;
    st.dawn = k;
    ORBIT.dawn = k;
    GRADE.dawn = k;
    applyGrade();
  };

  /** Sets the shared ray uniforms of a fullscreen material from the camera basis. */
  const setRay = (mat: ShaderMaterial, tanX: number, tanY: number, sx: number, sy: number, alt: number) => {
    const u = mat.uniforms;
    (u.uRight!.value as Vector3).copy(right);
    (u.uUpV!.value as Vector3).copy(up);
    (u.uFwd!.value as Vector3).copy(fwd);
    (u.uTan!.value as Vector2).set(tanX, tanY);
    (u.uShift!.value as Vector2).set(sx, sy);
    u.uAlt!.value = alt;
    (u.uCamUp!.value as Vector3).copy(n);
  };

  /** The orbit pose (the point, the basis) from a GeoPose: n, e, nn, fwd, right, up; returns the height (Earth radii). */
  const basisOf = (p: GeoPose) => {
    normalAt(p.lat, p.lon, n);
    eastAt(p.lon, e);
    northAt(p.lat, p.lon, nn);
    const h = p.heading * D2R;
    const pi = p.pitch * D2R;
    const horiz = tmp.copy(e).multiplyScalar(Math.sin(h)).addScaledVector(nn, Math.cos(h));
    fwd.copy(horiz).multiplyScalar(Math.cos(pi)).addScaledVector(n, Math.sin(pi)).normalize();
    right.copy(e).multiplyScalar(Math.cos(h)).addScaledVector(nn, -Math.sin(h)).normalize();
    up.crossVectors(right, fwd).normalize();
    return Math.exp(p.logAlt) / R_M;
  };

  /** The world's live camera, in the orbit frame (for the clouds below the swap). */
  const fromWorld = (c: PerspectiveCamera) => {
    const p = c.position;
    const lat = ORIGIN.lat - p.z / M_PER_DEG_LAT;
    const lon = ORIGIN.lon + p.x / M_PER_DEG_LON;
    normalAt(lat, lon, n);
    eastAt(lon, e);
    northAt(lat, lon, nn);
    c.updateMatrixWorld();
    const conv = (v: Vector3, out: Vector3) => out.copy(e).multiplyScalar(v.x).addScaledVector(nn, -v.z).addScaledVector(n, v.y).normalize();
    conv(tmp.setFromMatrixColumn(c.matrixWorld, 0), right);
    conv(tmp.setFromMatrixColumn(c.matrixWorld, 1), up);
    conv(tmp.setFromMatrixColumn(c.matrixWorld, 2).negate(), fwd);
    return Math.max(1, p.y) / R_M;
  };

  /** The cloud layer's offset from the city (double precision, here). */
  const setCloudOff = (alt: number) => {
    (cloudMat.uniforms.uOff!.value as Vector3).copy(n).multiplyScalar(1 + alt).sub(cityN);
  };

  ORBIT.draw = (renderer: WebGLRenderer, target: WebGLRenderTarget) => {
    if (!st.on && st.cloud <= 0) return;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    if (st.on) {
      const cc = renderer.getClearColor(new Color());
      const ca = renderer.getClearAlpha();
      renderer.setClearColor(space, 1);
      renderer.clear(true, true, false);
      renderer.render(scene, cam);
      renderer.setClearColor(cc, ca);
    }
    if (st.cloud > 0) {
      const w = Math.max(1, Math.round(target.width / CLOUD_SCALE));
      const h = Math.max(1, Math.round(target.height / CLOUD_SCALE));
      if (cloudRT.width !== w || cloudRT.height !== h) {
        cloudRT.setSize(w, h);
        (compMat.uniforms.uTexel!.value as Vector2).set(1 / w, 1 / h);
      }
      const cc = renderer.getClearColor(new Color());
      const ca = renderer.getClearAlpha();
      renderer.setRenderTarget(cloudRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      renderer.render(cloudScene, cam);
      renderer.setClearColor(cc, ca);
      renderer.setRenderTarget(target);
      renderer.render(compScene, cam);
    }
    renderer.autoClear = auto;
  };

  // ?debug: the orbit camera along the rise: its height (must only rise) and its distance from St. John's (only grow).
  const sj = normalAt(47.5615, -52.7126);
  (journey as unknown as { orbitTrace?: (k?: number) => unknown }).orbitTrace = (k = 400) => {
    const out: Record<string, unknown> = {};
    for (const [name, path] of Object.entries(paths)) {
      let lastAlt = -Infinity;
      let lastD = -Infinity;
      let altDrop = 0;
      let dDrop = 0;
      const p: GeoPose = { ...g };
      const samples: number[][] = [];
      for (let i = 0; i <= k; i++) {
        const u = at('swap') + ((at('globe') - at('swap')) * i) / k;
        path.at(u, p);
        const alt = basisOf(p);
        const pos = tmp.copy(n).multiplyScalar(1 + alt);
        const d = pos.distanceTo(sj) * R_KM;
        altDrop = Math.max(altDrop, (lastAlt - alt) * R_KM);
        dDrop = Math.max(dDrop, lastD - d);
        lastAlt = alt;
        lastD = d;
        if (i % (k / 8) === 0) samples.push([Math.round(u), Math.round(alt * R_KM * 10) / 10, Math.round(d), Math.round(p.heading), Math.round(p.pitch)]);
      }
      out[name] = { ok: altDrop === 0 && dDrop <= 1e-6, altDropKm: altDrop, distDropKm: dDrop, samples: '[u, alt km, dist km, heading, pitch]', at: samples };
      // The descent (step 3): the height and the distance from St. John's only fall; where the sun is over the limb.
      {
        let lastA = Infinity;
        let lastDd = Infinity;
        let altRise = 0;
        let dRise = 0;
        const sunUp: number[] = [];
        const dsamples: number[][] = [];
        for (let i = 0; i <= k; i++) {
          const u = atv(D.out) + ((atv(D.land) - atv(D.out)) * i) / k;
          path.at(u, p);
          const alt = basisOf(p);
          const d = tmp.copy(n).multiplyScalar(1 + alt).distanceTo(sj) * R_KM;
          altRise = Math.max(altRise, (alt - lastA) * R_KM);
          dRise = Math.max(dRise, d - lastDd);
          lastA = alt;
          lastDd = d;
          const m = sunMargin(p);
          if (m > 0) sunUp.push(u);
          if (i % (k / 10) === 0) dsamples.push([+(u - te.start).toFixed(1), Math.round(alt * R_KM * 10) / 10, Math.round(d), Math.round(p.heading), Math.round(p.pitch), +m.toFixed(2)]);
        }
        const rel = (x: number | undefined) => (x === undefined ? null : +(x - te.start).toFixed(1));
        out[`${name}Descent`] = {
          ok: altRise <= 1e-9 && dRise <= 1e-6,
          altRiseKm: altRise,
          distRiseKm: dRise,
          sunOverLimb: [rel(sunUp[0]), rel(sunUp.at(-1))],
          flareAt: rel(path.flareU),
          samples: '[vh, alt km, dist km, heading, pitch, sun over limb deg]',
          at: dsamples,
        };
      }
    }
    return out;
  };

  const update = (f: LandmarkFrame) => {
    if (f.live === false) return;
    const c = f.camera as PerspectiveCamera;
    const u = f.u;
    const portrait = c.aspect < 0.9;
    const path = portrait ? paths.portrait : paths.desktop;
    const reduced = f.reduced;
    // Reduced motion: the still globe from the light well's top; else the orbit from the swap. Both end at the descent's
    // `land`, where the world takes over again.
    const on = (reduced ? u >= te.start + 40 : u >= at('swap')) && u < atv(D.land);
    st.on = on;
    ORBIT.on = on;
    const pos = cam.position;
    let alt: number;
    let tanY: number;
    let sx = 0;
    let sy = 0;
    // The years' turn and framing (route.ts NIGHT_SKY.turn, .frame): none before the pass, none from its end.
    const fk = portrait ? phoneK(u) : frameK(u);
    const descOff = 1 - smooth(atv(D.out), atv(D.out + 6), u);
    if (on) {
      // (Reduced motion: still steps: the globe, then the limb at dawn with the sun still under it, then over the deck.)
      if (reduced) {
        if (u >= atv(D.still.cloud[0])) path.at(atv(D.still.cloud[1]), g);
        else if (u >= atv(D.still.limb[0])) path.at(atv(D.still.limb[1]), g);
        else Object.assign(g, path.last);
      } else path.at(u, g);
      g.lon += turnAt(u);
      if (portrait) {
        g.fov *= MathUtils.lerp(1, NIGHT_SKY.frame.phoneGrow, fk);
        g.sy += NIGHT_SKY.frame.phone[1] * fk;
      }
      else {
        g.fov *= MathUtils.lerp(1, NIGHT_SKY.frame.grow, fk);
        g.sx += NIGHT_SKY.frame.shift[0] * fk;
        g.sy += NIGHT_SKY.frame.shift[1] * fk;
      }
      alt = basisOf(g);
      // The portrait widening every shot gets (JourneyScene).
      let fov = g.fov;
      if (c.aspect < 1.6) {
        const kk = 1.6 / Math.max(c.aspect, 0.78);
        fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(fov) / 2) * kk));
      }
      tanY = Math.tan(MathUtils.degToRad(fov) / 2);
      sx = g.sx;
      sy = g.sy;
      pos.copy(n).multiplyScalar(1 + alt);
      // The globe's limb clear of the teaser's text block, all the way out: once the disc is small enough to stand beside
      // the text (desktop: right of it; phones: under it), the lens shift pushes it just clear (gap), and no more. While
      // the Earth still fills the frame (the curve) the push eases out, the text standing over the ground.
      {
        const av = journey.avoid;
        if (av) lastAvoid = { x1: av.x1, y1: av.y1, w: innerWidth, h: innerHeight };
        const kk = c.aspect < 1.6 ? 1.6 / Math.max(c.aspect, 0.78) : 1;
        const ty = Math.tan(MathUtils.degToRad(g.fov) / 2) * kk;
        const tx = ty * c.aspect;
        // (The direction to the Earth's centre in the camera's frame, and the disc's angular radius.)
        const d = tmp2.copy(pos).negate().normalize();
        const cx = d.dot(right);
        const cy = d.dot(up);
        const cz = d.dot(fwd);
        const a = Math.asin(Math.min(1, 1 / (1 + alt)));
        const lim = Math.PI / 2 - 0.05;
        const GAP = 0.06;
        if (!portrait) {
          const th = Math.atan2(cx, cz);
          const L = lastAvoid ? (lastAvoid.x1 / lastAvoid.w) * 2 - 1 + GAP : GAP;
          const lo = th - a;
          const hi = th + a;
          const r = lo > -lim && hi < lim ? (Math.tan(hi) - Math.tan(lo)) / (2 * tx) : Infinity;
          // (Not while the years frame the globe: the teaser has gone; nor down from the descent.)
          const w = (1 - smooth(1.0, 1.5, r)) * (1 - fk) * descOff;
          if (w > 0) sx += Math.max(0, L - (Math.tan(lo) / tx + sx)) * w;
        } else {
          const ph = Math.atan2(cy, cz);
          const B = lastAvoid ? 1 - (lastAvoid.y1 / lastAvoid.h) * 2 - GAP : -GAP;
          const lo = ph - a;
          const hi = ph + a;
          const r = lo > -lim && hi < lim ? (Math.tan(hi) - Math.tan(lo)) / (2 * ty) : Infinity;
          const w = (1 - smooth(1.0, 1.5, r)) * (1 - fk) * descOff;
          if (w > 0) sy -= Math.max(0, Math.tan(hi) / ty + sy - B) * w;
        }
      }
      // The chapter panel: the orbit has its own camera, so the world's panel framing (route.ts) can't move the globe,
      // and it would stand behind the panel's fog. The lens moves it beside the panel instead, shrunk to fit if need
      // be: left of it on desktops, in the strip between the top bar and the sheet on phones.
      {
        const want = journey.dialog?.kind === 'chapter' && journey.dialog.entry === te.entry.id ? 1 : 0;
        panelK = reduced ? want : panelK + (want - panelK) * (1 - Math.exp(-f.dt * 2.4));
        const box = panelK > 0.001 ? document.getElementById('chapter')?.getBoundingClientRect() : undefined;
        if (box && box.width > 0) {
          const e = panelK * panelK * (3 - 2 * panelK);
          const W = innerWidth;
          const H = innerHeight;
          const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 56;
          // The free area (CSS px), then in NDC.
          const M = 24;
          const area = portrait
            ? { x0: M, x1: W - M, y0: top + M, y1: box.top - M }
            : { x0: M, x1: box.left - M, y0: top + M, y1: H - 64 };
          const nx = (x: number) => (x / W) * 2 - 1;
          const ny = (y: number) => 1 - (y / H) * 2;
          const tx = tanY * c.aspect;
          const d = tmp2.copy(pos).negate().normalize();
          const cz = d.dot(fwd);
          const ex = d.dot(right) / cz;
          const ey = d.dot(up) / cz;
          const rt = Math.tan(Math.asin(Math.min(1, 1 / (1 + alt))));
          // The lens widening (s ≥ 1) that fits the disc's diameter into 90% of the area both ways.
          const wN = nx(area.x1) - nx(area.x0);
          const hN = ny(area.y0) - ny(area.y1);
          const s = Math.max(1, (2 * rt) / tx / (0.9 * wN), (2 * rt) / tanY / (0.9 * hN));
          const tyS = tanY * s;
          const txS = tx * s;
          const sxT = (nx(area.x0) + nx(area.x1)) / 2 - ex / txS;
          const syT = (ny(area.y0) + ny(area.y1)) / 2 - ey / tyS;
          tanY = MathUtils.lerp(tanY, tyS, e);
          fov = MathUtils.radToDeg(2 * Math.atan(tanY));
          sx = MathUtils.lerp(sx, sxT, e);
          sy = MathUtils.lerp(sy, syT, e);
        }
      }
      m4.makeBasis(right, up, tmp.copy(fwd).negate());
      cam.quaternion.setFromRotationMatrix(m4);
      cam.fov = fov;
      cam.aspect = c.aspect;
      // Near and far from the height: nothing is drawn by depth here, only clipped.
      cam.near = Math.max(alt * 0.05, 2e-7);
      cam.far = pos.length() + 8;
      cam.updateProjectionMatrix();
      cam.projectionMatrix.elements[8] = -sx;
      cam.projectionMatrix.elements[9] = -sy;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      cam.updateMatrixWorld();
      // The disc's box on screen (CSS px), for the page's country card to stand beside it.
      {
        const P = cam.projectionMatrix.elements;
        const c = tmp2.set(0, 0, 0).project(cam);
        const t = Math.tan(Math.asin(Math.min(1, 1 / (1 + alt))));
        const rx = t * P[0]!;
        const ry = t * P[5]!;
        journey.sky.disc = { x0: ((c.x - rx + 1) / 2) * innerWidth, x1: ((c.x + rx + 1) / 2) * innerWidth, y0: ((1 - c.y - ry) / 2) * innerHeight, y1: ((1 - c.y + ry) / 2) * innerHeight };
      }
    } else {
      alt = fromWorld(c);
      tanY = Math.tan(MathUtils.degToRad(c.fov) / 2);
    }
    st.alt = alt;
    const tanX = tanY * c.aspect;

    // The clouds: from the light well's top (the ceiling over the city) until well over them; thinning as the camera climbs.
    const altM = alt * R_M;
    // (And again on the way down, from 300 km: the deck comes in with the height, as it went. Reduced motion: from the
    // still over the deck on, still.)
    const cloudOn = (!reduced && u >= te.start + 40 && u < at('curve')) || u >= atv(reduced ? D.still.cloud[0] : D.keys.at(-1)!.at);
    // (In the loop the sky clears with the night: sky-grade.ts GRADE.clear, transmit.ts.)
    st.cloud = cloudOn ? (1 - smooth(20e3, 90e3, altM)) * (1 - GRADE.clear) : 0;
    // (The veil gathers as the camera goes into the deck and is whole at the swap; it clears as it comes out of the top.
    // On the way down the deck is crossed faster: whole at `land`, over a shorter span.)
    st.veil = reduced ? 0 : Math.max((1 - smooth(0, 7, Math.abs(u - at('swap')))) ** 1.5, (1 - smooth(0, 3.2, Math.abs(u - atv(D.land)))) ** 1.5);
    // Dawn: the orbit's (the sky over the limb, the deck's tops) and the world's (under the deck).
    const dawnO = smooth(atv(D.dawn[0]), atv(D.dawn[1]), u);
    const dawnW = smooth(atv(D.world[0]), atv(D.world[1]), u);
    // (The dawn's palette carries the loop's dusk, and goes as the night falls: GRADE.night, transmit.ts.)
    worldDawn(dawnW * (1 - GRADE.night));
    if (st.cloud > 0) {
      setRay(cloudMat, tanX, tanY, sx, sy, alt);
      setCloudOff(alt);
      cloudMat.uniforms.uAmount!.value = st.cloud;
      cloudMat.uniforms.uVeil!.value = st.veil;
      cloudMat.uniforms.uTime!.value = reduced ? 0 : f.time;
      const { base, top } = NIGHT_SKY.cloud;
      const hr = (altM - base) / (top - base);
      cloudMat.uniforms.uInside!.value = smooth(-0.1, 0.15, hr) * (1 - smooth(0.85, 1.1, hr));
      // (Seen from above, at night, the deck's tops are dim: lit only from below, through it. At dawn, lit from the side.)
      cloudMat.uniforms.uAbove!.value = smooth(1.05, 1.8, hr) * (1 - dawnO);
      cloudMat.uniforms.uDawn!.value = Math.max(dawnO, dawnW);
      // (Under the deck on the way down, the world drawn: its depth stops the deck and the haze at the hills.)
      const useDepth = !on && u >= atv(D.land) && !!ORBIT.depth;
      cloudMat.uniforms.uUseDepth!.value = useDepth ? 1 : 0;
      cloudMat.uniforms.uDepth!.value = useDepth ? ORBIT.depth : null;
      (cloudMat.uniforms.uNearFar!.value as Vector2).set(c.near, c.far);
      // (The world's sky colours and its sun as they stand this frame, in this frame's axes: the haze meets the sky.)
      (cloudMat.uniforms.uSkyHaze!.value as Color).copy(ctx.shared.uHaze.value);
      (cloudMat.uniforms.uSkyFog!.value as Color).copy(ctx.shared.uFog.value);
      (cloudMat.uniforms.uSkyInk!.value as Color).copy(ctx.shared.uInk.value);
      cloudMat.uniforms.uDay!.value = GRADE.day;
      const L = ctx.shared.uLightDir.value;
      (cloudMat.uniforms.uLight!.value as Vector3).copy(e).multiplyScalar(L.x).addScaledVector(nn, -L.z).addScaledVector(n, L.y).normalize();
      // (The horizon's haze: the world's view only, coming in as the camera leaves the light well. It measures a ray to
      // the sea or the deck's base, not to what it meets: on the way down, under the deck and low over the harbour, it
      // would fog Signal Hill out as if it stood kilometres off. It goes as the camera comes down out of the deck.)
      cloudMat.uniforms.uHorizon!.value = on ? 0 : smooth(te.start + 40, te.start + 50, u) * (1 - smooth(atv(D.land), atv(D.clear + 2), u));
    }
    // The HUD: the camera's real height in place of the coordinates, while the orbit scene is on.
    // (On the way down ALT stays until the camera is out of the deck's base: then Signal Hill's coordinates.)
    const altText = on || (u >= atv(D.land) && u < atv(D.clear)) ? altLabel(altM) : null;
    if (altText !== st.altText) {
      st.altText = altText;
      journey.emit('alt', altText);
    }
    // Phones: the teaser's text, for the satellites (only) to fade behind (CSS px → drawing-buffer px, y up).
    const av = journey.avoid;
    if (on && av && portrait) {
      const res = ctx.shared.uResolution.value;
      const k = f.pixelRatio;
      const pad = 10;
      avoidPx.set((av.x0 - pad) * k, res.y - (av.y1 + pad) * k, (av.x1 + pad) * k, res.y - (av.y0 - pad) * k);
      satsMat.uniforms.uPad!.value = linesMat.uniforms.uPad!.value = 64 * k;
    } else avoidPx.set(-1e6, -1e6, -1e6, -1e6);
    if (on && portrait) {
      const res = ctx.shared.uResolution.value;
      const k = f.pixelRatio;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const el of hudEls) {
        const r = el?.getBoundingClientRect();
        if (!r || !r.width) continue;
        x0 = Math.min(x0, r.left);
        y0 = Math.min(y0, r.top);
        x1 = Math.max(x1, r.right);
        y1 = Math.max(y1, r.bottom);
      }
      const pad = 10;
      if (x1 > x0) avoidHud.set((x0 - pad) * k, res.y - (y1 + pad) * k, (x1 + pad) * k, res.y - (y0 - pad) * k);
      else avoidHud.set(-1e6, -1e6, -1e6, -1e6);
      satsMat.uniforms.uPad!.value = linesMat.uniforms.uPad!.value = 64 * k;
    } else avoidHud.set(-1e6, -1e6, -1e6, -1e6);
    if (on) {
      setRay(globeMat, tanX, tanY, sx, sy, alt);
      // (Close over the city its lights would be one smooth blob of the map's texels: they come in with height.)
      globeMat.uniforms.uNearI!.value = smooth(12e3, 90e3, altM) ** 1.5;
      globeMat.uniforms.uNLMix!.value = 1 - smooth(600e3, 2500e3, altM);
      // The years' layer goes with the panel; the sun from where it nears the limb (its glow lights the air over it),
      // amber low over the limb, white as it clears; the flare where it breaks over (none under reduced motion).
      globeMat.uniforms.uData!.value = descOff;
      const m = sunMargin(g);
      globeMat.uniforms.uSunI!.value = reduced ? 0 : smooth(-2.5, 0.3, m) * dawnO;
      globeMat.uniforms.uSunWhite!.value = smooth(0.1, 1.8, m);
      globeMat.uniforms.uFlare!.value = reduced ? 0 : Math.exp(-(((u - path.flareU - 0.5) / 0.9) ** 2));
      globeMat.uniforms.uDawn!.value = dawnO;
      // (The band: a thin arc from orbit, a sky low down.)
      globeMat.uniforms.uDawnW!.value = MathUtils.lerp(0.1, 0.012, smooth(4e3, 250e3, altM));
      st.sun = m;
      (linesMat.uniforms.uCam!.value as Vector3).copy(pos);
      // (Low over the Earth the haze takes the far coasts well before the horizon: none is left alone on the limb.)
      linesMat.uniforms.uLimb!.value = MathUtils.lerp(0.5, 0.12, smooth(2e6, 2e7, altM));
      // The lines: a little fainter far out, where they crowd.
      // (Under the deck's tops the clouds hide the ground: the lines come in only once clear of them, as the lights do.)
      linesMat.uniforms.uI!.value = MathUtils.lerp(0.95, 0.6, smooth(1e6, 30e6, altM)) * smooth(12e3, 40e3, altM);
      (satsMat.uniforms.uCam!.value as Vector3).copy(pos);
      satsMat.uniforms.uTime!.value = reduced ? 0 : f.time;
      satsMat.uniforms.uDpr!.value = f.pixelRatio;
      satsMat.uniforms.uI!.value = smooth(3e6, 20e6, altM);
    }
    years(u, on, reduced, f.pixelRatio);
  };

  /**
   * The years over the globe (step 2), all from the date (scroll): the countries' glow, the shells, the launches'
   * streaks and sparks, Sputnik's ring, the HUD's year and the finding. Reduced motion: whole years in still frames (the
   * state at each year's end), no streaks, sparks, ring or flash.
   */
  const years = (u: number, on: boolean, reduced: boolean, dpr: number) => {
    // (From the pass: the rise ends at 40 + rise vh, where the globe stands.)
    const passOn = on && u >= te.start + 40 + NIGHT_SKY.rise && u < atv(D.out);
    let date = dateAt(u);
    if (reduced && sky) date = Math.min(sky.meta.end.year, Math.floor(date) + 0.9999);
    // (The page's country card follows the date.)
    if (date !== st.date && journey.sky.on) journey.emit('skyDate', date);
    st.date = date;
    const showOn = passOn && !!sky;
    if (journey.sky.on !== showOn) {
      journey.sky.on = showOn;
      journey.emit('sky', showOn);
    }
    const year = showOn ? dateLabel(sky!, date) : null;
    if (year !== last.year) {
      last.year = year;
      journey.emit('year', year);
    }
    const finding = showOn && date >= sky!.meta.end.year - 1e-4;
    if (finding !== last.finding) {
      last.finding = finding;
      journey.emit('finding', finding);
    }
    if (!sky || !on) {
      streakGeo.instanceCount = sparkGeo.instanceCount = 0;
      globeMat.uniforms.uRingA!.value = 0;
      return;
    }
    const { type, orbit, hover } = journey.sky;
    satsMat.uniforms.uDate!.value = date;
    satsMat.uniforms.uType!.value = type;
    satsMat.uniforms.uOrbit!.value = orbit;
    satsMat.uniforms.uEmph!.value = type !== 0 || orbit !== 0 ? 1 : 0;
    // The launches are satellites going up: dim under a filter that leaves the satellites out.
    const lk = (reduced ? 0 : type === 2 || type === 3 ? 0.22 : 1) * (1 - smooth(atv(D.out), atv(D.out + 8), u));
    streakMat.uniforms.uI!.value = lk;
    sparkMat.uniforms.uI!.value = lk;

    // Sputnik: the ring and its owner's flash.
    const first = sky.meta.first;
    const age = (date - first.year) / RING.life;
    const ringA = reduced || age < 0 || age > 1 ? 0 : (1 - age) ** 1.6 * smooth(0, 0.04, age);
    globeMat.uniforms.uRingA!.value = ringA;
    if (ringA > 0) {
      const c = sky.meta.countries[first.country]!;
      const v = globeMat.uniforms.uRing!.value as Vector4;
      normalAt(c.lat!, c.lon!, tmp);
      v.set(tmp.x, tmp.y, tmp.z, RING.reach * Math.sqrt(age));
    }
    const flash = reduced || age < 0 ? 0 : Math.exp(-Math.max(0, age) * 3);

    // The countries' glow: log of the objects owned to the date (under the filter), over the most any country holds at
    // the catalogue's end (the same filter), so the scale is fixed and the growth shows.
    const key = `${date.toFixed(4)}|${type}|${orbit}|${hover}|${flash.toFixed(3)}`;
    if (key !== last.key) {
      last.key = key;
      const fk = `${type},${orbit}`;
      let top = maxOf.get(fk);
      if (top === undefined) {
        top = 1;
        for (let c = 0; c < sky.nc - 1; c++) top = Math.max(top, filtered(c, sky.meta.end.year, type, orbit));
        maxOf.set(fk, top);
      }
      const lt = Math.log1p(top);
      glowBytes.fill(0);
      // The objects under the filter to the date, all owners (International too): the panel's count line.
      let total = 0;
      for (let c = 0; c < sky.nc; c++) total += filtered(c, date, type, orbit);
      const n = Math.round(total);
      if (n !== last.count) {
        last.count = n;
        journey.emit('skyCount', n);
      }
      for (let c = 0; c < sky.nc - 1; c++) {
        const v = filtered(c, date, type, orbit);
        const o = (c + 1) * 4;
        glowBytes[o] = Math.round(255 * Math.min(1, Math.log1p(v) / lt));
        glowBytes[o + 1] = c === hover ? 255 : 0;
        glowBytes[o + 2] = c === first.country ? Math.round(255 * flash) : 0;
      }
      glowLut.needsUpdate = true;
    }

    // The launches alive at the date (launched within a lifetime before it), newest first, up to the cap; the orbit
    // filter keeps those whose first payload went to that orbit.
    const L = sky.launch;
    let i1 = 0;
    let i0 = 0;
    if (!reduced) {
      i1 = upper(L.date, date);
      i0 = upper(L.date, date - STREAK.life);
    }
    const pk = `${i0}|${i1}|${orbit}`;
    if (pk !== last.pool) {
      last.pool = pk;
      let k = 0;
      const O = aO.array as Float32Array;
      const E = aE.array as Float32Array;
      const P = aL.array as Float32Array;
      for (let i = i1 - 1; i >= i0 && k < cap; i--) {
        if (orbit !== 0 && L.orbit[i] !== orbit - 1) continue;
        O.set(launchO.subarray(i * 3, i * 3 + 3), k * 3);
        E.set(launchE.subarray(i * 3, i * 3 + 3), k * 3);
        const pl = L.payloads[i]!;
        P[k * 4] = L.date[i]!;
        P[k * 4 + 1] = 0.35 + 0.65 * Math.min(1, Math.log1p(pl) / Math.log(61));
        P[k * 4 + 2] = hash01(i);
        P[k * 4 + 3] = pl;
        k++;
      }
      for (const a of [aO, aE, aL]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, k * a.itemSize);
        a.needsUpdate = true;
      }
      streakGeo.instanceCount = sparkGeo.instanceCount = k;
      st.alive = k;
    }
    pathUniforms.uDate.value = date;
    pathUniforms.uCam.value.copy(cam.position);
    sparkMat.uniforms.uDpr!.value = dpr;
    // (Phones: clear of the teaser's text and the HUD, as the shells.)
    streakMat.uniforms.uPad!.value = sparkMat.uniforms.uPad!.value = satsMat.uniforms.uPad!.value;
  };
  /** The first index whose date is past d (dates ascending). */
  const upper = (a: Float32Array, d: number) => {
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (a[m]! <= d) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  // ?debug: the years' state (review and FPS runs).
  Object.defineProperty(journey, '__sky', { configurable: true, get: () => ({ date: st.date, label: sky ? dateLabel(sky, st.date) : null, streaks: st.alive, cap, shellPoints: sats.geometry.getAttribute('aBirth')?.count ?? 0, on: journey.sky.on }) });

  return {
    root: new Group(),
    picks: [],
    update,
    dispose() {
      ORBIT.draw = null;
      ORBIT.on = false;
      worldDawn(0);
      if (st.altText !== null) journey.emit('alt', null);
      cloudRT.dispose();
      journey.sky.on = false;
      journey.sky.pick = journey.sky.info = null;
      journey.emit('sky', false);
      journey.emit('year', null);
      journey.emit('finding', false);
      (globeMat.uniforms.uIds!.value as Texture | null)?.dispose();
      glowLut.dispose();
      for (const o of [globe, lines, sats, cloud, comp, streaks, sparks]) {
        o.geometry.dispose();
        (o.material as ShaderMaterial).dispose();
      }
      (globeMat.uniforms.uLights!.value as Texture | null)?.dispose();
      (globeMat.uniforms.uLightsNL!.value as Texture | null)?.dispose();
    },
  };
}

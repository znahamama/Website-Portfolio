import {
  AdditiveBlending,
  BackSide,
  Color,
  DoubleSide,
  FrontSide,
  MathUtils,
  ShaderMaterial,
  Uniform,
  Vector2,
  Vector3,
  type IUniform,
} from 'three';
import type { Tokens } from './tokens';

/**
 * Shared uniforms: one object, referenced by every material, so the scene
 * updates fog, time and cursor once per frame.
 */
export function createShared(t: Tokens) {
  return {
    uTime: { value: 0 },
    uInk: { value: t.ink.clone() },
    uFog: { value: t.fog.clone() },
    uHaze: { value: t.haze.clone() },
    uWire: { value: t.wire.clone() },
    uAccent: { value: t.accent.clone() },
    uLightDir: { value: new Vector3(0.62, 0.32, 0.42).normalize() },
    uFogDensity: new Uniform(0.002),
    uFogFloor: { value: 140 },
    uResolution: { value: new Vector2(1, 1) },
    uMouse: { value: new Vector2(0.5, 0.5) },
    uMouseHole: { value: 0 },
    uDrift: { value: new Vector2(0, 0) },
  } satisfies Record<string, IUniform>;
}
export type Shared = ReturnType<typeof createShared>;

export function applyTokens(shared: Shared, t: Tokens) {
  shared.uInk.value.copy(t.ink);
  shared.uFog.value.copy(t.fog);
  shared.uHaze.value.copy(t.haze);
  shared.uWire.value.copy(t.wire);
  shared.uAccent.value.copy(t.accent);
}

const COMMON = /* glsl */ `
uniform float uTime;
uniform vec3 uInk, uFog, uHaze, uWire, uAccent, uLightDir;
uniform float uFogDensity, uFogFloor, uMouseHole;
uniform vec2 uResolution, uMouse, uDrift;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

// Sky and fog share one colour function, so fogged geometry dissolves into the sky exactly.
vec3 skyColor(vec3 dir) {
  float h = dir.y;
  vec3 c = mix(uHaze, uFog, smoothstep(0.0, 0.2, h));
  c = mix(c, uInk, smoothstep(0.1, 0.7, h));
  c = mix(c, uFog * 0.85, smoothstep(0.0, -0.3, h));
  float sun = max(dot(dir, uLightDir), 0.0);
  c += uHaze * (0.22 * pow(sun, 5.0) + 0.18 * pow(sun, 48.0));
  return c;
}


`;

/* ───────────── Structure: terrain + tower, wireframe → solid in one pass ───────────── */

const STRUCTURE_VERT = /* glsl */ `
attribute vec3 bary;
#ifdef USE_SHADE
attribute float shade;
#endif
varying vec3 vBary;
#ifndef VERTICAL
varying vec3 vGrade;
#endif
varying vec3 vWorld;
varying float vShade;
void main() {
  vBary = bary;
  #ifndef VERTICAL
  vGrade = normal;
  #endif
  #ifdef USE_SHADE
  vShade = shade;
  #else
  vShade = 1.0;
  #endif
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const STRUCTURE_FRAG = /* glsl */ `
${COMMON}
uniform vec3 uBase;
uniform vec3 uOrigin;      // build/draw origin (tower foot)
uniform float uDraw;       // draw-in front (metres along the axis)
uniform float uBuild;      // solid front (metres along the axis)
uniform float uScan;
uniform float uSoft;       // width of the transition (metres)
uniform float uNoiseAmp;   // irregularity of the fronts (metres)
uniform float uLineWidth;  // pixels
uniform float uContours;   // 0..1
varying vec3 vBary;
#ifndef VERTICAL
varying vec3 vGrade;
#endif
varying vec3 vWorld;
varying float vShade;

void main() {
  vec3 wp = vWorld;
  #ifdef VERTICAL
  float axis = wp.y - uOrigin.y;
  #else
  float axis = length(wp.xz - uOrigin.xz);
  #endif
  float n = vnoise(wp * (0.9 / max(uNoiseAmp, 1.0))) * uNoiseAmp;

  // Draw-in: the wire appears behind a moving front.
  float drawEdge = uDraw - axis - n;
  float drawn = smoothstep(0.0, uSoft * 0.5, drawEdge);
  // Build: faces fill in behind a second front.
  float buildEdge = uBuild - axis - n;
  float solid = smoothstep(0.0, uSoft, buildEdge);
  float scanEdge = uScan - axis - n;
  float front = exp(-abs(scanEdge) / (uSoft * 0.85)) * step(0.0, uScan);
  float scanned = smoothstep(0.0, uSoft, scanEdge);

  // Single-pass wireframe from barycentrics, constant pixel width.
  float m = min(min(vBary.x, vBary.y), vBary.z);
  float line = 1.0 - smoothstep(0.0, fwidth(m) * uLineWidth, m);

  vec3 V = cameraPosition - wp;
  float dist = length(V);
  V /= dist;
  vec3 sky = skyColor(-V);

  // Flat-shaded, soft light.
  vec3 N = normalize(cross(dFdx(wp), dFdy(wp)));
  if (dot(N, V) < 0.0) N = -N;
  #ifndef VERTICAL
  N = normalize(mix(N,normalize(vGrade),0.45));
  #endif
  float diff = max(dot(N, uLightDir), 0.0);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 base = uBase * vShade;
  #ifdef VERTICAL
  // Project onto the wall tangent so the courses also follow the octagon.
  vec2 tangent = normalize(vec2(N.z, -N.x) + vec2(1e-6));
  float row = axis / 0.39;
  float along = dot(wp.xz, tangent) / 0.85;
  vec2 stone = vec2(along + 0.5 * mod(floor(row), 2.0), row);
  vec2 joint = 0.5 - abs(fract(stone) - 0.5);
  vec2 aa = max(fwidth(vec2(along,row)), vec2(0.001));
  vec2 inside = smoothstep(vec2(0.015) - aa * 0.5, vec2(0.045) + aa * 0.5, joint);
  float detail = (1.0 - smoothstep(0.28, 0.8, max(aa.x, aa.y))) * (1.0 - abs(N.y));
  base *= 1.0 + detail * smoothstep(0.62, 0.7, vShade) *
    (0.04 * (hash13(vec3(floor(stone), 4.0)) - 0.5) - 0.12 * (1.0 - inside.x * inside.y));
  #else
  // Terrain: steep faces read as darker rock, high ground slightly lighter.
  base *= mix(0.62, 1.0, smoothstep(0.55, 0.9, N.y)) * (0.85 + 0.3 * smoothstep(0.0, 180.0, wp.y));
  #endif
  vec3 lit = base * (0.1 + 0.2 * hemi + 1.15 * diff);
  lit += uHaze * 0.1 * pow(1.0 - max(dot(N, V), 0.0), 3.0); // fog wrap on silhouettes

  #ifdef VERTICAL
  lit += uWire * line * 0.16 * (0.4 + diff);
  lit += mix(uHaze, uWire, 0.4) * 0.22 * pow(1.0 - max(dot(N, V), 0.0), 3.0) * (0.35 + 0.65 * smoothstep(-0.2, 0.8, N.y));
  #else
  // Footprint in the tower's local frame (12 degrees west of north).
  vec2 local = mat2(0.97815, -0.20791, 0.20791, 0.97815) * (wp.xz - uOrigin.xz);
  float block = length(max(abs(local) - vec2(5.2,4.6), 0.0));
  float turret = max(0.0, length(local - vec2(4.4,3.8)) - 2.85);
  lit *= 1.0 - 0.44 * exp(-min(block, turret) / 1.6);
  #endif
  if (uContours > 0.0 && wp.y > 2.0) {
    float cy = wp.y / 10.0;
    float c = abs(fract(cy - 0.5) - 0.5) / max(fwidth(cy), 1e-4);
    lit += uWire * 0.14 * uContours * (1.0 - smoothstep(0.0, 1.2, c)) * (1.0 - smoothstep(1500.0, 4500.0, dist));
  }

  // Unbuilt faces take the sky colour: invisible against it, but they hide the back lines.
  vec3 face = mix(sky, lit, max(0.22 * scanned, solid));
  #ifdef VERTICAL
  vec3 wire = mix(uWire, uWire * 0.5 + lit * 0.4, solid);
  float wireAmt = line * drawn * mix(0.75, 0.2, solid);
  #else
  vec3 wire = mix(uWire, uWire * 0.9 + lit * 0.2, solid);
  float wireAmt = line * drawn * mix(0.75, 0.22 * (1.0 - smoothstep(0.07, 0.2, fwidth(m))) * (1.0 - smoothstep(1800.0, 5000.0, dist)), solid);
  #endif
  vec3 col = mix(face, wire, wireAmt);
  col += uWire * front * drawn * 0.85 * (1.0 - solid);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

export function structureMaterial(shared: Shared, base: Color, opts: { vertical: boolean; shade: boolean }) {
  return new ShaderMaterial({
    uniforms: {
      ...shared,
      uBase: { value: base.clone() },
      uOrigin: { value: new Vector3() },
      uDraw: { value: 0 },
      uBuild: { value: 0 },
      uScan: { value: -1 },
      uSoft: { value: opts.vertical ? 1.6 : 70 },
      uNoiseAmp: { value: opts.vertical ? 1.2 : 90 },
      uLineWidth: { value: 1.15 },
      uContours: { value: opts.vertical ? 0 : 1 },
    },
    defines: { ...(opts.vertical ? { VERTICAL: '' } : {}), ...(opts.shade ? { USE_SHADE: '' } : {}) },
    vertexShader: STRUCTURE_VERT,
    fragmentShader: STRUCTURE_FRAG,
    side: opts.vertical ? DoubleSide : FrontSide,
  });
}

/* ───────────── Sky ───────────── */

export function skyMaterial(shared: Shared) {
  return new ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
        vec4 p = projectionMatrix * viewMatrix * vec4(cameraPosition + vDir * 10000.0, 1.0);
        gl_Position = p.xyww; // on the far plane
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        // Slow fog banks drifting across the horizon.
        float n = vnoise(vec3(d.x * 3.0 + uTime * 0.01 + uDrift.x * 0.4, d.y * 9.0, d.z * 3.0 + uDrift.y * 0.4));
        c *= 0.93 + 0.14 * n * (1.0 - smoothstep(0.0, 0.5, abs(d.y)));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: BackSide,
    depthWrite: false,
  });
}

/* ───────────── Water ───────────── */

export function waterMaterial(shared: Shared, water: Color) {
  return new ShaderMaterial({
    uniforms: {
      ...shared,
      uWater: { value: water.clone() },
      uOrigin: { value: new Vector3() },
      uDraw: { value: 0 },
      uBuild: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      uniform vec3 uWater, uOrigin;
      uniform float uDraw, uBuild;
      varying vec3 vWorld;
      float h(vec2 p) {
        return vnoise(vec3(p * 0.045 + vec2(uTime * 0.05, uTime * 0.02), uTime * 0.05)) * 0.6
             + vnoise(vec3(p * 0.13 - vec2(uTime * 0.04, -uTime * 0.07), uTime * 0.08)) * 0.4;
      }
      void main() {
        vec3 wp = vWorld;
        vec3 V = cameraPosition - wp;
        float dist = length(V);
        V /= dist;
        vec3 sky = skyColor(-V);
        float r = length(wp.xz - uOrigin.xz);

        // Ripple normal from finite differences; flattened with distance (no shimmer far out).
        float e = 1.5;
        float amp = 0.55 * (1.0 - smoothstep(300.0, 2500.0, dist));
        vec3 N = normalize(vec3((h(wp.xz - vec2(e, 0)) - h(wp.xz + vec2(e, 0))) * amp, 1.0,
                                (h(wp.xz - vec2(0, e)) - h(wp.xz + vec2(0, e))) * amp));
        vec3 R = reflect(-V, N);
        float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 solidCol = mix(uWater, skyColor(R) * 0.75, fres);
        solidCol += uHaze * 0.35 * pow(max(dot(R, uLightDir), 0.0), 60.0);

        float solid = smoothstep(0.0, 140.0, uBuild - r);
        // Before it's built: a faint survey grid on the sea.
        vec2 g = wp.xz / 40.0;
        vec2 gw = abs(fract(g - 0.5) - 0.5) / fwidth(g);
        float grid = (1.0 - smoothstep(0.0, 1.0, min(gw.x, gw.y))) * smoothstep(0.0, 120.0, uDraw - r);
        grid *= 1.0 - smoothstep(600.0, 2200.0, dist);

        vec3 col = mix(sky, solidCol, solid);
        col = mix(col, uWire, grid * 0.22 * (1.0 - solid));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/* ───────────── Points: the survey cloud that carries the first beat ───────────── */

export function pointsMaterial(shared: Shared) {
  return new ShaderMaterial({
    uniforms: {
      ...shared,
      uOrigin: { value: new Vector3() },
      uDraw: { value: 0 },
      uBuild: { value: 0 },
      uSize: { value: 1.6 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      uniform float uSize, uPixelRatio;
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vec3 toCam = normalize(cameraPosition - w.xyz);
        w.xyz += toCam * 1.5; // sit just in front of the surface
        vWorld = w.xyz;
        vec4 mv = viewMatrix * w;
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * uPixelRatio * clamp(400.0 / -mv.z, 0.7, 1.6);
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      uniform vec3 uOrigin;
      uniform float uDraw, uBuild;
      varying vec3 vWorld;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        if (dot(c, c) > 0.25) discard;
        float r = length(vWorld.xz - uOrigin.xz);
        float n = vnoise(vWorld * 0.01) * 90.0;
        float drawn = smoothstep(0.0, 60.0, uDraw - r - n);
        float solid = smoothstep(0.0, 70.0, uBuild - r - n);
        float dist = length(cameraPosition - vWorld);
        float a = drawn * (1.0 - solid);
        if (a < 0.01) discard;
        gl_FragColor = vec4(uWire * a * 0.75, 1.0);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}

/* ───────────── The lit window (HDR, blooms) ───────────── */

export function windowMaterial(shared: Shared) {
  return new ShaderMaterial({
    uniforms: { ...shared, uOn: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      uniform float uOn;
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        float dist = length(cameraPosition - vWorld);
        // Mullion: a darker vertical bar down the middle.
        float mull = smoothstep(0.035, 0.06, abs(vUv.x - 0.5));
        float flick = 0.94 + 0.06 * vnoise(vec3(uTime * 3.0, 0.0, 0.0));
        vec3 c = mix(uFog * 0.14, uAccent * (5.5 * flick), uOn) * mix(0.35, 1.0, mull);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    toneMapped: false,
  });
}

/**
 * Bearing of the signal cone: the great-circle initial bearing from Signal Hill
 * (47.57° N, 52.68° W) to Poldhu, Cornwall (50.03° N, 5.26° W) is about 67.5°,
 * i.e. 22.5° north of east. Radians from +x (east) towards -z (north).
 */
export const SIGNAL_BEARING = MathUtils.degToRad(22.5);
/** Half-angle of the cone. */
export const SIGNAL_HALF_ANGLE = MathUtils.degToRad(26);

/**
 * The Morse "S" as wavefronts on the sea: a flat sector lying on the water,
 * opening towards Cornwall. Each dot is a thin arc that rolls out over the water
 * towards the horizon. Only a narrow leading edge glows, with a faint tail behind.
 * Kept under the bloom threshold, so it reads as a trace, not a light source.
 */
export function waveMaterial(shared: Shared) {
  return new ShaderMaterial({
    uniforms: {
      uAccent: shared.uAccent,
      uStrength: { value: 0 },
      uPhase: { value: 0 },
      uCentre: { value: new Vector2() },
      uBearing: { value: SIGNAL_BEARING },
      uHalf: { value: SIGNAL_HALF_ANGLE },
    },
    vertexShader: /* glsl */ `
      varying vec2 vXZ;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vXZ = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAccent;
      uniform vec2 uCentre;
      uniform float uStrength, uPhase, uBearing, uHalf;
      varying vec2 vXZ;
      const float SPEED = 520.0;   // metres per second of story time
      void main() {
        vec2 d = vXZ - uCentre;
        float r = length(d);
        // Angle from the cone axis; world -z is north.
        float a = abs(atan(-d.y, d.x) - uBearing);
        float cone = 1.0 - smoothstep(0.25 * uHalf, uHalf, a);
        // About one screen pixel in metres at this point of the sea.
        float px = max(fwidth(r), 0.25);
        float sum = 0.0;
        for (int i = 0; i < 3; i++) {
          // Three onsets two dot lengths apart; three silent units after dot three.
          float age = mod(uPhase - float(i) * 0.64 + 2.56, 2.56);
          // Arcs arrive from the horizon (Poldhu) and roll in toward the hill.
          float behind = r - (1500.0 - age * SPEED);  // > 0 behind the front (farther out)
          float w = behind > 0.0 ? 1.3 * px : 0.6 * px;
          float edge = exp(-(behind * behind) / (w * w));
          float tail = behind > 0.0 ? 0.22 * exp(-behind / (14.0 * px)) : 0.0;
          float envelope = smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(1.5, 2.4, age));
          sum += (edge + tail) * envelope;
        }
        // Fade in off the shore and out towards the horizon.
        float reach = smoothstep(150.0, 380.0, r) * (1.0 - smoothstep(900.0, 1500.0, r));
        gl_FragColor = vec4(uAccent * (sum * cone * reach * uStrength * 0.6), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });
}

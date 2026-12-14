import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MathUtils,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { Shared } from '../signal/materials';

/**
 * Two point lights for one-shot moments, shared by the terrain and the landmarks
 * that opt in: a soft pool (the beam's light sweeping the ground beneath it) and a
 * short flash (a muzzle flash). Colours are premultiplied by intensity; black is off.
 */
export function createLights() {
  return {
    uPoolPos: { value: new Vector3() },
    uPoolColor: { value: new Color(0, 0, 0) },
    uPoolRadius: { value: 10 },
    uFlashPos: { value: new Vector3() },
    uFlashColor: { value: new Color(0, 0, 0) },
    uFlashRange: { value: 12 },
    // Cabot Tower's morning (sky-grade.ts): the low sun's warm light on the faces turned to it, the sky's cool fill on
    // the others (premultiplied; black at night).
    uDaySun: { value: new Color(0, 0, 0) },
    uDaySky: { value: new Color(0, 0, 0) },
  };
}
export type Lights = ReturnType<typeof createLights>;

const LIGHTS_DECL = /* glsl */ `
uniform vec3 uPoolPos, uPoolColor, uFlashPos, uFlashColor, uDaySun, uDaySky;
uniform float uPoolRadius, uFlashRange;
`;
const LIGHTS_APPLY = /* glsl */ `
  {
    // The pool: a soft disc of light on whatever lies beneath it (by horizontal distance).
    vec3 Lp = uPoolPos - wp;
    float dp = length(Lp.xz) / max(uPoolRadius, 0.001);
    float pool = exp(-dp * dp * 2.2) * (0.4 + 0.6 * max(dot(N, normalize(Lp)), 0.0));
    // The flash: a point light with a soft inverse-square falloff.
    vec3 Lf = uFlashPos - wp;
    float df = length(Lf);
    float fq = 1.0 + df * df / (uFlashRange * uFlashRange);
    float flash = (0.25 + 0.75 * max(dot(N, Lf / max(df, 0.001)), 0.0)) / (fq * fq);
    vec3 albedo = base * 1.6 + 0.06;
    col += (uPoolColor * pool + uFlashColor * flash) * albedo * max(solid, 0.35);
    // The morning: warm where the sun reaches a face, cool sky light where it doesn't (more on faces turned up).
    // (Wrapped: the low sun grazes the tops and the slopes turned its way; the faces turned from it stay in the cool.)
    float sunL = clamp((dot(N, uLightDir) + 0.3) / 1.3, 0.0, 1.0);
    col += (uDaySun * sunL + uDaySky * (0.45 + 0.55 * max(N.y, 0.0)) * (1.0 - sunL)) * base * solid;
  }
`;

/**
 * Adds the scene lights to one of the lab's structure materials without touching
 * the lab: the fragment source is copied with two light terms injected before its
 * output (it shares the material's uniforms, so the lights stay live).
 */
export function withLights<M extends ShaderMaterial>(material: M, lights: Lights): M {
  const mark = 'gl_FragColor = vec4(col, 1.0);';
  const src = material.fragmentShader;
  if (!src.includes(mark) || !src.includes('void main()')) throw new Error('withLights: unexpected structure shader');
  material.fragmentShader = src.replace('void main()', LIGHTS_DECL + '\nvoid main()').replace(mark, LIGHTS_APPLY + mark);
  Object.assign(material.uniforms, lights);
  material.needsUpdate = true;
  return material;
}

/** The structure shader's face normal from screen derivatives (the lab's line), and the journey's guarded one. */
export const DERIV_N = 'vec3 N = normalize(cross(dFdx(wp), dFdy(wp)));';
export const SAFE_N = 'vec3 N = safeNormal(cross(dFdx(wp), dFdy(wp)));';

/**
 * The journey's copy of the lab's shaders without its two NaN sources (Memorial found them; every stop shares them):
 *  - 1 − N·V raised to a power: where the view meets a face head-on N·V rounds to just over 1, and pow() of a
 *    negative base is NaN. Clamped to 0..1.
 *  - the face normal from screen derivatives: where a pixel's step rounds to nothing (kilometres from the origin, a
 *    face edge-on) the cross product is 0 and normalize(0) is NaN. Guarded (straight up).
 * One NaN pixel is enough: bloom's mip chain spreads it into a black box. Injected by string; the lab's shader source is
 * not edited (the lab keeps its own).
 */
export function nanSafe<M extends ShaderMaterial>(material: M): M {
  const src = material.fragmentShader;
  let out = src.replaceAll('max(dot(N, V), 0.0)', 'clamp(dot(N, V), 0.0, 1.0)');
  if (out.includes(DERIV_N))
    out = out
      .replace(DERIV_N, SAFE_N)
      .replace('void main()', 'vec3 safeNormal(vec3 c) { float l = dot(c, c); return l > 1e-24 ? c * inversesqrt(l) : vec3(0.0, 1.0, 0.0); }\nvoid main()');
  if (out !== src) {
    material.fragmentShader = out;
    material.needsUpdate = true;
  }
  return material;
}

/**
 * Lifts a structure material's dark side (for small, detailed props seen against
 * the light, such as the guns): a hemisphere fill, a fog-lit rim on silhouettes,
 * and a stronger wire on solid faces so feature edges stay legible. Monochrome:
 * the fill takes the base tone, the rim the haze/wire. Injected by string, like
 * withLights; the lab's shader source is not edited.
 */
export function withEdges<M extends ShaderMaterial>(material: M, o: { fill: number; rim: number; wire: number }): M {
  const lit = 'vec3 lit = base * (0.1 + 0.2 * hemi + 1.15 * diff);';
  const wire = 'float wireAmt = line * drawn * mix(0.75, 0.2, solid);';
  const src = material.fragmentShader;
  if (!src.includes(lit) || !src.includes(wire)) throw new Error('withEdges: unexpected structure shader');
  material.fragmentShader = src
    .replace('void main()', 'uniform float uFill, uRim, uSolidWire;\nvoid main()')
    .replace(
      lit,
      lit +
        '\n  lit += base * uFill * (0.55 + 0.45 * hemi);' +
        '\n  lit += mix(uHaze, uWire, 0.45) * uRim * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.2) * (0.5 + 0.5 * hemi);',
    )
    .replace(wire, 'float wireAmt = line * drawn * mix(0.75, uSolidWire, solid);');
  Object.assign(material.uniforms, { uFill: { value: o.fill }, uRim: { value: o.rim }, uSolidWire: { value: o.wire } });
  material.needsUpdate = true;
  return material;
}

/**
 * Glowing points: the beam's head and trail, the shot and its trajectory, the
 * muzzle flash. Per-point brightness and size attributes; HDR above 1 blooms
 * (the head, the flash), below 1 stays a trace (trails), as in the lab.
 */
export function glowMaterial(color: { value: Color }, color2?: { value: Color }) {
  return new ShaderMaterial({
    uniforms: { uColor: color, uColor2: color2 ?? color, uPixelRatio: { value: 1 }, uGain: { value: 1 }, uHeight: { value: 900 }, uMax: { value: 0.8 } },
    defines: color2 ? { USE_TINT: '' } : {},
    vertexShader: /* glsl */ `
      attribute float aGlow;
      attribute float aSize;
      #ifdef USE_TINT
      attribute float aTint;
      varying float vTint;
      #endif
      uniform float uPixelRatio, uHeight, uMax;
      varying float vGlow;
      void main() {
        #ifdef USE_TINT
        vTint = aTint;
        #endif
        vGlow = aGlow;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // aSize > 0: pixels; aSize < 0: metres (perspective).
        float px = aSize > 0.0 ? aSize : -aSize * projectionMatrix[1][1] * 0.5 * uHeight / -mv.z;
        // Capped well under the GPU's point size limit (a sprite clamped there shows a hard rim).
        // uMax: the largest sprite, as a fraction of the viewport height (default 0.8).
        gl_PointSize = clamp(px, 0.0, uMax * uHeight) * uPixelRatio;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uColor2;
      uniform float uGain;
      varying float vGlow;
      #ifdef USE_TINT
      varying float vTint;
      #endif
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = dot(c, c) * 4.0;
        if (r > 1.0 || vGlow <= 0.0) discard;
        // Soft to zero at the rim, so big HDR sprites never show an edge.
        float a = exp(-r * 3.5) * (1.0 - r) * (1.0 - r);
        vec3 col = uColor;
        #ifdef USE_TINT
        col = mix(uColor, uColor2, vTint);
        #endif
        // Hot cores run towards white.
        col = mix(col, vec3(1.0, 0.96, 0.88) * length(col), smoothstep(4.0, 14.0, vGlow) * exp(-r * 6.0));
        gl_FragColor = vec4(col * vGlow * uGain * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
}

/**
 * Cannon smoke: instanced billboards. The burst rolls forward out of the muzzle as
 * a fast, turbulent puff, slows, then swells, rises a little and drifts inland on
 * the breeze, thinning into the fog over about twelve seconds. A few puffs leave
 * the vent first (the priming). Fog-coloured, lit by the flash for its first
 * instant; under reduced motion the scene holds one frozen moment.
 * Drawn on the LATE layer (after the depth-based harbour fog; see JourneyScene).
 */
export function createSmoke(shared: Shared, count: number, seed = 7) {
  const geo = new InstancedBufferGeometry();
  const quad = new PlaneGeometry(1, 1);
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  const dir = new Float32Array(count * 3);
  const spd = new Float32Array(count);
  const rnd = new Float32Array(count);
  const delay = new Float32Array(count);
  const vent = new Float32Array(count);
  let s = seed;
  const rand = () => ((s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    const kind = i % 10; // 0: vent wisp; 1: back ring; else the forward burst
    const a = rand() * Math.PI * 2;
    const v =
      kind === 0
        ? new Vector3(-0.1 + 0.2 * rand(), 1, (rand() - 0.5) * 0.4)
        : kind === 1
          ? new Vector3(-0.15, Math.sin(a) * 1.3, Math.cos(a) * 1.3)
          : new Vector3(1, Math.sin(a) * (0.12 + 0.42 * rand()), Math.cos(a) * (0.12 + 0.42 * rand()));
    v.normalize();
    dir.set([v.x, v.y, v.z], i * 3);
    spd[i] = kind === 0 ? 0.6 + 0.8 * rand() : kind === 1 ? 3 + 3 * rand() : 9 + 26 * rand() * rand() + 4 * rand();
    rnd[i] = rand();
    delay[i] = kind === 0 ? rand() * 0.18 : rand() * 0.09;
    vent[i] = kind === 0 ? 1 : 0;
  }
  geo.setAttribute('aDir', new InstancedBufferAttribute(dir, 3));
  geo.setAttribute('aSpeed', new InstancedBufferAttribute(spd, 1));
  geo.setAttribute('aSeed', new InstancedBufferAttribute(rnd, 1));
  geo.setAttribute('aDelay', new InstancedBufferAttribute(delay, 1));
  geo.setAttribute('aVent', new InstancedBufferAttribute(vent, 1));
  geo.instanceCount = count;
  const mat = new ShaderMaterial({
    uniforms: {
      ...shared,
      /** Seconds since the gun went off (the vent wisp starts uLead earlier). */
      uT: { value: -1 },
      uLead: { value: 0.25 },
      uMuzzle: { value: new Vector3() },
      uVent: { value: new Vector3() },
      uAxis: { value: new Vector3(1, 0, 0) },
      uWind: { value: new Vector3(0.35, 0, -0.22) },
      uFire: { value: new Color() },
      uFlash: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aDir;
      attribute float aSpeed, aSeed, aDelay, aVent;
      uniform float uT, uLead;
      uniform vec3 uMuzzle, uVent, uAxis, uWind;
      varying vec2 vUv;
      varying float vAge, vSeed, vVent, vNear;
      void main() {
        float age = uT + aVent * uLead - aDelay;
        vAge = age;
        vSeed = aSeed;
        vVent = aVent;
        vUv = uv;
        if (uT < -uLead || age <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        // Muzzle frame: x along the barrel.
        vec3 side = normalize(cross(uAxis, vec3(0.0, 1.0, 0.0)));
        vec3 up = cross(side, uAxis);
        vec3 d = uAxis * aDir.x + up * aDir.y + side * aDir.z;
        // Strong drag: the burst rolls out fast and stops within a few metres.
        float k = 2.6;
        float travel = aSpeed * (1.0 - exp(-age * k)) / k;
        // Turbulent roll: each puff circles the axis a little as it slows.
        float roll = (1.0 - exp(-age * 1.5)) * (0.8 + 1.2 * aSeed) * (1.0 - aVent);
        float ang = aSeed * 6.2832 + age * 0.9;
        vec3 centre = (aVent > 0.5 ? uVent : uMuzzle) + d * travel
          + (up * cos(ang) + side * sin(ang)) * roll
          + vec3(0.0, (0.18 + 0.3 * aVent) * age, 0.0) + uWind * age * (0.6 + 0.4 * aSeed);
        float grow = 1.0 - exp(-age * (0.35 + 0.35 * aSeed));
        float size = (aVent > 0.5 ? 0.25 + 1.4 * grow : 0.5 + 5.5 * grow) * (0.7 + 0.6 * aSeed);
        vec4 mv = viewMatrix * vec4(centre, 1.0);
        float spin = aSeed * 6.2832 + age * 0.2 * (aSeed - 0.5);
        vec2 q = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * position.xy;
        mv.xy += q * size;
        // A puff the camera is inside or right behind would fill the frame: fade it out close up.
        vNear = smoothstep(1.0 + 0.4 * size, 3.0 + 1.2 * size, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uFog, uHaze, uWire, uFire;
      uniform float uFlash;
      varying vec2 vUv;
      varying float vAge, vSeed, vVent, vNear;
      float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec2 c = vUv - 0.5;
        float r = length(c) * 2.0;
        float n = n2(c * 3.5 + vSeed * 17.0 + vAge * 0.3) * 0.6 + n2(c * 8.0 - vSeed * 9.0 + vAge * 0.15) * 0.4;
        // The noise shapes the edge; the plain radial term keeps it off the quad's border (no straight edges).
        float puff = smoothstep(1.0, 0.2, r + (n - 0.5) * 0.6) * smoothstep(1.0, 0.72, r);
        // Dense at first, thinning as it swells, gone into the fog by about 12 s.
        float life = smoothstep(0.0, 0.05, vAge) * (1.0 - smoothstep(0.8, 7.5, vAge)) / (1.0 + 0.5 * vAge);
        float a = puff * life * (vVent > 0.5 ? 0.3 : 0.7) * vNear;
        if (a < 0.004) discard;
        // Dense grey as it leaves the bore, then grey-white as it rolls out and thins into the fog.
        float pale = smoothstep(0.1, 1.2, vAge);
        vec3 col = mix(mix(uHaze * 0.8, uWire * 0.45, 0.3 * n), mix(uHaze, uWire, 0.4 + 0.15 * n), pale);
        // Orange only while the muzzle flash lights it (and the hot gas of its first few hundredths of a second).
        col += uFire * (1.6 * uFlash + 0.8 * exp(-vAge * 30.0)) * (1.0 - vVent);
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
  });
  return { geometry: geo, material: mat, quad };
}

/**
 * The shockwave: a camera-facing ring that leaves the muzzle and pushes out
 * through the fog in a fraction of a second, its edge bright and thin, the air it
 * has passed briefly lit. One quad.
 */
export function createShockwave(shared: Shared) {
  const geo = new PlaneGeometry(2, 2);
  const mat = new ShaderMaterial({
    uniforms: {
      ...shared,
      uCentre: { value: new Vector3() },
      uRadius: { value: 0 },
      /** The ring's largest on-screen radius, as a fraction of the viewport's shorter side. */
      uMaxFrac: { value: 0.3 },
      uI: { value: 0 },
      uFire: { value: new Color() },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uCentre;
      uniform vec2 uResolution;
      uniform float uRadius, uMaxFrac;
      varying vec2 vP;
      varying float vFade;
      void main() {
        vP = position.xy;
        vec4 mv = viewMatrix * vec4(uCentre, 1.0);
        // On screen the ring grows to at most uMaxFrac of the viewport's shorter side (a soft
        // limit), and fades as it saturates and as it nears the camera, so a close camera (phones)
        // never sees a hard arc sweep across the frame.
        float depth = max(-mv.z, 0.5);
        float pxPerM = projectionMatrix[1][1] * 0.5 * uResolution.y / depth;
        float maxR = uMaxFrac * min(uResolution.x, uResolution.y) / pxPerM;
        float r = maxR * (1.0 - exp(-uRadius / maxR));
        vFade = (1.0 - 0.6 * smoothstep(0.6, 0.95, r / maxR)) * (1.0 - smoothstep(0.5, 0.9, uRadius / depth));
        mv.xy += position.xy * r;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uHaze, uFire;
      uniform float uI;
      varying vec2 vP;
      varying float vFade;
      void main() {
        float r = length(vP);
        if (r > 1.0 || uI <= 0.0) discard;
        // A soft front (no hard rim), falling to zero at the quad's edge.
        float edge = exp(-pow((0.9 - r) / 0.09, 2.0)) * smoothstep(1.0, 0.86, r);
        float inner = smoothstep(0.4, 0.9, r) * smoothstep(1.0, 0.86, r) * 0.05;
        vec3 col = mix(uHaze * 1.4, uFire, 0.35) * (edge + inner) * uI * vFade;
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  return { geometry: geo, material: mat };
}

/**
 * A splash: water thrown up where something hits the surface, all motion in the
 * shader from one clock (uT, seconds since the impact; < 0 hides it).
 *  - streaks: fast jets up from the impact, each drawn from its position a moment
 *    ago to now, so it stretches along its velocity and thins as it slows;
 *  - crown: droplets leaving in a ring at 30–60°, arcing up and falling back,
 *    gone where they meet the water;
 *  - mist: a few large, dim, soft sprites that rise slowly, drift with the wind
 *    and fade (normal blending, the haze colour).
 * Two meshes (additive water, normal mist), both for the late layer (they write
 * no depth). Physical scale: metres and seconds.
 */
export function createSplash(shared: Shared, o: { streaks: number; crown: number; mist: number; seed?: number }) {
  let seed = o.seed ?? 23;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const quad = new PlaneGeometry(2, 2);

  // Water: streaks (kind 0) and the crown (kind 1).
  const nWater = o.streaks + o.crown;
  const vel = new Float32Array(nWater * 3);
  const info = new Float32Array(nWater * 4); // kind, delay (s), width (m), tail (s)
  for (let i = 0; i < nWater; i++) {
    const a = rand() * Math.PI * 2;
    if (i < o.streaks) {
      // Near-vertical jets, the tallest in the middle.
      const up = 10 + 12 * rand() ** 1.5;
      const out = 0.4 + 2.4 * rand();
      vel.set([Math.cos(a) * out, up, Math.sin(a) * out], i * 3);
      info.set([0, rand() * 0.12, 0.22 + 0.3 * rand(), 0.16 + 0.1 * rand()], i * 4);
    } else {
      const el = MathUtils.degToRad(30 + 30 * rand());
      const speed = 7 + 7 * rand();
      vel.set([Math.cos(a) * Math.cos(el) * speed, Math.sin(el) * speed, Math.sin(a) * Math.cos(el) * speed], i * 3);
      info.set([1, 0.04 + rand() * 0.1, 0.16 + 0.16 * rand(), 0.05 + 0.03 * rand()], i * 4);
    }
  }
  const waterGeo = new InstancedBufferGeometry();
  waterGeo.index = quad.index;
  waterGeo.setAttribute('position', quad.getAttribute('position'));
  waterGeo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  waterGeo.setAttribute('aInfo', new InstancedBufferAttribute(info, 4));
  waterGeo.instanceCount = nWater;
  const common = {
    uOrigin: { value: new Vector3() },
    uT: { value: -1 },
    uRes: shared.uResolution,
  };
  const water = new ShaderMaterial({
    uniforms: { ...common, uWire: shared.uWire, uHaze: shared.uHaze, uGain: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 aVel;
      attribute vec4 aInfo;
      uniform vec3 uOrigin;
      uniform float uT;
      uniform vec2 uRes;
      varying vec2 vQ;
      varying float vA;
      const float G = 9.8;
      vec3 at(float t) { return uOrigin + aVel * t + vec3(0.0, -0.5 * G * t * t, 0.0); }
      void main() {
        float t = uT - aInfo.y;
        // Streaks die as they slow at the top of their rise; droplets where they meet the water.
        float rise = aVel.y / G;
        float life = aInfo.x < 0.5 ? rise * 1.25 : 2.0 * rise;
        vec3 head = at(t);
        if (t <= 0.0 || t >= life || head.y < uOrigin.y - 0.2) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec3 tail = at(max(0.0, t - aInfo.w));
        vec4 h = projectionMatrix * viewMatrix * vec4(head, 1.0);
        vec4 b = projectionMatrix * viewMatrix * vec4(tail, 1.0);
        if (h.w <= 0.1 || b.w <= 0.1) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec2 hs = h.xy / h.w * uRes * 0.5;
        vec2 bs = b.xy / b.w * uRes * 0.5;
        vec2 d = hs - bs;
        float L = length(d);
        vec2 dir = L > 1e-3 ? d / L : vec2(0.0, 1.0);
        vec2 n = vec2(-dir.y, dir.x);
        // Width: metres in perspective, at least about a pixel (fainter then, not thinner).
        float wpx = aInfo.z * projectionMatrix[1][1] * 0.5 * uRes.y / h.w;
        float w = max(wpx, 1.2);
        float k = position.x * 0.5 + 0.5;
        // Tapered: full width at the head, a thread at the tail.
        vec2 p = mix(bs, hs + dir * w * 0.5, k) + n * position.y * w * 0.5 * mix(0.25, 1.0, k);
        gl_Position = vec4(p / (uRes * 0.5) * h.w, h.z, h.w);
        vQ = position.xy;
        float age = t / life;
        vA = (wpx / w) * (aInfo.x < 0.5 ? (1.0 - age * age) * smoothstep(0.0, 0.05, t) : (1.0 - age) * 0.9);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uWire, uHaze;
      uniform float uGain;
      varying vec2 vQ;
      varying float vA;
      void main() {
        // Brightest at the head, soft across.
        float across = 1.0 - vQ.y * vQ.y;
        float along = smoothstep(-1.0, 0.6, vQ.x) * (0.35 + 0.65 * smoothstep(-0.2, 0.9, vQ.x));
        float a = across * along * vA;
        if (a <= 0.003) discard;
        vec3 col = mix(uHaze, uWire, 0.7) * 1.5;
        gl_FragColor = vec4(col * a * uGain, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });

  // Mist.
  const mvec = new Float32Array(o.mist * 4); // dir x, dir z, delay, size
  for (let i = 0; i < o.mist; i++) {
    const a = rand() * Math.PI * 2;
    const r = rand();
    mvec.set([Math.cos(a) * (0.3 + r), Math.sin(a) * (0.3 + r), 0.1 + 0.6 * rand(), 0.4 + 0.6 * rand()], i * 4);
  }
  const mistGeo = new InstancedBufferGeometry();
  mistGeo.index = quad.index;
  mistGeo.setAttribute('position', quad.getAttribute('position'));
  mistGeo.setAttribute('aMist', new InstancedBufferAttribute(mvec, 4));
  mistGeo.instanceCount = o.mist;
  const mist = new ShaderMaterial({
    uniforms: { ...common, uFog: shared.uFog, uHaze: shared.uHaze, uWind: { value: new Vector3(1.6, 0, 0.6) }, uLife: { value: 4.5 } },
    vertexShader: /* glsl */ `
      attribute vec4 aMist;
      uniform vec3 uOrigin, uWind;
      uniform float uT, uLife;
      uniform vec2 uRes;
      varying vec2 vQ;
      varying float vA;
      varying vec2 vSeed;
      void main() {
        vSeed = aMist.xy * 7.0 + aMist.w * 3.0;
        float t = uT - aMist.z;
        if (t <= 0.0 || t >= uLife) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        // Spreads out of the impact, rises, slows; the wind takes it.
        float spread = 1.0 - exp(-t * 1.4);
        vec3 c = uOrigin + vec3(aMist.x, 0.0, aMist.y) * 12.0 * spread + vec3(0.0, 1.5 + 6.0 * spread * aMist.w, 0.0) + uWind * t;
        float size = aMist.w * (2.5 + 5.5 * spread);
        vec4 h = projectionMatrix * viewMatrix * vec4(c, 1.0);
        vec2 px = vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * size;
        gl_Position = h + vec4(position.xy * px, 0.0, 0.0);
        vQ = position.xy;
        vA = smoothstep(0.0, 0.5, t) * (1.0 - smoothstep(uLife * 0.35, uLife, t));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uFog, uHaze;
      varying vec2 vQ;
      varying float vA;
      varying vec2 vSeed;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        float r = dot(vQ, vQ);
        if (r > 1.0) discard;
        // Wisps, not discs: the sprite broken up by a little noise of its own.
        float wisp = 0.45 + 0.55 * n2(vQ * 2.3 + vSeed) * n2(vQ * 4.7 - vSeed);
        float a = exp(-r * 3.0) * (1.0 - r) * wisp * vA * 0.22;
        gl_FragColor = vec4(mix(uFog, uHaze, 0.6) * 1.2, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    toneMapped: false,
  });

  const waterMesh = new Mesh(waterGeo, water);
  const mistMesh = new Mesh(mistGeo, mist);
  for (const m of [waterMesh, mistMesh]) m.frustumCulled = false;
  waterMesh.renderOrder = 8;
  mistMesh.renderOrder = 7;
  return {
    water: waterMesh,
    mist: mistMesh,
    /** Seconds since the impact (< 0: hidden), at a point on the water. */
    set(t: number, origin: Vector3) {
      water.uniforms.uT!.value = t;
      mist.uniforms.uT!.value = t;
      water.uniforms.uOrigin!.value.copy(origin);
      mist.uniforms.uOrigin!.value.copy(origin);
      const on = t >= 0 && t < 6;
      waterMesh.visible = mistMesh.visible = on;
    },
    dispose() {
      quad.dispose();
      waterGeo.dispose();
      mistGeo.dispose();
      water.dispose();
      mist.dispose();
    },
  };
}

/**
 * A glowing ribbon along a polyline (the cannon ball's trail): one continuous strip,
 * extruded in screen space so it keeps at least a pixel of width at any distance,
 * tapered from `uWidth` (device px) at the head to a thread at the tail, and
 * fading towards the tail. Points are written by the caller (setPoints), head last.
 * Additive and unfogged: for the late layer.
 */
export function createRibbon(shared: Shared, n: number, color: { value: Color }, color2: { value: Color }) {
  const geo = new BufferGeometry();
  const pos = new Float32Array(n * 2 * 3);
  const next = new Float32Array(n * 2 * 3);
  const k = new Float32Array(n * 2);
  const side = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    k[i * 2] = k[i * 2 + 1] = i / (n - 1);
    side[i * 2] = -1;
    side[i * 2 + 1] = 1;
  }
  const index: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  geo.setIndex(index);
  const aPos = new BufferAttribute(pos, 3);
  const aNext = new BufferAttribute(next, 3);
  geo.setAttribute('position', aPos);
  geo.setAttribute('aNext', aNext);
  geo.setAttribute('aK', new BufferAttribute(k, 1));
  geo.setAttribute('aSide', new BufferAttribute(side, 1));
  const mat = new ShaderMaterial({
    uniforms: { uRes: shared.uResolution, uWidth: { value: 8 }, uColor: color, uColor2: color2, uGain: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 aNext;
      attribute float aK, aSide;
      uniform vec2 uRes;
      uniform float uWidth;
      varying float vK, vSide, vA;
      void main() {
        vK = aK;
        vSide = aSide;
        vec4 c = projectionMatrix * viewMatrix * vec4(position, 1.0);
        vec4 m = projectionMatrix * viewMatrix * vec4(aNext, 1.0);
        if (c.w <= 0.05 || m.w <= 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; return; }
        vec2 cs = c.xy / c.w * uRes * 0.5;
        vec2 ms = m.xy / m.w * uRes * 0.5;
        vec2 d = ms - cs;
        float L = length(d);
        vec2 dir = L > 1e-4 ? d / L : vec2(1.0, 0.0);
        vec2 nrm = vec2(-dir.y, dir.x);
        float w = uWidth * mix(0.1, 1.0, pow(aK, 1.6));
        float wd = max(w, 1.4);
        vA = w / wd;
        vec2 p = cs + nrm * aSide * wd * 0.5;
        gl_Position = vec4(p / (uRes * 0.5) * c.w, c.z, c.w);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uColor2;
      uniform float uGain;
      varying float vK, vSide, vA;
      void main() {
        float across = exp(-vSide * vSide * 2.6) * (1.0 - vSide * vSide);
        float along = pow(vK, 1.7);
        float a = across * along * vA * uGain;
        if (a <= 0.003) discard;
        // Hot near the ball, the accent's glow along the tail.
        vec3 col = mix(uColor2 * 0.9, uColor * 2.2, smoothstep(0.75, 1.0, vK));
        gl_FragColor = vec4(col * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    // The strip's winding on screen follows its direction: draw both faces.
    side: DoubleSide,
  });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  return {
    mesh,
    material: mat,
    /** Writes the ribbon's points (tail first, head last) from a sampler over 0..1. */
    setPoints(at: (k: number, out: Vector3) => Vector3) {
      const v = new Vector3();
      const w = new Vector3();
      for (let i = 0; i < n; i++) {
        at(i / (n - 1), v);
        // The neighbour towards the head (the head's own: towards the tail; only the line matters).
        at(i < n - 1 ? (i + 1) / (n - 1) : (i - 1) / (n - 1), w);
        for (const j of [i * 2, i * 2 + 1]) {
          v.toArray(pos, j * 3);
          w.toArray(next, j * 3);
        }
      }
      aPos.needsUpdate = aNext.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Dust kicked off the ground by the blast: a few dim, soft sprites that spread low
 * and fast from a point, rise a little and settle into the fog in under two
 * seconds. Normal blending, the haze colour; for the late layer. uT: seconds since
 * the blast (< 0 hides it).
 */
export function createDust(shared: Shared, count: number, seed = 41) {
  let s = seed;
  const rand = () => ((s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296);
  const quad = new PlaneGeometry(2, 2);
  const v = new Float32Array(count * 4); // dir x, dir z, delay, seed
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    v.set([Math.cos(a), Math.sin(a), rand() * 0.06, rand()], i * 4);
  }
  const geo = new InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('aDust', new InstancedBufferAttribute(v, 4));
  geo.instanceCount = count;
  const mat = new ShaderMaterial({
    uniforms: { uFog: shared.uFog, uHaze: shared.uHaze, uOrigin: { value: new Vector3() }, uPush: { value: new Vector3() }, uT: { value: -1 } },
    vertexShader: /* glsl */ `
      attribute vec4 aDust;
      uniform vec3 uOrigin, uPush;
      uniform float uT;
      varying vec2 vQ;
      varying float vA, vSeed;
      void main() {
        vSeed = aDust.w;
        float t = uT - aDust.z;
        if (t <= 0.0 || t >= 1.9) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float spread = 1.0 - exp(-t * 4.0);
        vec3 dir = vec3(aDust.x, 0.0, aDust.y);
        // Pushed out mostly ahead of the gun (the blast), and back under the carriage (the recoil).
        float push = 0.5 + 0.5 * max(0.0, dot(dir, uPush));
        vec3 c = uOrigin + dir * (0.4 + 3.2 * spread * push * (0.6 + 0.6 * aDust.w)) + vec3(0.0, 0.15 + 0.7 * spread * aDust.w, 0.0);
        float size = 0.35 + 1.3 * spread * (0.6 + 0.5 * aDust.w);
        vec4 h = projectionMatrix * viewMatrix * vec4(c, 1.0);
        gl_Position = h + vec4(position.xy * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * size, 0.0, 0.0);
        vQ = position.xy;
        vA = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.5, 1.9, t));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uFog, uHaze;
      varying vec2 vQ;
      varying float vA, vSeed;
      void main() {
        float r = dot(vQ, vQ);
        if (r > 1.0) discard;
        float a = exp(-r * 3.0) * (1.0 - r) * vA * (0.22 + 0.12 * vSeed);
        gl_FragColor = vec4(mix(uFog, uHaze, 0.75) * 1.1, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    toneMapped: false,
  });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return {
    mesh,
    set(t: number, origin: Vector3, push: Vector3) {
      mat.uniforms.uT!.value = t;
      mat.uniforms.uOrigin!.value.copy(origin);
      mat.uniforms.uPush!.value.copy(push);
      mesh.visible = t >= 0 && t < 2;
    },
    dispose() {
      quad.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}

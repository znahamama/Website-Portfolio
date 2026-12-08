import {
  AdditiveBlending,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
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
  };
}
export type Lights = ReturnType<typeof createLights>;

const LIGHTS_DECL = /* glsl */ `
uniform vec3 uPoolPos, uPoolColor, uFlashPos, uFlashColor;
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
        '\n  lit += mix(uHaze, uWire, 0.45) * uRim * pow(1.0 - max(dot(N, V), 0.0), 2.2) * (0.5 + 0.5 * hemi);',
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
    uniforms: { uColor: color, uColor2: color2 ?? color, uPixelRatio: { value: 1 }, uGain: { value: 1 }, uHeight: { value: 900 } },
    defines: color2 ? { USE_TINT: '' } : {},
    vertexShader: /* glsl */ `
      attribute float aGlow;
      attribute float aSize;
      #ifdef USE_TINT
      attribute float aTint;
      varying float vTint;
      #endif
      uniform float uPixelRatio, uHeight;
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
        gl_PointSize = max(px, 0.0) * uPixelRatio;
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
      varying float vAge, vSeed, vVent;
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
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uFog, uHaze, uWire, uFire;
      uniform float uFlash;
      varying vec2 vUv;
      varying float vAge, vSeed, vVent;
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
        float a = puff * life * (vVent > 0.5 ? 0.3 : 0.7);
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
      uI: { value: 0 },
      uFire: { value: new Color() },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uCentre;
      uniform float uRadius;
      varying vec2 vP;
      void main() {
        vP = position.xy;
        vec4 mv = viewMatrix * vec4(uCentre, 1.0);
        mv.xy += position.xy * uRadius;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uHaze, uFire;
      uniform float uI;
      varying vec2 vP;
      void main() {
        float r = length(vP);
        if (r > 1.0 || uI <= 0.0) discard;
        float edge = exp(-pow((1.0 - r) / 0.035, 2.0)) * smoothstep(1.0, 0.97, r);
        float inner = smoothstep(0.5, 1.0, r) * 0.06;
        vec3 col = mix(uHaze * 1.4, uFire, 0.35) * (edge + inner) * uI;
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
  return { geometry: geo, material: mat };
}

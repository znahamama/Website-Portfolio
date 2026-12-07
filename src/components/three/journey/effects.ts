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
 * Glowing points: the beam's head and trail, the shot and its trajectory, the
 * muzzle flash. Per-point brightness and size attributes; HDR above 1 blooms
 * (the head, the flash), below 1 stays a trace (trails), as in the lab.
 */
export function glowMaterial(color: { value: Color }) {
  return new ShaderMaterial({
    uniforms: { uColor: color, uPixelRatio: { value: 1 }, uGain: { value: 1 }, uHeight: { value: 900 } },
    vertexShader: /* glsl */ `
      attribute float aGlow;
      attribute float aSize;
      uniform float uPixelRatio, uHeight;
      varying float vGlow;
      void main() {
        vGlow = aGlow;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // aSize > 0: pixels; aSize < 0: metres (perspective).
        float px = aSize > 0.0 ? aSize : -aSize * projectionMatrix[1][1] * 0.5 * uHeight / -mv.z;
        gl_PointSize = max(px, 0.0) * uPixelRatio;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uGain;
      varying float vGlow;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = dot(c, c) * 4.0;
        if (r > 1.0 || vGlow <= 0.0) discard;
        float a = exp(-r * 3.5);
        gl_FragColor = vec4(uColor * vGlow * uGain * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  });
}

/**
 * Cannon smoke: instanced billboards that leave the muzzle, slow, rise, swell and
 * drift into the fog. Fog-coloured, so it dissolves into the haze; under
 * reduced motion the scene holds one frozen moment.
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
  let s = seed;
  const rand = () => ((s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    // Mostly forward (along +x of the muzzle frame), in a widening cone; a few kick back as the ring cloud.
    const back = i % 7 === 0;
    const a = rand() * Math.PI * 2;
    const spread = back ? 1.2 : 0.18 + 0.35 * rand();
    const v = new Vector3(back ? -0.2 : 1, Math.sin(a) * spread, Math.cos(a) * spread).normalize();
    dir.set([v.x, v.y, v.z], i * 3);
    spd[i] = back ? 2 + 2 * rand() : 7 + 16 * rand();
    rnd[i] = rand();
    delay[i] = rand() * 0.12;
  }
  geo.setAttribute('aDir', new InstancedBufferAttribute(dir, 3));
  geo.setAttribute('aSpeed', new InstancedBufferAttribute(spd, 1));
  geo.setAttribute('aSeed', new InstancedBufferAttribute(rnd, 1));
  geo.setAttribute('aDelay', new InstancedBufferAttribute(delay, 1));
  geo.instanceCount = count;
  const mat = new ShaderMaterial({
    uniforms: {
      ...shared,
      uT: { value: -1 },
      uMuzzle: { value: new Vector3() },
      uAxis: { value: new Vector3(1, 0, 0) },
      uFire: { value: new Color() },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aDir;
      attribute float aSpeed, aSeed, aDelay;
      uniform float uT;
      uniform vec3 uMuzzle, uAxis;
      varying vec2 vUv;
      varying float vAge, vSeed;
      void main() {
        float age = uT - aDelay;
        vAge = age;
        vSeed = aSeed;
        vUv = uv;
        if (age <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        // Muzzle frame: x along the barrel.
        vec3 side = normalize(cross(uAxis, vec3(0.0, 1.0, 0.0)));
        vec3 up = cross(side, uAxis);
        vec3 d = uAxis * aDir.x + up * aDir.y + side * aDir.z;
        float travel = aSpeed * (1.0 - exp(-age * 1.7)) / 1.7;
        vec3 wind = vec3(0.55, 0.0, -0.35) * age;     // a light sea breeze, inland
        vec3 centre = uMuzzle + d * travel + vec3(0.0, 0.32 * age, 0.0) + wind;
        float size = (0.5 + 5.5 * (1.0 - exp(-age * 0.55))) * (0.7 + 0.6 * aSeed);
        vec4 mv = viewMatrix * vec4(centre, 1.0);
        float spin = aSeed * 6.2832 + age * 0.15 * (aSeed - 0.5);
        vec2 q = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * position.xy;
        mv.xy += q * size;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uFog, uHaze, uWire, uFire;
      uniform float uTime;
      varying vec2 vUv;
      varying float vAge, vSeed;
      float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec2 c = vUv - 0.5;
        float r = length(c) * 2.0;
        float n = n2(c * 3.5 + vSeed * 17.0 + vAge * 0.25) * 0.6 + n2(c * 8.0 - vSeed * 9.0) * 0.4;
        float puff = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.55);
        float life = smoothstep(0.0, 0.08, vAge) * (1.0 - smoothstep(1.5, 7.5, vAge));
        float a = puff * life * 0.62;
        if (a < 0.004) discard;
        vec3 col = mix(uHaze * 1.05, uWire * 0.55, 0.35 * n);
        // The first instant is lit by the flash.
        col += uFire * 2.2 * exp(-vAge * 9.0);
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
  });
  return { geometry: geo, material: mat, quad };
}

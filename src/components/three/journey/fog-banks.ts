import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { Uniform, type PerspectiveCamera } from 'three';
import type { Shared } from '../signal/materials';

/**
 * Fog banks: low, patchy fog lying on the water (from the sea to TOP metres),
 * drifting slowly with the wind, so ships slip in and out of it and the radar's
 * sweep glows through it as if searching. Ray-marched through that slab only, in
 * a few steps, against the scene's depth; the shared fog colours. How much there
 * is comes from route.ts (`banks` keys, eased like the fog density): none until
 * the harbour. Composited right after the lab's harbour fog (signal/fog.ts, not
 * edited) and before the late layer, so tags, smoke and spray stay crisp over it.
 */
const TOP = 18;
const fragment = /* glsl */ `
  uniform vec3 uFog, uHaze, eye;
  uniform mat4 inverseProjection, cameraWorld;
  uniform float uTime, uAmount;
  float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
  }
  // Banks: a few hundred metres across, with ragged edges; thicker low down.
  float bank(vec3 p) {
    vec2 q = p.xz / 210.0 + uTime * vec2(0.0075, 0.0028);
    float n = 0.68 * n2(q) + 0.32 * n2(q * 2.7 + vec2(3.1, -1.7) - uTime * vec2(0.006, 0.0));
    // Sparse wisps over open water (J3: the water between wide banks read as dark stains).
    float cover = smoothstep(0.56, 0.8, n);
    float height = 1.0 - smoothstep(${(TOP * 0.25).toFixed(1)}, ${TOP.toFixed(1)}, p.y + (n - 0.5) * 10.0);
    return cover * height;
  }
  void mainImage(const in vec4 color, const in vec2 uv, const in float depth, out vec4 result) {
    if (uAmount <= 0.001) { result = color; return; }
    vec4 hit = inverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec3 ray = mat3(cameraWorld) * (hit.xyz / hit.w);
    float end = length(ray);
    ray /= end;
    // Where the ray is inside the slab between the sea and TOP.
    float t0 = 0.0, t1 = end;
    if (abs(ray.y) > 1e-4) {
      float a = (0.0 - eye.y) / ray.y, b = (${TOP.toFixed(1)} - eye.y) / ray.y;
      t0 = max(t0, min(a, b));
      t1 = min(t1, max(a, b));
    } else if (eye.y < 0.0 || eye.y > ${TOP.toFixed(1)}) t1 = -1.0;
    t1 = min(t1, 4200.0);
    if (t1 <= t0) { result = color; return; }
    // Six steps across it, jittered per pixel (no banding), denser near the camera.
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float trans = 1.0;
    float prev = t0;
    for (int i = 0; i < 6; ++i) {
      float s = (float(i) + jit) / 6.0;
      float t = mix(t0, t1, s * s * 0.6 + s * 0.4);
      float next = mix(t0, t1, ((float(i) + 1.0) / 6.0) * ((float(i) + 1.0) / 6.0) * 0.6 + ((float(i) + 1.0) / 6.0) * 0.4);
      float d = bank(eye + ray * t) * 0.034;
      trans *= exp(-d * (next - prev));
      prev = next;
    }
    // Capped, so the sweep and the ships always show through as glows and shapes.
    float k = (1.0 - trans) * 0.6 * uAmount;
    // Faintly lit grey, like the smoke and the intro's banks. A bank never darkens what lies under
    // it (over the lit water a darker fog read as stains): it only lifts it towards its own tone.
    vec3 fog = mix(uFog, uHaze, 0.7) * 1.35;
    result = vec4(mix(color.rgb, max(color.rgb, fog), k), color.a);
  }`;

export class FogBanks extends Effect {
  constructor(camera: PerspectiveCamera, shared: Shared) {
    super('FogBanks', fragment, {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, Uniform>([
        ['uFog', shared.uFog as unknown as Uniform],
        ['uHaze', shared.uHaze as unknown as Uniform],
        ['uTime', shared.uTime as unknown as Uniform],
        ['eye', new Uniform(camera.position)],
        ['inverseProjection', new Uniform(camera.projectionMatrixInverse)],
        ['cameraWorld', new Uniform(camera.matrixWorld)],
        ['uAmount', new Uniform(0)],
      ]),
    });
  }
  set amount(v: number) {
    this.uniforms.get('uAmount')!.value = v;
  }
}

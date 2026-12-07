import { BlendFunction, Effect } from 'postprocessing';
import { Uniform } from 'three';
import type { Shared } from '../signal/materials';

/**
 * The fog bank: while a HUD dialog (chapter panel, route map) is open, the fog
 * thickens across that side of the frame, so its text sits on grey fog instead of
 * a box. Full screen, it is also the "retune" that covers a jump along the route.
 * Drifting wisps keep it alive; it is composited with the harbour fog, before
 * bloom and tone mapping, so it shares the scene's own fog colour.
 */
const fragment = /* glsl */ `
  uniform vec3 uFog, uHaze, uInk;
  uniform float uTime, uAmount, uRetune, uSide, uAspect;
  float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { return 0.55 * n2(p) + 0.3 * n2(p * 2.1 + 3.7) + 0.15 * n2(p * 4.3 - 1.3); }
  void mainImage(const in vec4 color, const in vec2 uv, out vec4 result) {
    if (uAmount <= 0.0 && uRetune <= 0.0) { result = color; return; }
    vec2 p = vec2(uv.x * uAspect, uv.y);
    float w = fbm(p * 3.0 + vec2(uTime * 0.018, -uTime * 0.006));
    // Side 0: the right of the frame (desktop panel). Side 1: the bottom (phone sheet).
    float edge = uSide < 0.5 ? smoothstep(0.42, 0.62, uv.x + (w - 0.5) * 0.12)
                             : smoothstep(0.86, 0.66, uv.y + (w - 0.5) * 0.08);
    vec3 fog = mix(uFog, uHaze, 0.12 + 0.22 * w) * (0.92 + 0.12 * w);
    float k = max(uAmount * edge * (0.9 + 0.1 * w), uRetune);
    result = vec4(mix(color.rgb, fog, k), color.a);
  }`;

export class FogBank extends Effect {
  constructor(shared: Shared) {
    super('FogBank', fragment, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, Uniform>([
        // The shared colour and time uniforms, by reference (accent swaps and time stay in sync).
        ['uFog', shared.uFog as unknown as Uniform],
        ['uHaze', shared.uHaze as unknown as Uniform],
        ['uInk', shared.uInk as unknown as Uniform],
        ['uTime', shared.uTime as unknown as Uniform],
        ['uAmount', new Uniform(0)],
        ['uRetune', new Uniform(0)],
        ['uSide', new Uniform(0)],
        ['uAspect', new Uniform(1)],
      ]),
    });
  }
  set(amount: number, retune: number, side: 0 | 1, aspect: number) {
    this.uniforms.get('uAmount')!.value = amount;
    this.uniforms.get('uRetune')!.value = retune;
    this.uniforms.get('uSide')!.value = side;
    this.uniforms.get('uAspect')!.value = aspect;
  }
}

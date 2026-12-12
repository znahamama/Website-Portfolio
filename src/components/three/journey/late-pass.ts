import { Pass, type EffectComposer } from 'postprocessing';
import type { Camera, Object3D, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';

/**
 * The late layer: soft transparent effects that write no depth (cannon smoke,
 * splash spray). The harbour fog (lab, signal/fog.ts) fogs each pixel by the
 * depth buffer, so an effect drawn in the main pass is fogged as if it stood at
 * whatever lies behind it: against the sky it vanished at the terrain's
 * silhouette (the hard top edge in J1b's smoke burst). These objects live on
 * LATE_LAYER only, which the main camera does not see, and this pass draws them
 * after the fog, depth-tested against the scene.
 */
export const LATE_LAYER = 1;

const registry = new Set<Object3D>();

/** Puts an object on the late layer (and keeps it off the main pass). */
export function late<T extends Object3D>(o: T): T {
  o.layers.set(LATE_LAYER);
  registry.add(o);
  return o;
}
export function unlate(o: Object3D) {
  registry.delete(o);
}

function shown(o: Object3D | null): boolean {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return Boolean(o?.parent);
}

export class LatePass extends Pass {
  constructor(
    private readonly composer: EffectComposer,
    scene: Scene,
    camera: Camera,
  ) {
    super('LatePass', scene, camera);
    this.needsSwap = false;
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget) {
    let any = false;
    for (const o of registry) if (shown(o)) any = true;
    if (!any) return;
    const scene = this.scene!;
    const camera = this.camera!;
    // The composer keeps the scene's depth in a stable target (the ping-pong buffers
    // swap depth attachments); copy it into the buffer we draw into.
    const depth = (this.composer as unknown as { depthRenderTarget: WebGLRenderTarget | null }).depthRenderTarget;
    if (depth) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const props = renderer.properties;
      renderer.setRenderTarget(inputBuffer);
      const src = (props.get(depth) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer;
      const dst = (props.get(inputBuffer) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
      gl.blitFramebuffer(0, 0, depth.width, depth.height, 0, 0, inputBuffer.width, inputBuffer.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      // three's state cache still believes inputBuffer is bound: reset it so the next bind is real.
      renderer.setRenderTarget(null);
    }
    const mask = camera.layers.mask;
    camera.layers.set(LATE_LAYER);
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.render(scene, camera);
    camera.layers.mask = mask;
  }
}

/**
 * ?debug: the NaN pixel detector. After the late layer (everything the scene draws, before the fog bank and bloom), on
 * request it reads the frame's HDR buffer back and counts non-finite pixels (a half float with every exponent bit set:
 * NaN or ±Inf). One such pixel is enough for bloom's mip chain to spread it into a black box. A pass-through otherwise.
 */
export class NanProbe extends Pass {
  /** Set by journey.nanCheck(); resolved with the next frame's count. */
  request: ((r: { nan: number; pixels: number; first: [number, number] | null }) => void) | null = null;
  constructor() {
    super('NanProbe');
    this.needsSwap = false;
  }
  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget) {
    const done = this.request;
    if (!done) return;
    this.request = null;
    const { width: w, height: h } = inputBuffer;
    const px = new Uint16Array(w * h * 4);
    renderer.readRenderTargetPixels(inputBuffer, 0, 0, w, h, px);
    let nan = 0;
    let first: [number, number] | null = null;
    for (let i = 0; i < w * h; i++) {
      for (let c = 0; c < 3; c++) {
        if ((px[i * 4 + c]! & 0x7c00) === 0x7c00) {
          nan++;
          first ??= [i % w, h - 1 - Math.floor(i / w)];
          break;
        }
      }
    }
    done({ nan, pixels: w * h, first });
  }
}

import { Pass } from 'postprocessing';
import type { WebGLRenderer, WebGLRenderTarget } from 'three';

/**
 * The orbit layer (the night sky, landmarks/night-sky.ts): a second scene in Earth radii, drawn by this pass in place of
 * the world once the rise has gone through the cloud layer, and the cloud layer itself (over the world below it, over the
 * orbit scene above it). The landmark sets `draw` when it loads and `on` each frame; JourneyScene hides the world's
 * scene while `on` (nothing of it is drawn, so the terrain and the city cost nothing up there).
 *
 * The pass sits after the late layer and before the fog bank (dialogs), bloom and grading, so both scenes share them.
 */
export const ORBIT: {
  /** The orbit scene replaces the world this frame. */
  on: boolean;
  /** Draws the orbit scene and/or the clouds into the frame (set by the landmark; null when nothing to draw). */
  draw: ((renderer: WebGLRenderer, target: WebGLRenderTarget) => void) | null;
} = { on: false, draw: null };

export class OrbitPass extends Pass {
  constructor() {
    super('OrbitPass');
    this.needsSwap = false;
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget) {
    ORBIT.draw?.(renderer, inputBuffer);
  }
}

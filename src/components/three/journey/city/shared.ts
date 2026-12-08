import type { Vector3 } from 'three';
import { journey } from '../../../journey/state';
import type { LandmarkContext, LandmarkFrame } from '../landmarks/types';
import { CityLayer, loadCity } from './city';

/**
 * One city layer per region, shared by every stop that stands in it (the harbour,
 * the port, Jellybean Row, George Street). The first stop to load creates it and
 * puts it on the scene's stage (not under a landmark's root, which hides when its
 * stop is behind the camera); each stop then calls `frame()` from its update.
 *
 * Visibility: from the first city stop's start (the harbour) on, whichever stop
 * the reader jumped to. Building: once a frame, near the camera (or near `focus`
 * while the camera is still far off). The reveal is fully built by default; the
 * harbour drives it from its splash when it is loaded.
 */
export interface SharedCity {
  layer: CityLayer;
  /** Called by each city stop's update; the first call in a frame does the work. */
  frame(f: LandmarkFrame, focus: Vector3, budgetMs: number): void;
}

const cities = new Map<string, Promise<SharedCity>>();

export function sharedCity(ctx: LandmarkContext, region = 'downtown'): Promise<SharedCity> {
  let p = cities.get(region);
  if (!p) {
    p = loadCity(region).then((data) => {
      const layer = new CityLayer(ctx, data);
      ctx.stage.add(layer.root);
      // Shown from the harbour's start (the first stop in the city).
      const first = ctx.timeline.entries.find((e) => e.entry.kind !== 'end' && 'landmark' in e.entry && e.entry.landmark === 'harbour');
      const from = (first?.start ?? 0) - 1;
      let last = -1;
      return {
        layer,
        frame(f, focus, budgetMs) {
          if (f.time === last) return;
          last = f.time;
          const visible = f.u >= from;
          layer.root.visible = visible;
          layer.tick(f.time, visible ? f.camera.position : focus, 1700, f.reduced ? 50 : budgetMs);
          // Under reduced motion frames come on demand: ask for more until the city is built.
          if (f.reduced && layer.pending()) journey.invalidate();
        },
      };
    });
    cities.set(region, p);
  }
  return p;
}

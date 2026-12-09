import type { Vector3 } from 'three';
import { CITY_REGIONS } from '../../../../journey/route';
import { journey } from '../../../journey/state';
import type { LandmarkContext, LandmarkFrame } from '../landmarks/types';
import { CityLayer, loadCity } from './city';

/**
 * One city layer per region, shared by every stop that stands in it (the harbour,
 * the port, Jellybean Row, George Street). The first stop to load creates it and
 * puts it on the scene's stage (not under a landmark's root, which hides when its
 * stop is behind the camera); each stop then calls `frame()` from its update.
 *
 * Visibility: each region's window in route.ts CITY_REGIONS (downtown: from the
 * harbour's start on, whichever stop the reader jumped to; a later region, such as
 * the campus, switches on and off with its own entries). Building: once a frame, near the camera (or near `focus`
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
      // Shown within the region's window (route.ts CITY_REGIONS); an entry not built yet leaves its end open.
      const w = CITY_REGIONS[region];
      if (!w) throw new Error(`city: route.ts CITY_REGIONS has no '${region}'`);
      const at = (id: string) => ctx.timeline.entries.find((e) => e.entry.id === id);
      const from = (at(w.from)?.start ?? 0) - 1;
      const toEntry = w.to ? at(w.to) : undefined;
      const to = toEntry ? toEntry.end + (w.after ?? 0) : Infinity;
      let last = -1;
      return {
        layer,
        frame(f, focus, budgetMs) {
          if (f.time === last) return;
          last = f.time;
          // Each stop round here asks for its recede after this call (the larger holds: two stops' overlap).
          (layer.material.uniforms.uRecede as { value: number }).value = 0;
          (layer.material.uniforms.uKeepDim as { value: number }).value = 0;
          (layer.material.uniforms.uPaintOn as { value: number }).value = 0;
          const visible = f.u >= from && f.u < to;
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

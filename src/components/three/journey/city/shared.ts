import { Vector3, type Color } from 'three';
import { CITY_REGIONS } from '../../../../journey/route';
import { journey } from '../../../journey/state';
import type { LandmarkContext, LandmarkFrame } from '../landmarks/types';
import { GRADE } from '../sky-grade';
import { loopFronts, loopQ, loopUnbuild } from '../landmarks/cabot-tower';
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
/** Cabot Tower's foot at the sea's level (the route's origin): the loop's un-build retreats to it. */
const TOWER_FOOT = new Vector3(0, 0, 0);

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
      // (Shown again from `again`'s start to the route's end: downtown under the descent at dawn.)
      const again = w.again ? (at(w.again)?.start ?? Infinity) - 1 : Infinity;
      // The windows' warm, as built: dimmed a little at dawn and out in Cabot Tower's morning (sky-grade.ts GRADE).
      const warm = (layer.material.uniforms.uWarm as { value: Color }).value;
      const warm0 = warm.clone();
      let dawn = 0;
      let day = 0;
      let last = -1;
      let unbuilt = false;
      return {
        layer,
        frame(f, focus, budgetMs) {
          if (f.time === last) return;
          last = f.time;
          // Each stop round here asks for its recede after this call (the larger holds: two stops' overlap).
          (layer.material.uniforms.uRecede as { value: number }).value = 0;
          (layer.material.uniforms.uKeepDim as { value: number }).value = 0;
          (layer.material.uniforms.uPaintOn as { value: number }).value = 0;
          // The loop's un-build (route.ts LOOP): the city goes with the terrain's scan front, back to the tower (its
          // tops first: the origin at the sea), and is hidden once it has gone, as in the opening frame.
          const lp = ctx.timeline.loop;
          const back = lp ? loopUnbuild(lp, f.u) : 0;
          if (back > 0) {
            const fr = loopFronts(loopQ(back));
            layer.setReveal(TOWER_FOOT, fr.scan, fr.scan, fr.build);
            unbuilt = true;
          } else if (unbuilt) {
            // (Built again: the harbour drives downtown's reveal when it is in view; the campus has none of its own.)
            layer.setReveal(TOWER_FOOT, 1e5, 1e5, 1e5);
            unbuilt = false;
          }
          const visible = ((f.u >= from && f.u < to) || f.u >= again) && back < 1;
          if (GRADE.dawn !== dawn || GRADE.day !== day) {
            dawn = GRADE.dawn;
            day = GRADE.day;
            warm.copy(warm0).multiplyScalar((1 - 0.35 * dawn) * (1 - day));
          }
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

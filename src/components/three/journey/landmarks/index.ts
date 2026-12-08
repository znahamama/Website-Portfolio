import type { LandmarkId } from '../../../../journey/route';
import type { LandmarkFactory } from './types';

/**
 * Landmark registry: each route entry's `landmark` id → its module, loaded lazily
 * when the camera comes within one entry of it (its own chunk). Stop 0's tower is
 * imported eagerly by the scene. J2+ add a line here per new landmark.
 */
export const LANDMARKS: Record<Exclude<LandmarkId, 'cabot-tower'>, () => Promise<LandmarkFactory>> = {
  'queens-battery': () => import('./queens-battery').then((m) => m.createQueensBattery),
  // The harbour stands in the city layer: its module and the downtown OSM data load together.
  harbour: () =>
    Promise.all([import('./harbour'), import('../city/city').then((c) => c.loadCity('downtown'))]).then(
      ([m, data]): LandmarkFactory =>
        (ctx) =>
          m.createHarbour(ctx, data),
    ),
};

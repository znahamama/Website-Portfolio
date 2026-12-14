import type { LandmarkId } from '../../../../journey/route';
import type { SharedCity } from '../city/shared';
import type { Landmark, LandmarkContext, LandmarkFactory } from './types';

/**
 * Landmark registry: each route entry's `landmark` id → its module, loaded lazily
 * when the camera comes within one entry of it (its own chunk). Stop 0's tower is
 * imported eagerly by the scene. J2+ add a line here per new landmark.
 */
export const LANDMARKS: Record<Exclude<LandmarkId, 'cabot-tower'>, () => Promise<LandmarkFactory>> = {
  'queens-battery': () => import('./queens-battery').then((m) => m.createQueensBattery),
  // The harbour stands in the city layer: its module and the downtown OSM data load together.
  harbour: () => import('./harbour').then((m) => inCity(m.createHarbour)),
  // The port (Berth 5): the pipeline on the pier apron, in the same city layer.
  port: () => import('./port').then((m) => inCity(m.createPort)),
  // Jellybean Row: its houses rebuilt from the same OSM data, in the same city layer.
  'jellybean-row': () => import('./jellybean-row').then((m) => inCity(m.createJellybeanRow)),
  // George Street (a passing moment): the song stream between two of its buildings, in the same city layer.
  'george-street': () => import('./george-street').then((m) => inCity(m.createGeorgeStreet)),
  // Memorial University: the walk across the campus at night, in the campus's own city layer.
  memorial: () => import('./memorial').then((m) => inCity(m.createMemorial, 'campus')),
  // The night sky (a passing moment): the rise through the cloud into orbit, its own scene in Earth radii (orbit-pass.ts).
  'night-sky': () => import('./night-sky').then((m) => m.createNightSky),
  // Cabot Tower (stop 6): the morning and TRANSMITTING over stop 0's tower.
  transmit: () => import('./transmit').then((m) => m.createTransmit),
};

/**
 * The city layer each landmark stands in. A city stop's state in the shared layer (Jellybean Row's houses hidden from
 * the port on, a stop's cleared blockers) must not depend on whether the reader passed its stop: whenever one landmark
 * of a region loads, every landmark of that region loads with it (JourneyScene loadAround), so a ?p= jump, the map or a
 * scroll from far away leaves the same layer state as scrolling there from the start.
 */
export const LANDMARK_REGION: Partial<Record<LandmarkId, string>> = {
  harbour: 'downtown',
  port: 'downtown',
  'jellybean-row': 'downtown',
  'george-street': 'downtown',
  memorial: 'campus',
};

/**
 * A landmark that stands in a city layer (downtown, or the campus): the layer (city/shared.ts, with the region's OSM
 * data) is loaded once and shared by every stop in that region.
 */
function inCity(create: (ctx: LandmarkContext, city: SharedCity) => Landmark | Promise<Landmark>, region = 'downtown'): LandmarkFactory {
  return async (ctx) => {
    const { sharedCity } = await import('../city/shared');
    return create(ctx, await sharedCity(ctx, region));
  };
}

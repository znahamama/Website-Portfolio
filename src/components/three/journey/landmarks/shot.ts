import { Vector3 } from 'three';

/**
 * The cannon shot that links stop 1 to stop 2: fired from Queen's Battery's hero
 * gun over the Narrows, it comes down in the harbour basin, off the downtown
 * wharves (open water in the NRCan grid, about 120 m off the south shore and
 * 440 m from Harbour Drive). Stop 1 fires it; stop 2 follows it down and makes
 * the splash. One parabola: straight line in plan, 4·APEX·s·(1−s) of lift.
 */
export const SPLASH = new Vector3(-1040, 0, 560);
/** Peak lift above the muzzle–splash line (metres). */
export const APEX = 110;
/** Seconds of flight at stop 1 (the ball's time-driven flight after the shot). */
export const FLIGHT = 3.4;
/** Queen's Battery's hero gun, OSM node 11117330046 (the westernmost, nearest the harbour). */
export const HERO_GUN = [47.5685809, -52.6861911] as const;

/** A point on the shot's arc, s = 0 at the muzzle to 1 at the splash. */
export function trajectory(muzzle: Vector3, s: number, out = new Vector3()) {
  return out.copy(muzzle).lerp(SPLASH, s).setY(muzzle.y + (SPLASH.y - muzzle.y) * s + 4 * APEX * s * (1 - s));
}

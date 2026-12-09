import { Vector3, type PerspectiveCamera } from 'three';
import type { CityData } from './city/city';

/**
 * ?debug only (journey.fitCheck()): the skyline's highest point on screen between two columns, in CSS px from the top:
 * the tops of the city's buildings and tanks (OSM, as city.ts builds them: from their lowest footprint ground) and
 * the terrain (a grid out to `range` metres). Columns x0..x1 are CSS px. Returns Infinity where nothing stands.
 */
export function skylineY(
  camera: PerspectiveCamera,
  size: { width: number; height: number },
  x0: number,
  x1: number,
  groundAt: (x: number, z: number) => number,
  city: CityData | null,
  range = 6000,
) {
  camera.updateMatrixWorld();
  const v = new Vector3();
  const fwd = new Vector3();
  camera.getWorldDirection(fwd);
  const cam = camera.position;
  let top = Infinity;
  const test = (x: number, y: number, z: number) => {
    // In front of the camera only.
    if ((x - cam.x) * fwd.x + (y - cam.y) * fwd.y + (z - cam.z) * fwd.z <= 1) return;
    v.set(x, y, z).project(camera);
    if (v.z > 1) return;
    const sx = ((v.x + 1) / 2) * size.width;
    const sy = ((1 - v.y) / 2) * size.height;
    if (sx < x0 || sx > x1 || sy < 0 || sy > size.height) return;
    if (sy < top) top = sy;
  };
  if (city) {
    const prism = (h: number, xy: number[], from: number) => {
      let lo = Infinity;
      for (let i = from; i < xy.length; i += 2) lo = Math.min(lo, groundAt(xy[i]! / 10, xy[i + 1]! / 10));
      const y = lo + h / 10;
      for (let i = from; i < xy.length; i += 2) {
        const ax = xy[i]! / 10;
        const az = xy[i + 1]! / 10;
        const j = i + 2 < xy.length ? i + 2 : from;
        const bx = xy[j]! / 10;
        const bz = xy[j + 1]! / 10;
        test(ax, y, az);
        test((ax + bx) / 2, y, (az + bz) / 2);
      }
    };
    for (const b of city.buildings) prism(b[1]!, b, 3);
    for (const t of city.tanks) prism(t[1]!, t, 2);
  }
  // The terrain: a grid in the camera's half-plane, finer near it.
  const step = 25;
  for (let dz = -range; dz <= range; dz += step)
    for (let dx = -range; dx <= range; dx += step) {
      const d = Math.hypot(dx, dz);
      if (d > range || (d > 2000 && (Math.abs(dx) % 75 !== 0 || Math.abs(dz) % 75 !== 0))) continue;
      if (dx * fwd.x + dz * fwd.z <= 0) continue;
      const x = cam.x + dx;
      const z = cam.z + dz;
      test(x, Math.max(0, groundAt(x, z)), z);
    }
  return top;
}

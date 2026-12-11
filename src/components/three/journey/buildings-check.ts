import type { CityData } from './city/city';

/**
 * ?debug (journey.traceShot): is a point inside a city building, below its roof? The building's solid as the city layer
 * draws it (city.ts build): its footprint, from its part's base (min_height) or the ground up to the roof, the base the
 * mean of the lowest and highest ground under its outline. Storage tanks count too. Hidden buildings count: a stop that
 * hides one draws its own on the same footprint (the library at Memorial).
 */
export interface Solid {
  id: number;
  kind: 'building' | 'tank';
  ring: [number, number][];
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0: number;
  y1: number;
}

export function solidsOf(data: CityData, groundAt: (x: number, z: number) => number): Solid[] {
  const out: Solid[] = [];
  const add = (kind: Solid['kind'], rec: number[], from: number, minDm: number) => {
    const ring: [number, number][] = [];
    for (let i = from; i + 1 < rec.length; i += 2) ring.push([rec[i]! / 10, rec[i + 1]! / 10]);
    if (ring.length < 3) return;
    let lo = Infinity;
    let hi = -Infinity;
    for (const [x, z] of ring) {
      const h = Math.max(0, groundAt(x, z));
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    const base = (lo + hi) / 2;
    const xs = ring.map((p) => p[0]);
    const zs = ring.map((p) => p[1]);
    out.push({ id: rec[0]!, kind, ring, x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs), y0: minDm > 0 ? base + minDm / 10 : lo - 0.8, y1: base + rec[1]! / 10 });
  };
  for (const r of data.buildings) add('building', r, 3, r[2]!);
  for (const r of data.tanks) add('tank', r, 2, 0);
  return out;
}

const inRing = (ring: [number, number][], x: number, z: number) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!;
    const [xj, zj] = ring[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
};

/** The solid the point is inside (below its roof, above its base), and how far below the roof: null if none. */
export function insideSolid(solids: Solid[], x: number, y: number, z: number): { id: number; kind: Solid['kind']; below: number } | null {
  for (const s of solids) {
    if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1 || y >= s.y1 || y < s.y0) continue;
    if (inRing(s.ring, x, z)) return { id: s.id, kind: s.kind, below: +(s.y1 - y).toFixed(1) };
  }
  return null;
}

/** The highest roof over the point's footprint position (m above the sea), and its building: null when over open ground. */
export function roofAt(solids: Solid[], x: number, z: number): { id: number; y: number } | null {
  let best: { id: number; y: number } | null = null;
  for (const s of solids) {
    if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
    if (inRing(s.ring, x, z) && (!best || s.y1 > best.y)) best = { id: s.id, y: s.y1 };
  }
  return best;
}

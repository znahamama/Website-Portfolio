import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';

/**
 * Camera choreography. World frame: x = east, y = up (metres above sea level),
 * z = south, origin at Cabot Tower's footprint. `ground` is the tower's floor level.
 */
export interface Key {
  p: number;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export function keys(ground: number, variant: 'lab' | 'home' = 'lab'): Key[] {
  const g = ground;
  const list: Key[] = [
    // 0.0 Low in the Narrows, looking up at the hill through dense fog.
    { p: 0.0, pos: [-1150, 40, 780], target: [-40, g - 30, 20], fov: 30 },
    // 0.2 Close on the tower from the south-west, at parapet height; the window lights.
    { p: 0.2, pos: [-30, g + 9, 50], target: [-6, g + 9.5, -4], fov: 38 },
    // 0.35 Orbit round the west side.
    { p: 0.35, pos: [-62, g + 22, -18], target: [0, g + 8, 0], fov: 40 },
    // 0.5 From the north-east, over the tower towards the Narrows and the harbour.
    { p: 0.5, pos: [52, g + 32, -58], target: [-210, g - 70, 190], fov: 42 },
    // 0.65 Swing south and round behind the tower to face the Atlantic.
    { p: 0.65, pos: [-24, g + 40, 66], target: [140, g - 10, -40], fov: 42 },
    // 0.8 Behind the tower, looking east: the signal leaves over the sea.
    { p: 0.8, pos: [-84, g + 31, 73], target: [85, g + 7, -24], fov: 40 },
    // 1.0 Pull back and up over the coast.
    { p: 1.0, pos: [-620, g + 520, 620], target: [300, -20, -220], fov: 38 },
  ];
  if (variant === 'home') {
    // 0.9 The calm wide view the content is read over: high over the north-east shoulder of the
    // hill, looking south-west across the Narrows to the South Side Hills, tower right of centre
    // (the reading column and its scrim sit on the left).
    list.splice(list.length - 1, 0, {
      p: 0.9,
      pos: [140, g + 110, -230],
      target: [-60, g - 40, 330],
      fov: 44,
    });
  }
  return list;
}

/** Sampler: Catmull-Rom through the keys, eased so the camera settles on each beat. */
export function createPath(ks: Key[], groundAt: (x: number, z: number) => number) {
  const pos = new CatmullRomCurve3(ks.map((k) => new Vector3(...k.pos)), false, 'centripetal');
  const tgt = new CatmullRomCurve3(ks.map((k) => new Vector3(...k.target)), false, 'centripetal');
  const n = ks.length - 1;
  return (p: number, outPos: Vector3, outTarget: Vector3): number => {
    p = MathUtils.clamp(p, 0, 1);
    let i = 0;
    while (i < n - 1 && p > ks[i + 1]!.p) i++;
    const a = ks[i]!;
    const b = ks[i + 1]!;
    const t = MathUtils.clamp((p - a.p) / (b.p - a.p), 0, 1);
    const e = MathUtils.lerp(t, t * t * (3 - 2 * t), 0.65);
    const u = (i + e) / n;
    pos.getPoint(u, outPos);
    tgt.getPoint(u, outTarget);
    // Never inside the hill.
    const floor = groundAt(outPos.x, outPos.z) + 6;
    if (outPos.y < floor) outPos.y = floor;
    return MathUtils.lerp(a.fov, b.fov, e);
  };
}

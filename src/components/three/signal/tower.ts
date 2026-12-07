import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

/**
 * Cabot Tower, procedurally, in metres. Sources:
 *  - Parks Canada FHBRO record 3263: two-storey square block ~9.4 m (30 ft) a side;
 *    three-storey octagonal tower ~15.24 m (50 ft) on the SE corner; double
 *    stringcourse between 2nd and 3rd storeys; heavy corbel tables at the flared
 *    top of the turret; corners buttressed at first-floor level.
 *  - OSM relation 7531386 footprint: block ~9.5 × 8.3 m, walls at bearings 12° / 102°,
 *    octagon ~4.8 m across on the SE corner.
 *  - Photographs (Wikimedia Commons): battered sandstone plinth; plain flat parapet
 *    (no merlons) above a row of block corbels; windows in groups of three on two
 *    floors; a small timber hut on the roof by the turret; a chimney on the turret;
 *    a signal mast with a yard plus two thinner poles.
 * Proportions (plinth, band and parapet heights, mast heights) are read off the
 * photographs and are approximate. Nothing is added that the sources don't show.
 *
 * Local frame: x = east, y = up, z = south, origin at the block centre at floor
 * level. The caller rotates by TOWER_ROTATION_Y.
 */
export const TOWER_ROTATION_Y = (-12 * Math.PI) / 180;

/** Shade multipliers per element (monochrome: stone tone × shade). */
const S = { wall: 1, plinth: 0.72, band: 1.14, window: 0.16, timber: 0.85, mast: 0.55 } as const;

type Ring = [number, number][];

class Builder {
  pos: number[] = [];
  bary: number[] = [];
  shade: number[] = [];

  /**
   * Triangle with per-edge visibility (eAB, eBC, eCA): hidden edges get a
   * barycentric component of 1 on both of their vertices, so the wire never draws them.
   */
  tri(a: Vector3, b: Vector3, c: Vector3, shade: number, eAB = true, eBC = true, eCA = true) {
    const hA = eBC ? 0 : 1;
    const hB = eCA ? 0 : 1;
    const hC = eAB ? 0 : 1;
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.bary.push(1, hB, hC, hA, 1, hC, hA, hB, 1);
    // Bake local sky occlusion at grade and under the projecting stonework.
    for (const v of [a, b, c]) {
      const turret = Math.hypot(v.x - TURRET.x, v.z - TURRET.z) < TURRET.r + 0.6;
      const ledge = turret ? H.turretFlare : H.parapetBase;
      const below = ledge - v.y;
      const overhang = below >= 0 ? 0.23 * Math.exp(-below / 0.8) : 0;
      const ground = 0.22 * Math.exp(-Math.max(0, v.y) / 1.5);
      this.shade.push(shade * (1 - ground - overhang));
    }
  }

  /** Quad a-b-c-d (in order around its edge); the a–c diagonal is hidden. */
  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, shade: number) {
    this.tri(a, b, c, shade, true, true, false);
    this.tri(a, c, d, shade, false, true, true);
  }

  /** A prism or frustum between two rings (same vertex count), with caps. */
  prism(cx: number, cz: number, y0: number, y1: number, bottom: Ring, top: Ring, shade: number, capBottom = true) {
    const n = bottom.length;
    const B = bottom.map(([x, z]) => new Vector3(cx + x, y0, cz + z));
    const T = top.map(([x, z]) => new Vector3(cx + x, y1, cz + z));
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      this.quad(B[k]!, B[k1]!, T[k1]!, T[k]!, shade);
    }
    // Caps: fan from vertex 0; only the outer ring edges are drawn.
    for (let k = 1; k < n - 1; k++) {
      this.tri(T[0]!, T[k]!, T[k + 1]!, shade, k === 1, true, k + 1 === n - 1);
      if (capBottom) this.tri(B[0]!, B[k + 1]!, B[k]!, shade, k + 1 === n - 1, true, k === 1);
    }
  }

  box(cx: number, cz: number, y0: number, y1: number, hx: number, hz: number, shade: number, capBottom = true) {
    const r = rect(hx, hz);
    this.prism(cx, cz, y0, y1, r, r, shade, capBottom);
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('bary', new BufferAttribute(new Float32Array(this.bary), 3));
    g.setAttribute('shade', new BufferAttribute(new Float32Array(this.shade), 1));
    g.computeBoundingSphere();
    return g;
  }
}

const rect = (hx: number, hz: number): Ring => [
  [-hx, -hz],
  [hx, -hz],
  [hx, hz],
  [-hx, hz],
];
/** Regular polygon, flat faces towards ±x and ±z for n = 8. */
const ngon = (r: number, n = 8): Ring =>
  Array.from({ length: n }, (_, k) => {
    const a = ((k + 0.5) / n) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  });

// Plan dimensions (OSM footprint).
const W = 9.5; // east–west
const D = 8.3; // north–south
const hx = W / 2;
const hz = D / 2;
const TURRET = { x: 4.4, z: 3.8, r: 2.45 };
const APOTHEM = TURRET.r * Math.cos(Math.PI / 8);

// Heights (approximate, from photographs; turret top ≈ 15.2 m per Parks Canada).
const H = {
  footing: -2.5, // below grade, hidden by the hill
  plinthTop: 2.7,
  bandLow: 6.3,
  corbel: 9.6,
  parapetBase: 10.0,
  parapetTop: 12.0,
  coping: 12.25,
  turretBands: [9.15, 9.85],
  turretFlare: 12.3,
  turretParapet: 12.9,
  turretTop: 15.0,
  turretCoping: 15.25,
};

export interface TowerGeometry {
  body: BufferGeometry;
  /** The one lit window (local frame). */
  window: { centre: Vector3; normal: Vector3; width: number; height: number };
  /** Top of the main mast (local frame): where the signal leaves. */
  mastTop: Vector3;
  height: number;
}

export function buildTower(): TowerGeometry {
  const b = new Builder();

  // ── Square block ──
  b.box(0, 0, H.footing, H.plinthTop - 0.35, hx + 0.45, hz + 0.45, S.plinth);
  b.prism(0, 0, H.plinthTop - 0.35, H.plinthTop, rect(hx + 0.45, hz + 0.45), rect(hx + 0.12, hz + 0.12), S.plinth, false); // batter
  b.box(0, 0, H.plinthTop, H.plinthTop + 0.2, hx + 0.18, hz + 0.18, S.band);
  b.box(0, 0, H.plinthTop + 0.2, H.parapetBase, hx, hz, S.wall, false);
  b.box(0, 0, H.bandLow - 0.1, H.bandLow + 0.1, hx + 0.1, hz + 0.1, S.band);
  // Corbel row under the parapet.
  const corbels = (len: number, place: (t: number) => [number, number, number, number]) => {
    const n = Math.floor(len / 0.8);
    for (let i = 0; i < n; i++) {
      const t = -len / 2 + (i + 0.5) * (len / n);
      const [cx, cz, sx, sz] = place(t);
      b.box(cx, cz, H.corbel, H.parapetBase, sx, sz, S.band);
    }
  };
  corbels(W - 0.6, (t) => [t, -hz - 0.12, 0.17, 0.14]);
  corbels(W - 0.6, (t) => [t, hz + 0.12, 0.17, 0.14]);
  corbels(D - 0.6, (t) => [-hx - 0.12, t, 0.14, 0.17]);
  corbels(D - 0.6, (t) => [hx + 0.12, t, 0.14, 0.17]);
  // Parapet (projects over the corbels) and coping.
  b.box(0, 0, H.parapetBase, H.parapetTop, hx + 0.26, hz + 0.26, S.wall, true);
  b.box(0, 0, H.parapetTop, H.coping, hx + 0.34, hz + 0.34, S.band);
  // Corner buttresses (the three corners without the turret), sloped caps.
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1]] as const) {
    const cx = sx * (hx + 0.05);
    const cz = sz * (hz + 0.05);
    b.box(cx, cz, H.plinthTop + 0.2, H.bandLow - 0.4, 0.6, 0.6, S.wall, false);
    b.prism(cx, cz, H.bandLow - 0.4, H.bandLow + 0.35, rect(0.6, 0.6), rect(0.25, 0.25), S.band, false);
  }

  // ── Windows: groups of three on two floors (dark, slightly proud). ──
  const floors = [4.55, 8.05];
  const facade = (cx: number, cz: number, nx: number, nz: number, count = 3) => {
    for (const y of floors)
      for (let i = 0; i < count; i++) {
        const t = (i - (count - 1) / 2) * 0.82;
        const x = cx + (nz !== 0 ? t : 0) + nx * 0.03;
        const z = cz + (nx !== 0 ? t : 0) + nz * 0.03;
        b.box(x, z, y - 0.68, y + 0.68, nz !== 0 ? 0.28 : 0.04, nx !== 0 ? 0.28 : 0.04, S.window, false);
      }
  };
  facade(0, -hz, 0, -1); // north
  facade(-hx, 0, -1, 0); // west
  facade(-1.4, hz, 0, 1); // south (turret takes the east end)
  facade(hx, -1.1, 1, 0); // east

  // ── Octagonal turret on the SE corner ──
  const { x: tx, z: tz, r } = TURRET;
  b.prism(tx, tz, H.footing, H.plinthTop - 0.35, ngon(r + 0.42), ngon(r + 0.42), S.plinth);
  b.prism(tx, tz, H.plinthTop - 0.35, H.plinthTop, ngon(r + 0.42), ngon(r + 0.1), S.plinth, false);
  b.prism(tx, tz, H.plinthTop, H.plinthTop + 0.2, ngon(r + 0.16), ngon(r + 0.16), S.band);
  b.prism(tx, tz, H.plinthTop + 0.2, H.turretFlare, ngon(r), ngon(r), S.wall, false);
  for (const y of H.turretBands) b.prism(tx, tz, y - 0.09, y + 0.09, ngon(r + 0.1), ngon(r + 0.1), S.band);
  // Corbels at the eight corners, then the flared parapet.
  for (const [cx, cz] of ngon(r + 0.12)) b.box(tx + cx, tz + cz, H.turretFlare - 0.7, H.turretParapet, 0.2, 0.2, S.band, false);
  b.prism(tx, tz, H.turretFlare, H.turretParapet, ngon(r), ngon(r + 0.38), S.wall, false);
  b.prism(tx, tz, H.turretParapet, H.turretTop, ngon(r + 0.38), ngon(r + 0.38), S.wall, false);
  b.prism(tx, tz, H.turretTop, H.turretCoping, ngon(r + 0.46), ngon(r + 0.46), S.band);
  b.box(tx - 0.6, tz - 0.9, H.turretCoping, H.turretCoping + 1.0, 0.32, 0.5, S.wall, false); // chimney
  // Turret windows: single lights facing S, SE and E, on each storey (not the lit one).
  const turretWindow = (angle: number, y: number, h: number) => {
    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    const c = new Vector3(tx + nx * (APOTHEM + 0.03), y, tz + nz * (APOTHEM + 0.03));
    const tangent = new Vector3(-nz, 0, nx).multiplyScalar(0.27);
    const up = new Vector3(0, h / 2, 0);
    const n = new Vector3(nx, 0, nz).multiplyScalar(0.02);
    const p = (s: number, u: number) => c.clone().addScaledVector(tangent, s).addScaledVector(up, u).add(n);
    b.quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), S.window);
  };
  const SOUTH = Math.PI / 2;
  const EAST = 0;
  const SE = Math.PI / 4;
  for (const a of [SOUTH, SE, EAST]) {
    turretWindow(a, 4.55, 1.2);
    turretWindow(a, 8.05, 1.2);
  }
  turretWindow(SE, 11.1, 1.0);
  turretWindow(EAST, 11.1, 1.0);

  // ── Roof: timber hut by the turret, and the signal masts. ──
  b.box(1.5, 2.3, H.coping, H.coping + 1.25, 1.5, 0.9, S.timber, false);
  const mast = (x: number, z: number, top: number, radius: number) =>
    b.prism(x, z, H.coping, top, ngon(radius, 6), ngon(radius * 0.7, 6), S.mast, false);
  const MAST = { x: -0.6, z: -0.9, top: 23.5 };
  mast(MAST.x, MAST.z, MAST.top, 0.14);
  mast(-3.1, 0.4, 20.6, 0.1);
  mast(2.7, -2.2, 21.4, 0.1);
  // Yard on the main mast (horizontal, east–west).
  const yardY = 19.2;
  const yard: Ring = ngon(0.06, 4);
  {
    const y0 = new Vector3();
    const L = 1.6;
    for (let k = 0; k < 4; k++) {
      const [a1, b1] = yard[k]!;
      const [a2, b2] = yard[(k + 1) % 4]!;
      b.quad(
        y0.clone().set(MAST.x - L, yardY + a1, MAST.z + b1),
        new Vector3(MAST.x + L, yardY + a1, MAST.z + b1),
        new Vector3(MAST.x + L, yardY + a2, MAST.z + b2),
        new Vector3(MAST.x - L, yardY + a2, MAST.z + b2),
        S.mast,
      );
    }
  }

  // The lit window: top storey of the turret, south face.
  const lit = {
    centre: new Vector3(tx, 11.1, tz + APOTHEM + 0.06),
    normal: new Vector3(0, 0, 1),
    width: 0.54,
    height: 1.0,
  };
  return { body: b.geometry(), window: lit, mastTop: new Vector3(MAST.x, MAST.top, MAST.z), height: H.turretCoping };
}

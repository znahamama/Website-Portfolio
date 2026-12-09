import { Matrix4, ShapeUtils, Vector2, Vector3 } from 'three';
import type { Builder } from '../build';

/**
 * Generic vessels for the harbour, in the Signal style: simple massing, no real
 * ships, names or markings. Two types common in St. John's harbour:
 *  - an offshore supply vessel (bridge and accommodation forward, a long low open
 *    aft deck behind a bulwark, a raked bow);
 *  - a harbour tug (short and beamy, wheelhouse amidships).
 * Ship frame: x towards the bow, y up from the waterline, z across.
 */
export type ShipKind = 'supply' | 'tug';

export interface ShipSpec {
  kind: ShipKind;
  /** Local metres (route frame), the waterline centre. */
  x: number;
  z: number;
  /** Heading the bow points to, radians from +x (east) towards −z (north), as Builder yaws. */
  yaw: number;
  /** Size (default 1): the generic hulls stand in for bigger ships at a berth (e.g. the port's cargo ship). */
  scale?: number;
}

export interface ShipBox {
  centre: Vector3;
  /** Half length, height above the waterline, half beam (metres). */
  half: Vector3;
  yaw: number;
}

/** Monochrome tones (× the stone token), under the 0.62 stone-course threshold. */
const T = { hull: 0.4, deck: 0.46, house: 0.6, mast: 0.5 } as const;

type Ring = [number, number][];

/** A lofted hull between a waterline ring (y0) and a deck ring (y1) of the same vertex count, decked over. */
function loft(b: Builder, lower: Ring, upper: Ring, y0: number, y1: number, shade: number) {
  const n = lower.length;
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    b.quad(
      new Vector3(lower[k]![0], y0, lower[k]![1]),
      new Vector3(lower[k1]![0], y0, lower[k1]![1]),
      new Vector3(upper[k1]![0], y1, upper[k1]![1]),
      new Vector3(upper[k]![0], y1, upper[k]![1]),
      shade,
    );
  }
  const tris = ShapeUtils.triangulateShape(upper.map(([x, z]) => new Vector2(x, z)), []);
  const isEdge = (i: number, j: number) => Math.abs(i - j) === 1 || Math.abs(i - j) === n - 1;
  const v = (i: number) => new Vector3(upper[i]![0], y1, upper[i]![1]);
  for (const [a, c, d] of tris) b.tri(v(a!), v(c!), v(d!), T.deck, isEdge(a!, c!), isEdge(c!, d!), isEdge(d!, a!));
}

function supply(b: Builder) {
  // Hull: transom stern, parallel body, a raked bow that overhangs the waterline.
  loft(
    b,
    [[-36, -8], [20, -8], [27, -5], [30.5, 0], [27, 5], [20, 8], [-36, 8]],
    [[-36, -8], [22, -8], [31, -5.6], [36, 0], [31, 5.6], [22, 8], [-36, 8]],
    -1,
    4,
    T.hull,
  );
  // Forecastle: the deck steps up forward of amidships.
  b.footprint([[2, -8], [22, -8], [31, -5.6], [36, 0], [31, 5.6], [22, 8], [2, 8]], 4, 6.6, T.hull);
  // Accommodation, two decks, then the bridge with wings.
  b.box(13, 0, 6.6, 9.6, 18, 14, T.house);
  b.box(14.5, 0, 9.6, 12.4, 13, 12.5, T.house);
  b.box(16, 0, 12.4, 14.8, 7.5, 16, T.house);
  // Mast with a yard, exhaust uptakes aft of the house.
  b.box(17, 0, 14.8, 22.5, 0.6, 0.6, T.mast);
  b.box(17, 0, 20.6, 21.1, 0.5, 6, T.mast);
  b.box(3.4, -4.2, 6.6, 12.6, 1.6, 1.4, T.mast);
  b.box(3.4, 4.2, 6.6, 12.6, 1.6, 1.4, T.mast);
  // The open aft deck behind a bulwark.
  b.box(-17, -7.7, 4, 5.3, 38, 0.6, T.hull);
  b.box(-17, 7.7, 4, 5.3, 38, 0.6, T.hull);
  b.box(-35.7, 0, 4, 5.0, 0.6, 16, T.hull);
  return new Vector3(36, 22.5, 8);
}

function tug(b: Builder) {
  loft(
    b,
    [[-14, -4.6], [7, -5], [12, -3], [14, 0], [12, 3], [7, 5], [-14, 4.6]],
    [[-15, -5], [8, -5.2], [13.5, -3.2], [16, 0], [13.5, 3.2], [8, 5.2], [-15, 5]],
    -1,
    3.2,
    T.hull,
  );
  b.box(1, 0, 3.2, 6, 10, 7.2, T.house);
  b.box(2, 0, 6, 8.6, 6, 6.4, T.house);
  b.box(2.5, 0, 8.6, 13.5, 0.45, 0.45, T.mast);
  b.box(-5, 0, 3.2, 8.2, 1.8, 2.4, T.mast);
  // Bulwark aft (the towing deck).
  b.box(-9.5, -4.8, 3.2, 4.2, 11, 0.5, T.hull);
  b.box(-9.5, 4.8, 3.2, 4.2, 11, 0.5, T.hull);
  return new Vector3(16, 13.5, 5.2);
}

/** Adds a ship to the builder at its place; returns its box (for tags and picks). */
export function addShip(b: Builder, s: ShipSpec): ShipBox {
  const k = s.scale ?? 1;
  b.matrix.copy(new Matrix4().makeRotationY(s.yaw).scale(new Vector3(k, k, k)).setPosition(s.x, 0, s.z));
  b.ground = -1;
  const half = (s.kind === 'supply' ? supply(b) : tug(b)).multiplyScalar(k);
  b.matrix.identity();
  return { centre: new Vector3(s.x, half.y / 2, s.z), half, yaw: s.yaw };
}

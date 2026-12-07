import type { Camera, Object3D, ShaderMaterial, Vector3 } from 'three';
import type { TimelineEntry } from '../../../../journey/route';
import type { Shared } from '../../signal/materials';
import type { Tokens } from '../../signal/tokens';

/**
 * A landmark module: one stop's geometry, materials and arrival animation, in the
 * shared Signal language (dark, fog, wireframe turning solid, amber accent).
 * Registered in landmarks/index.ts and loaded lazily near its stop.
 */
export interface LandmarkContext {
  shared: Shared;
  tokens: Tokens;
  /** The entry's anchor, at its raw ground height. */
  anchor: Vector3;
  /** Levelled ground height (the terrain as drawn). */
  groundAt(x: number, z: number): number;
  /** World position of a latitude/longitude, on the levelled ground. */
  toWorld(lat: number, lon: number): Vector3;
  /** Where the route leaves the previous landmark (e.g. the tower's lit window), if any. */
  previousExit?: Vector3;
  /** Scene → page events (e.g. 'fired'). */
  emit(name: string, detail?: unknown): void;
  /** The terrain's materials (the intro owns their reveal). */
  terrain: { land: ShaderMaterial; water: ShaderMaterial; points: ShaderMaterial };
}

export interface LandmarkFrame {
  /** Damped journey position (vh). */
  u: number;
  entry: TimelineEntry;
  /** 0..1 through this entry's approach (1 once arrived). */
  approach: number;
  /** 0..1 through its dwell (0 before, 1 after). */
  dwell: number;
  /** The camera is within this entry's span. */
  active: boolean;
  /** The camera has settled in the dwell (for one-shot moments). */
  settled: boolean;
  time: number;
  dt: number;
  reduced: boolean;
  hovered: boolean;
  camera: Camera;
  pixelRatio: number;
}

export interface Landmark {
  root: Object3D;
  /** Hover and click targets: a click opens the stop's chapter. */
  picks: Object3D[];
  /** Where the route leaves this landmark (the next one's arrival starts here). */
  exit?: Vector3;
  update(f: LandmarkFrame): void;
  dispose(): void;
}

export type LandmarkFactory = (ctx: LandmarkContext) => Landmark;

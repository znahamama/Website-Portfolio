import type { Camera, Object3D, ShaderMaterial, Vector3 } from 'three';
import type { Lights } from '../effects';
import type { Timeline, TimelineEntry } from '../../../../journey/route';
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
  /** Two scene lights for one-shot moments (a ground pool and a flash), read by the terrain and patched landmarks. */
  lights: Lights;
  /** The whole route's timeline (for moments that span two entries, such as the cannon shot). */
  timeline: Timeline;
  /** A group in the scene for layers several stops share (the city): always visible, never under a landmark's root. */
  stage: Object3D;
  /** The route's camera (the spline alone, no rigs) at journey position u, in either framing. */
  shotAt(u: number, portrait: boolean): CameraShot;
}

/** The camera the scene is about to use (world space), for a landmark to adjust in place. */
export interface CameraShot {
  pos: Vector3;
  target: Vector3;
  fov: number;
  /** The near plane (m; 1 unless a rig brings something closer: Memorial's CAIR desk). */
  near?: number;
  /** 0..1: how much of the pointer's parallax nudge to hold off (1: none; Memorial's CAIR desk, square to the screen). */
  still?: number;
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
  /** The frame being drawn (not a sample at another position, e.g. journey.traceShot()'s). */
  live?: boolean;
}

export interface Landmark {
  root: Object3D;
  /** Hover and click targets: a click opens the stop's chapter. */
  picks: Object3D[];
  /** Where the route leaves this landmark (the next one's arrival starts here). */
  exit?: Vector3;
  update(f: LandmarkFrame): void;
  /**
   * Optional camera rig, called for the active entry after the route's spline and before
   * the panel framing: chases, follow turns, shake. Must derive only from the frame.
   */
  camera?(f: LandmarkFrame, cam: CameraShot): void;
  /** A click on one of the picks (before the chapter opens). */
  onPick?(f: { time: number; reduced: boolean }): void;
  dispose(): void;
}

/** Creates a landmark (asynchronously for those that wait on shared data, such as the city layer). */
export type LandmarkFactory = (ctx: LandmarkContext) => Landmark | Promise<Landmark>;

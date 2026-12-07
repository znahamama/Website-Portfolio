/**
 * Shared, mutable state between the DOM side of the lab (island, debug panel,
 * scroll controller) and the render loop. Plain object, no three.js: the island
 * imports it, so it must stay out of the lazy scene chunk's dependencies.
 * The render loop reads it every frame; nothing here triggers React renders.
 */
export interface SignalStats {
  fps: number;
  calls: number;
  triangles: number;
  points: number;
  dpr: number;
  /** Reduced motion in effect (after the ?motion=on override). */
  reduced: boolean;
  /** ?motion=on is overriding a reduced-motion preference. */
  forced: boolean;
  frameloop: 'always' | 'demand' | 'never';
}

export const signal = {
  /** Scroll progress 0..1. */
  progress: 0,
  /** Next frame: put the camera on the path instantly (no damping). */
  snap: true,
  /** Pointer in normalised device coords (-1..1), and whether it is a fine pointer over the page. */
  pointer: { x: 0, y: 0, active: false },
  stats: { fps: 0, calls: 0, triangles: 0, points: 0, dpr: 1, reduced: false, forced: false, frameloop: 'always' } as SignalStats,
  /** Set by the scroll controller; moves the native scroll position. */
  scrollTo: (_p: number, _immediate?: boolean) => {},
  /** Set by the scene; re-reads the CSS colour tokens (after an accent swap). */
  refreshTokens: () => {},
  /** Set by the scene: fires one Morse pulse at the hill (row hover/focus on the homepage). */
  pulse: () => {},
  /** Set by the scene under reduced motion (frameloop="demand"). */
  invalidate: () => {},
};

export const BEATS = [0, 0.2, 0.5, 0.8, 0.9, 1] as const;

/** ?p=0..1, clamped; undefined when absent or not a number. */
export function initialProgressFromUrl(): number | undefined {
  const raw = new URLSearchParams(window.location.search).get('p');
  if (raw === null || raw.trim() === '') return undefined;
  const p = Number(raw);
  return Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : undefined;
}

/** ?motion=on: full motion even under prefers-reduced-motion. Review aid only. */
export function motionForced(): boolean {
  return new URLSearchParams(window.location.search).get('motion') === 'on';
}

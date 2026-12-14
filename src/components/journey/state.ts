/**
 * Shared, mutable state between the page (scroll controller, chapters, map,
 * debug panel) and the render loop. Plain object, no three.js: the boot script
 * imports it, so it must stay out of the lazy scene chunk's dependencies.
 * The render loop reads it every frame; nothing here triggers React renders.
 */
import { timeline, type Timeline } from '../../journey/route';

export interface JourneyStats {
  fps: number;
  calls: number;
  triangles: number;
  points: number;
  dpr: number;
  tiles: number;
  reduced: boolean;
  forced: boolean;
  frameloop: 'always' | 'demand' | 'never';
}

/** One sample of journey.traceShot(). */
export interface ShotSample {
  u: number;
  /** Camera to splash (m). */
  dist: number;
  /** Ball progress 0..1. */
  s: number;
  /** The ball on screen: NDC and glow diameter (CSS px); inFrame when it is in front and within the frame. */
  ball: { x: number; y: number; px: number; inFrame: boolean } | null;
  /** The camera's height above sea level and above the ground under it (m). */
  y: number;
  clear: number;
  /** After the splash: the camera's step along its own view and its rise since the previous sample (m). */
  forward: number;
  rise: number;
  /** The splash (radar centre) in view space: z < 0 is in front of the camera. */
  radarZ: number;
}

/** One sample of journey.traceShot(n, stopId): a stop's approach and dwell. */
export interface StopSample {
  u: number;
  /** Camera to the stop's anchor (m), horizontal and 3D. */
  dist: number;
  dist3: number;
  /** The camera's height above sea level and above the ground under it (m). */
  y: number;
  clear: number;
  /** The camera's step along its own view since the previous sample (m). */
  forward: number;
  /** A tracking stop (route.ts `track`): the camera's position along the track from the anchor (m). */
  along?: number;
}

/** The summary journey.traceShot(n, stopId) returns. */
export interface StopTrace {
  stop: string;
  from: number;
  to: number;
  samples: StopSample[];
  /** The largest step-to-step increase of the distance to the anchor (m): 0 when it never increases. */
  worstIncrease: number;
  at: number | null;
  /** A tracking stop: the largest step back along the track in the dwell (m; 0 when it never goes back). */
  lane?: { worstBack: number; at: number | null };
  minClear: number;
  /** A walked dwell: the most negative step along the view (m; 0 when it never steps back). */
  backStep?: number;
  /** Samples where the camera is inside a city building (or tank) below its roof: must be empty. null: the city's data
   * has not loaded yet. */
  inBuilding: { u: number; id: number; kind: string; below: number }[] | null;
  /** The least height (m) over a roof the camera crosses (u, the building): informational. */
  roofClear?: { m: number; u: number | null; id: number | null };
  pass: boolean;
}

type Listener = (name: string, detail?: unknown) => void;
const listeners = new Set<Listener>();

/** A station's screen box (CSS px from the viewport's top left) and whether it is in view and clickable. */
/**
 * A station's pop-ups (Memorial's courses at the library): the scene writes where the station is (CSS px) and how far
 * the scroll is through them; the page (stations.ts) lays the items out round the box and shows each by scroll.
 */
export interface PopBox {
  /** The station's box (CSS px, viewport). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** vh since the first entry's cue (< 0 before it; Infinity: the last shown, reduced motion). */
  at: number;
  /** Each entry's share (vh), its fade in and out (vh), and how far its fades reach into the neighbours' shares (vh);
   * the last fades out only with `out`. */
  share: number;
  fade: number;
  overlap?: number;
  /** Each entry's own spot (CSS px; its box is placed round it) and a box none of them may cover. */
  spots?: { x: number; y: number }[];
  avoid?: { x0: number; y0: number; x1: number; y1: number }[];
  /** How far the whole sequence has gone (0 shown .. 1 gone). */
  out: number;
  on: boolean;
}

/** A country (or International) on the night sky's globe: its objects owned up to the current date, by launch year. */
export interface SkyInfo {
  id: number;
  name: string;
  /** States counted under its shape, with their years ("incl. USSR 1957–1991"). */
  incl: { name: string; from: number; to: number }[];
  note?: string;
  first: number;
  /** The date's label ("1987", "FEB 2025"). */
  to: string;
  /** Satellites, rocket bodies, debris & parts. */
  counts: [number, number, number];
}

export interface StationBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  on: boolean;
  /** Its label as the scene shows it (the button's accessible name). */
  label: string;
  /** The scene draws no brackets round it now (an untagged station, or CAIR's screen filling the frame): the page's
   * button draws its own corner brackets, so it still reads as clickable. */
  hint?: boolean;
}

export const journey = {
  timeline: timeline() as Timeline,
  /** Journey position, in vh of the route (0 … timeline.total). */
  u: 0,
  /** u / total, for the TRANSMISSION readout and ?p=. */
  progress: 0,
  /**
   * The loop's wraps (J4d step B, route.ts LOOP): how many times the scroll has gone from the route's end (the opening
   * frame again) back to its start. The scene shifts its damped position by the route's length for each; TRANSMISSION
   * counts on (100 per lap).
   */
  laps: 0,
  /** The loop holds at its end instead of wrapping (reduced motion, or a keyboard reader): "Back to the start" shows. */
  loopHold: false,
  /** Next frame: put the camera on the path instantly (no damping). */
  snap: true,
  /** 0..1: the fog "retune" that covers a jump (driven by the scroll controller). */
  retune: 0,
  /** A HUD dialog (chapter panel or map) is open: the fog bank thickens behind it. */
  dialog: null as null | { kind: 'chapter' | 'map'; entry?: string },
  /**
   * Stations in view (Memorial's), set by the scene every frame: each one's screen box (CSS px, viewport) and whether it
   * can be clicked now. The page puts a real button over each (StationCards.astro).
   */
  stations: {} as Record<string, StationBox>,
  /** Each station's pop-ups (Memorial's courses), by station id. */
  pops: {} as Record<string, PopBox>,
  /** An open station card: its station and its box (CSS px, viewport); the fog thickens behind it. */
  card: null as null | { id: string; x0: number; y0: number; x1: number; y1: number },
  /** Pointer in normalised device coords (-1..1), and whether it is a fine pointer over the page. */
  pointer: { x: 0, y: 0, active: false, clientX: 0, clientY: 0 },
  stats: { fps: 0, calls: 0, triangles: 0, points: 0, dpr: 1, tiles: 0, reduced: false, forced: false, frameloop: 'always' } as JourneyStats,
  /** Set by the scroll controller: moves the native scroll to journey position u. */
  scrollTo: (_u: number, _immediate?: boolean) => {},
  /** Set by the scroll controller: a jump covered by a fog retune (instant under reduced motion). */
  jumpTo: (_u: number) => {},
  /** Set by the page: open a stop's chapter (from the teaser, Enter, or a click on the landmark). */
  openChapter: (_entryId: string) => {},
  /** Set by the scene: re-reads the CSS colour tokens (after an accent swap). */
  refreshTokens: () => {},
  /** Set by the scene under reduced motion (frameloop="demand"). */
  invalidate: () => {},
  /**
   * The night sky's years (landmarks/night-sky.ts and SkyPanel.astro): the page sets the filters and the country it
   * shows (hover, tap or the country list; -1 none); the scene sets `on` (the years are running), `pick` (the country
   * under a viewport point, -1 none) and `info` (a country's objects up to the current date).
   */
  sky: {
    on: false,
    /** 0 all, 1 satellites, 2 rocket bodies, 3 debris & parts. */
    type: 0,
    /** 0 all, 1 LEO, 2 MEO, 3 GEO. */
    orbit: 0,
    hover: -1,
    /** The globe's disc on screen (CSS px, viewport), set by the scene: a country's card stands beside it. */
    disc: null as null | { x0: number; y0: number; x1: number; y1: number },
    pick: null as null | ((clientX: number, clientY: number) => number),
    info: null as null | ((id: number) => SkyInfo | null),
  },
  /** The visible teaser's text block (CSS px, viewport), set by the scroll controller: scene tags keep clear of it. */
  avoid: null as null | { x0: number; y0: number; x1: number; y1: number },
  /** ?debug, set by the scene: the cannon shot's transition sampled through the camera path and rigs (see JourneyScene). */
  traceShot: undefined as undefined | ((n?: number, stop?: string) => ShotSample[] | StopTrace),
  /** Events between the scene and the page (e.g. 'fired'). */
  emit(name: string, detail?: unknown) {
    for (const l of listeners) l(name, detail);
  },
  on(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** ?p=0..1, clamped; undefined when absent or not a number. */
/**
 * The ?debug tools (window.journey, traceShot, the panel) exist only in a dev build or a build made with
 * PUBLIC_JOURNEY_DEBUG=1 (`npm run build:debug`, for the scripted suites); never in the deployed site. Both are
 * replaced at build time, so a production build drops the debug code.
 */
export const DEBUG_BUILD = import.meta.env.DEV || import.meta.env.PUBLIC_JOURNEY_DEBUG === '1';
/** ?debug, where the build allows it. */
export function debugOn(): boolean {
  return DEBUG_BUILD && new URLSearchParams(location.search).has('debug');
}

export function progressFromUrl(): number | undefined {
  const raw = new URLSearchParams(location.search).get('p');
  if (raw === null || raw.trim() === '') return undefined;
  const p = Number(raw);
  return Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : undefined;
}

/** ?stop=N (a stop's number) or ?stop=<id> (a passing moment, any entry): its landing position (vh); undefined when absent or not built. */
export function stopFromUrl(): number | undefined {
  const raw = new URLSearchParams(location.search).get('stop');
  if (raw === null) return undefined;
  const e = journey.timeline.entries.find((t) => (t.entry.kind === 'stop' && String(t.entry.number) === raw) || t.entry.id === raw);
  return e?.land;
}

/**
 * #<entry id>: that entry's landing position (vh). #<station id> (Memorial's stations: #cair, the opening's "Latest:"
 * line): the station's moment complete, its last cue (where the keyboard's Tab scrolls to it: keyboard.ts).
 */
export function hashTarget(hash = location.hash): number | undefined {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  if (!id) return undefined;
  const entries = journey.timeline.entries;
  const land = entries.find((t) => t.entry.id === id)?.land;
  if (land !== undefined) return land;
  for (const te of entries) {
    const s = te.entry.kind === 'stop' ? te.entry.stations?.find((x) => x.id === id) : undefined;
    if (s) return te.cues[s.cues.desktop[1]];
  }
  return undefined;
}

/** ?motion=on: full motion even under prefers-reduced-motion. Review aid only. */
export function motionForced(): boolean {
  return new URLSearchParams(location.search).get('motion') === 'on';
}

export function prefersReduced(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches && !motionForced();
}

/** ?fire=τ: freezes a landmark's firing clock τ seconds after the trigger (negative: holds before it). Review aid only. */
export function fireFromUrl(): number | undefined {
  const raw = new URLSearchParams(location.search).get('fire');
  if (raw === null || raw.trim() === '') return undefined;
  const t = Number(raw);
  return Number.isFinite(t) ? t : undefined;
}

/** ?sweep=θ: freezes a radar sweep θ degrees past its start (and holds its splash and tags to match). Review aid only. */
export function sweepFromUrl(): number | undefined {
  const raw = new URLSearchParams(location.search).get('sweep');
  if (raw === null || raw.trim() === '') return undefined;
  const t = Number(raw);
  return Number.isFinite(t) ? t : undefined;
}

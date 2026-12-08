/**
 * The journey through St. John's, as data. The single source of truth for:
 *  - the order of stops and passing moments, and each one's real position;
 *  - every scroll length (segment lengths, camera shot positions, text marks):
 *    nothing else in CSS, Astro or the scene hard-codes a vh value, so the whole
 *    journey's pacing can be retuned here in one pass;
 *  - which content each stop opens.
 *
 * Plain TypeScript, no three.js: Astro (DOM offsets), the scene and
 * scripts/signal-terrain.mjs (landmark land checks) all import it.
 *
 * Frame: x = east, y = up (metres above sea level), z = south, metres from
 * Cabot Tower (OSM relation 7531386), equirectangular at JOURNEY_LAT0. The same
 * frame as the lab (src/components/three/signal/terrain.ts).
 *
 * Adding a stop (J2+): give its entry `status: 'built'`, an `approach` and a
 * `dwell`, write its landmark module, and move nothing else: offsets after it
 * are recomputed by timeline().
 */

// ── Frame ────────────────────────────────────────────────────────────────────

/** Cabot Tower, OSM relation 7531386: the origin. */
export const ORIGIN = { lat: 47.5701133, lon: -52.6820528 } as const;
/** Latitude of the equirectangular projection (the lab's heightmap centre). */
export const JOURNEY_LAT0 = 47.57;
const R = 6371008.8;
const M_PER_DEG_LAT = (Math.PI / 180) * R;
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((JOURNEY_LAT0 * Math.PI) / 180);

/** Local metres (x east, z south) of a latitude/longitude. */
export function toLocal(lat: number, lon: number): { x: number; z: number } {
  return { x: (lon - ORIGIN.lon) * M_PER_DEG_LON, z: -(lat - ORIGIN.lat) * M_PER_DEG_LAT };
}

// ── Types ────────────────────────────────────────────────────────────────────

/** A height: metres above the entry's anchor ground (number), or above sea level. */
export type Y = number | { sea: number };
export type Vec3 = readonly [number, Y, number];

/** A camera key. `at` is vh from the start of its segment; pos/target are metres from the entry's anchor. */
export interface Shot {
  at: number;
  pos: Vec3;
  target: Vec3;
  fov: number;
  /** Portrait framing (phones). Falls back to pos/target/fov. */
  mobile?: { pos?: Vec3; target?: Vec3; fov?: number };
}

/** A piece of DOM text placed on the scroll: `at` vh from its segment start, fully visible for ±`hold` vh. */
export interface Mark {
  at: number;
  hold?: number;
}

export interface Segment {
  /** Scroll length, in vh. */
  length: number;
  shots: Shot[];
  /** Fog density keys [vh from segment start, density]; eased like the lab's FOG track. */
  fog?: readonly (readonly [number, number])[];
  /** Named text marks within the segment (beats, teaser, end marker). */
  marks?: Record<string, Mark>;
  /** Named scroll cues for the scene (vh from segment start): e.g. when a beam leaves, when the camera chases it. */
  cues?: Record<string, number>;
  /** How close the camera may come to the ground in this segment (metres). Default 6. */
  clearance?: number;
}

export type ContentRef =
  | { kind: 'intro' }
  | { kind: 'project'; slug: string }
  | { kind: 'experience'; ids: string[] }
  | { kind: 'contact' };

export interface Place {
  lat: number;
  lon: number;
  /** Where the position comes from. */
  source: string;
}

export type LandmarkId = 'cabot-tower' | 'queens-battery';

interface EntryBase {
  id: string;
  /** Place name, as on the map and the HUD. */
  name: string;
  place: Place;
  content: ContentRef;
  status: 'built' | 'in-progress';
  landmark?: LandmarkId;
  /** Levels the terrain to the anchor's height within `radius`, eased back to the data by radius + blend. */
  ground?: { radius: number; blend: number; offset?: number };
  /** Terrain LOD focus: 'fine' allows 2 m grid spacing near the anchor, 'close' 1 m (for eye-level shots). */
  detail?: 'close' | 'fine' | 'normal';
}

export interface Stop extends EntryBase {
  kind: 'stop';
  number: number;
  /** Travel from the previous entry to this one. Stop 0 has none. */
  approach?: Segment;
  dwell?: Segment;
  /** Camera framing while the chapter panel is open (relative to the anchor). */
  panel?: { desktop: Omit<Shot, 'at' | 'mobile'>; mobile: Omit<Shot, 'at' | 'mobile'> };
  /** vh into the dwell where ?stop=, the map and #hash land. Default: the dwell start. */
  land?: number;
}

export interface Moment extends EntryBase {
  kind: 'moment';
  pass?: Segment;
}

export type Entry = Stop | Moment;

/** Temporary end of the built route (J1 only; moves after each new stop until the route closes). */
export interface End {
  kind: 'end';
  id: 'end';
  name: string;
  place: Place;
  approach: Segment;
  hold: Segment;
}

// ── The route ────────────────────────────────────────────────────────────────

/**
 * Stop 0 replays the lab (/lab/signal/, commit 3a9dfb4) one for one: its keys sit
 * at lab progress × INTRO_UNIT vh, and the intro's reveal timing is measured in
 * the same unit (see landmarks/cabot-tower.ts).
 */
export const INTRO_UNIT = 500;
const lab = (p: number) => p * INTRO_UNIT;

const QUEENS_BATTERY: Place = {
  // Centroid of the six historic=cannon nodes 11117330041–46 inside the battery (OSM way 227052576).
  lat: 47.5686084,
  lon: -52.6859356,
  source: 'OSM way 227052576 (Queen’s Battery) and its six historic=cannon nodes',
};
const CABOT_TOWER: Place = { lat: ORIGIN.lat, lon: ORIGIN.lon, source: 'OSM relation 7531386 (Cabot Tower)' };
const HARBOUR: Place = { lat: 47.56406, lon: -52.69901, source: 'OSM relation 13591771 (St. John’s Harbour)' };

export const ROUTE: Entry[] = [
  {
    kind: 'stop',
    number: 0,
    id: 'cabot-tower',
    name: 'Cabot Tower',
    place: CABOT_TOWER,
    content: { kind: 'intro' },
    status: 'built',
    landmark: 'cabot-tower',
    ground: { radius: 10, blend: 16, offset: -0.4 },
    detail: 'fine',
    dwell: {
      length: lab(0.9),
      shots: [
        // The lab's keys (src/components/three/signal/path.ts), y relative to the tower's floor.
        { at: lab(0), pos: [-1150, { sea: 40 }, 780], target: [-40, -30, 20], fov: 30 },
        { at: lab(0.2), pos: [-30, 9, 50], target: [-6, 9.5, -4], fov: 38 },
        { at: lab(0.35), pos: [-62, 22, -18], target: [0, 8, 0], fov: 40 },
        { at: lab(0.5), pos: [52, 32, -58], target: [-210, -70, 190], fov: 42 },
        { at: lab(0.65), pos: [-24, 40, 66], target: [140, -10, -40], fov: 42 },
        { at: lab(0.8), pos: [-84, 31, 73], target: [85, 7, -24], fov: 40 },
        // Hold on the Poldhu beat while the signal arrives.
        { at: lab(0.9), pos: [-80, 32, 70], target: [85, 7, -24], fov: 40 },
      ],
      fog: [
        [lab(0), 0.001],
        [lab(0.12), 0.002],
        [lab(0.2), 0.0026],
        [lab(0.5), 0.00027],
        [lab(0.8), 0.00015],
      ],
      marks: {
        receiving: { at: lab(0) },
        tower: { at: lab(0.2) },
        marconi: { at: lab(0.5) },
        poldhu: { at: lab(0.8) },
      },
    },
  },
  {
    kind: 'stop',
    number: 1,
    id: 'queens-battery',
    name: 'Queen’s Battery',
    place: QUEENS_BATTERY,
    content: { kind: 'project', slug: 'flame-frontier' },
    status: 'built',
    landmark: 'queens-battery',
    ground: { radius: 20, blend: 14, offset: 0 },
    detail: 'close',
    // The beam leaves the tower's lit window and the camera rides behind it, down the hill
    // to the hero gun (OSM node 11117330046, at [-19.2, 0, 3.1] from the anchor). Between the
    // cues the landmark's camera rig chases the beam head; the shots below hold the ends.
    approach: {
      length: 300,
      shots: [
        // Behind the tower's turret, looking down the hill along the beam's path.
        { at: 30, pos: [306, { sea: 186 }, -190], target: [150, { sea: 146 }, -70], fov: 46 },
        // The dive: above and behind the hero gun as the beam comes down onto its vent.
        { at: 250, pos: [-4, 9, -12], target: [-19, 1, 3], fov: 46, mobile: { pos: [0, 11, -16], target: [-19, 0, 3], fov: 50 } },
      ],
      fog: [
        [0, 0.00015],
        [300, 0.0004],
      ],
      cues: { beamLeaves: 30, chaseIn: 55, dive: 235, vent: 275, chaseOut: 292 },
      clearance: 1.2,
    },
    dwell: {
      length: 260,
      shots: [
        // Eye level behind the hero gun's right shoulder, looking south across the breech: the gun
        // fills a third of the frame, centre-right, its barrel pointing away towards the harbour; the
        // west parapet and the Narrows behind. Held through the teaser.
        {
          at: 0,
          pos: [-19.6, 1.8, -3.4],
          target: [-17.2, 0.7, 9],
          fov: 40,
          mobile: { pos: [-19.6, 2.3, -5.6], target: [-18.6, 2.9, 9], fov: 44 },
        },
        {
          at: 120,
          pos: [-19.3, 1.85, -3.0],
          target: [-17.4, 0.8, 9],
          fov: 40,
          mobile: { pos: [-19.4, 2.35, -5.3], target: [-18.7, 2.9, 9], fov: 44 },
        },
        // Low behind the gun, looking out along the trajectory towards the harbour (the shot's way).
        {
          at: 220,
          pos: [-13.5, 3.2, -4.2],
          target: [-80, 6, 60],
          fov: 42,
          mobile: { pos: [-12.5, 4.2, -6.4], target: [-80, 3, 60], fov: 46 },
        },
      ],
      fog: [
        [0, 0.0004],
        [260, 0.0003],
      ],
      marks: { teaser: { at: 80, hold: 90 } },
      clearance: 1.2,
    },
    land: 80,
    panel: {
      // A pan from the arrival: the smoking gun moves into the clear (left) half; the fog bank takes the right.
      desktop: { pos: [-18.6, 2.2, -4.6], target: [-23.6, 1.2, 8], fov: 42 },
      // Phones: the gun sits in the top third, above the sheet.
      mobile: { pos: [-19.6, 6, -9], target: [-18.8, -12, 6], fov: 46 },
    },
  },
  {
    kind: 'stop',
    number: 2,
    id: 'harbour',
    name: 'St. John’s Harbour',
    place: HARBOUR,
    content: { kind: 'project', slug: 'tender-radar' },
    status: 'in-progress',
  },
  {
    kind: 'stop',
    number: 3,
    id: 'port',
    name: 'The port',
    // Harbour Drive piers; J3 picks the exact pier from OSM.
    place: { lat: 47.5631, lon: -52.7063, source: 'Harbour Drive piers (approximate; J3 verifies)' },
    content: { kind: 'project', slug: 'aws-image-ocr-pipeline' },
    status: 'in-progress',
  },
  {
    kind: 'stop',
    number: 4,
    id: 'jellybean-row',
    name: 'Jellybean Row',
    place: { lat: 47.56739, lon: -52.70448, source: 'OSM node 11118258222 (Jelly Bean Row)' },
    content: { kind: 'project', slug: 'jobdone' },
    status: 'in-progress',
  },
  {
    kind: 'moment',
    id: 'george-street',
    name: 'George Street',
    place: { lat: 47.56158, lon: -52.71091, source: 'OSM way 154420813 (George Street)' },
    content: { kind: 'project', slug: 'playlist-migrator' },
    status: 'in-progress',
  },
  {
    kind: 'stop',
    number: 5,
    id: 'memorial-university',
    name: 'Memorial University',
    place: { lat: 47.57336, lon: -52.73376, source: 'OSM way 843545518 (Memorial University, St. John’s campus)' },
    content: { kind: 'experience', ids: ['cair-memorial', 'bsc-memorial', 'aws-solutions-architect'] },
    status: 'in-progress',
  },
  {
    kind: 'moment',
    id: 'night-sky',
    name: 'The night sky',
    place: { lat: 47.5701, lon: -52.7, source: 'Sky over the city (no landmark)' },
    content: { kind: 'project', slug: 'satellite-launch-visualizations' },
    status: 'in-progress',
  },
  {
    kind: 'stop',
    number: 6,
    id: 'transmit',
    name: 'Cabot Tower',
    place: CABOT_TOWER,
    content: { kind: 'contact' },
    status: 'in-progress',
  },
];

/** Temporary end (J1): follow the shot's trajectory out over the Narrows to a wide view of the harbour. */
export const END: End = {
  kind: 'end',
  id: 'end',
  name: 'St. John’s Harbour',
  place: HARBOUR,
  approach: {
    length: 240,
    shots: [
      // Rising over the battery, looking along the shot's trajectory to where it came down.
      { at: 100, pos: [1000, { sea: 160 }, -530], target: [672, { sea: 40 }, -234], fov: 42 },
      {
        at: 240,
        pos: [800, { sea: 235 }, -250],
        target: [-480, { sea: 0 }, -30],
        fov: 40,
        mobile: { pos: [860, { sea: 300 }, -280], target: [-420, { sea: 0 }, -20], fov: 46 },
      },
    ],
    fog: [
      [0, 0.0003],
      [240, 0.00018],
    ],
  },
  hold: {
    length: 100,
    shots: [
      {
        at: 100,
        pos: [780, { sea: 240 }, -240],
        target: [-480, { sea: 0 }, -30],
        fov: 40,
        mobile: { pos: [840, { sea: 305 }, -270], target: [-420, { sea: 0 }, -20], fov: 46 },
      },
    ],
    marks: { end: { at: 100, hold: 200 } },
  },
};

// ── Timeline ─────────────────────────────────────────────────────────────────

export type Built = Stop | Moment | End;

export interface TimelineEntry {
  entry: Built;
  /** Index among built entries (and the end). */
  index: number;
  /** vh where this entry's first segment (approach/pass) starts. */
  start: number;
  /** vh where the dwell (or the pass, or the end's hold) starts. */
  dwellStart: number;
  /** vh where this entry ends (the next one's start). */
  end: number;
  /** Absolute vh of each named mark. */
  marks: Record<string, { at: number; hold: number }>;
  /** Absolute vh that ?stop=, the map and #hash land on. */
  land: number;
  /** Absolute vh of each named scroll cue. */
  cues: Record<string, number>;
}

export interface TimelineShot extends Shot {
  /** Absolute vh. */
  u: number;
  /** The entry whose anchor the shot is relative to. */
  anchor: Built;
  /** Its segment's ground clearance (metres). */
  clearance: number;
}

export interface Timeline {
  entries: TimelineEntry[];
  shots: TimelineShot[];
  fog: [number, number][];
  /** Total scroll length in vh (the page scrolls through this; the story element is one screen taller). */
  total: number;
}

/** Default hold for marks: the lab's beats are fully visible for ±16 vh (0.16 of 100 vh). */
export const DEFAULT_HOLD = 16;
/** Default ground clearance of the camera (metres). */
export const DEFAULT_CLEARANCE = 6;

export function isBuilt(e: Entry): boolean {
  return e.status === 'built';
}

/** Lays the built entries end to end, then the temporary end. */
export function timeline(route: Entry[] = ROUTE, end: End | null = END): Timeline {
  const entries: TimelineEntry[] = [];
  const shots: TimelineShot[] = [];
  const fog: [number, number][] = [];
  let u = 0;
  let cues: Record<string, number> = {};
  const add = (seg: Segment | undefined, anchor: Built, base: number, marks: TimelineEntry['marks']) => {
    if (!seg) return 0;
    for (const s of seg.shots) shots.push({ ...s, u: base + s.at, anchor, clearance: seg.clearance ?? DEFAULT_CLEARANCE });
    for (const [at, d] of seg.fog ?? []) fog.push([base + at, d]);
    for (const [k, m] of Object.entries(seg.marks ?? {})) marks[k] = { at: base + m.at, hold: m.hold ?? DEFAULT_HOLD };
    for (const [k, at] of Object.entries(seg.cues ?? {})) cues[k] = base + at;
    return seg.length;
  };
  // Built entries must be contiguous from the start: an in-progress stop ends the walk.
  for (const e of route) {
    if (!isBuilt(e)) break;
    const marks: TimelineEntry['marks'] = {};
    cues = {};
    const start = u;
    if (e.kind === 'stop') {
      if (e.number > 0 && !e.approach) throw new Error(`route: built stop ${e.id} needs an approach`);
      if (!e.dwell) throw new Error(`route: built stop ${e.id} needs a dwell`);
      u += add(e.approach, e, u, marks);
      const dwellStart = u;
      u += add(e.dwell, e, u, marks);
      entries.push({ entry: e, index: entries.length, start, dwellStart, end: u, marks, land: dwellStart + (e.land ?? 0), cues });
    } else {
      if (!e.pass) throw new Error(`route: built moment ${e.id} needs a pass`);
      u += add(e.pass, e, u, marks);
      entries.push({ entry: e, index: entries.length, start, dwellStart: start, end: u, marks, land: start + e.pass.length / 2, cues });
    }
  }
  if (end) {
    const marks: TimelineEntry['marks'] = {};
    cues = {};
    const start = u;
    u += add(end.approach, end, u, marks);
    const dwellStart = u;
    u += add(end.hold, end, u, marks);
    entries.push({ entry: end, index: entries.length, start, dwellStart, end: u, marks, land: dwellStart, cues });
  }
  for (let i = 1; i < shots.length; i++) {
    if (shots[i]!.u <= shots[i - 1]!.u) throw new Error(`route: camera shots out of order at ${shots[i]!.u} vh`);
  }
  return { entries, shots, fog, total: u };
}

/** Which timeline entry is active at journey position u (vh). */
export function entryAt(t: Timeline, u: number): TimelineEntry {
  for (const e of t.entries) if (u < e.end) return e;
  return t.entries[t.entries.length - 1]!;
}

/** A one-line pacing summary, for the build log and ?debug. */
export function pacing(t: Timeline): string {
  return (
    t.entries
      .map((e) => `${e.entry.id} ${Math.round(e.dwellStart - e.start)}+${Math.round(e.end - e.dwellStart)}`)
      .join(' · ') + ` = ${Math.round(t.total)} vh`
  );
}

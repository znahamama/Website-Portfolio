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
  /** Low fog banks on the water (fog-banks.ts), keys [vh from segment start, 0..1]; none before the first key. */
  banks?: readonly (readonly [number, number])[];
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

export type LandmarkId = 'cabot-tower' | 'queens-battery' | 'harbour' | 'port';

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
/**
 * Berth 5 (OSM way 119104089): the west face of the pier at the harbour's west end, between Berth 4
 * (way 115010465, its east face) and the slip along the West End shore. The anchor is the middle of
 * the berth line (its two nodes at local [-1963.0, 1134.2] and [-2080.5, 1245.7]).
 */
const PORT: Place = { lat: 47.5594118, lon: -52.7090015, source: 'OSM way 119104089 (Berth 5, Harbour Drive)' };
const JELLYBEAN_ROW: Place = { lat: 47.56739, lon: -52.70448, source: 'OSM node 11118258222 (Jelly Bean Row)' };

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
      length: 200,
      shots: [
        // Behind the tower's turret, looking down the hill along the beam's path.
        { at: 20, pos: [306, { sea: 186 }, -190], target: [150, { sea: 146 }, -70], fov: 46 },
        // The dive: above and behind the hero gun as the beam comes down onto its vent.
        { at: 167, pos: [-4, 9, -12], target: [-19, 1, 3], fov: 46, mobile: { pos: [0, 11, -16], target: [-19, 0, 3], fov: 50 } },
      ],
      fog: [
        [0, 0.00015],
        [200, 0.0004],
      ],
      cues: { beamLeaves: 20, chaseIn: 37, dive: 157, vent: 183, chaseOut: 195 },
      clearance: 1.2,
    },
    dwell: {
      length: 260,
      shots: [
        // (J2: rotated 15° about the gun with its re-aim at the harbour basin, shot.ts.)
        // Eye level behind the hero gun's right shoulder, looking south across the breech: the gun
        // fills a third of the frame, centre-right, its barrel pointing away towards the harbour; the
        // west parapet and the Narrows behind. Held through the teaser.
        {
          at: 0,
          pos: [-17.9, 1.8, -3.3],
          target: [-18.8, 0.7, 9.3],
          fov: 40,
          mobile: { pos: [-17.3, 2.3, -5.4], target: [-20.1, 2.9, 8.9], fov: 44 },
        },
        {
          at: 120,
          pos: [-17.7, 1.85, -2.8],
          target: [-19.0, 0.8, 9.3],
          fov: 40,
          mobile: { pos: [-17.2, 2.35, -5.1], target: [-20.2, 2.9, 8.9], fov: 44 },
        },
        // Held until the gun goes off at the `fire` cue; from there the shot's rig (landmarks/shot.ts)
        // takes the camera from this pose down the arc to the splash, only ever closer to it.
        {
          at: 165,
          pos: [-17.6, 1.85, -2.6],
          target: [-19.1, 0.8, 9.3],
          fov: 40,
          mobile: { pos: [-17.1, 2.35, -4.9], target: [-20.3, 2.9, 8.9], fov: 44 },
        },
      ],
      fog: [
        [0, 0.0004],
        [260, 0.0003],
      ],
      marks: { teaser: { at: 80, hold: 90 } },
      // Scrolling past `fire` sets the gun off (a click on it fires it sooner); `fire`→`clear` carries
      // the ball only its first few metres out of the muzzle (the launch, gun and smoke in frame),
      // then scroll carries it on to the harbour (stop 2's `splash` cue).
      cues: { fire: 165, clear: 174 },
      clearance: 1.2,
    },
    land: 80,
    panel: {
      // A pan from the arrival: the smoking gun moves into the clear (left) half; the fog bank takes the right.
      desktop: { pos: [-16.6, 2.2, -4.2], target: [-24.7, 1.2, 6.7], fov: 42 },
      // Phones: the gun sits in the top third, above the sheet.
      mobile: { pos: [-16.5, 6, -8.7], target: [-19.6, -12, 6], fov: 46 },
    },
  },
  {
    kind: 'stop',
    number: 2,
    id: 'harbour',
    name: 'St. John’s Harbour',
    place: HARBOUR,
    content: { kind: 'project', slug: 'tender-radar' },
    status: 'built',
    landmark: 'harbour',
    // The anchor is open water: the default 4 m terrain grid is enough (buildings sit on the sampled heights).
    detail: 'normal',
    // The anchor is the harbour's OSM centroid, on the water (local [-1272, 673]); the shot comes
    // down at [232, 0, -113] from it (landmarks/shot.ts), the downtown wharves (Harbour Drive,
    // berths 12–17) run from about [-320, ·, -230] to [180, ·, -650], the ships lie north-west of
    // it and the downtown core west-north-west, behind them.
    // Until `splash` the shot's rig has the camera (from stop 1's `fire` cue, behind the ball,
    // only ever closer to the splash), and it comes in low from the east-south-east. From the
    // splash to the arrival the harbour's rig glides it forward and up from there to the first
    // key below (barely moving until `splashEnd`, while the spray plays), only ever forward.
    approach: {
      length: 210,
      shots: [
        // Arrival: east-south-east of the splash, looking west-north-west across the radar to the
        // ships and the lit downtown; the splash and its rings below, in front. Pitched a little up
        // (J3): the horizon at about 55% of the height at 1440, so the teaser sits over the sky and
        // the city spreads out below it; low enough (85 m) that the radar's centre stays in frame.
        {
          at: 210,
          pos: [502, { sea: 85 }, -43],
          target: [-428, { sea: 122 }, -323],
          fov: 46,
          mobile: { pos: [512, { sea: 150 }, -13], target: [-288, { sea: 40 }, -343], fov: 54 },
        },
      ],
      fog: [
        [0, 0.0003],
        [100, 0.00022],
        [210, 0.00026],
      ],
      // The banks gather over the water after the splash.
      banks: [
        [100, 0],
        [200, 1],
      ],
      // The spray plays over `splash`→`splashEnd` (and at least 1.2 s of real time).
      cues: { splash: 100, splashEnd: 128, settle: 190 },
    },
    dwell: {
      length: 260,
      shots: [
        // Held through the teaser (a slow drift on, forward along the view), then on towards the wharves.
        {
          at: 120,
          pos: [494, { sea: 84 }, -45],
          target: [-436, { sea: 121 }, -325],
          fov: 46,
          mobile: { pos: [504, { sea: 149 }, -15], target: [-296, { sea: 40 }, -345], fov: 54 },
        },
        {
          at: 260,
          pos: [459, { sea: 81 }, -56],
          target: [-471, { sea: 118 }, -336],
          fov: 46,
          mobile: { pos: [469, { sea: 146 }, -26], target: [-331, { sea: 38 }, -356], fov: 54 },
        },
      ],
      fog: [[260, 0.00026]],
      banks: [[260, 1]],
      marks: { teaser: { at: 80, hold: 90 } },
    },
    land: 80,
    panel: {
      // From over the south side of the basin, looking north-west across the radar's centre to the
      // wharves: the whole sweep and the ships in the clear (left) half, downtown behind.
      desktop: { pos: [412, { sea: 110 }, 127], target: [194, { sea: 0 }, -323], fov: 44 },
      // Phones: higher and looking down, so the harbour sits in the top third above the sheet.
      mobile: { pos: [412, { sea: 190 }, 160], target: [250, { sea: -220 }, -150], fov: 50 },
    },
  },
  {
    kind: 'stop',
    number: 3,
    id: 'port',
    name: 'The port',
    place: PORT,
    content: { kind: 'project', slug: 'aws-image-ocr-pipeline' },
    status: 'built',
    landmark: 'port',
    // A low camera over the pier apron: 2 m terrain near the anchor. No levelling (the anchor is the quay edge).
    detail: 'fine',
    // From the harbour, one continuous move: down from the radar to 25–40 m and west along the waterfront,
    // past the ships at berths 12–14 and at anchor, round the pier's north end into the slip off Berth 5.
    // Its distance to the anchor never increases (journey.traceShot(n, 'port')).
    approach: {
      length: 155,
      shots: [
        { at: 60, pos: [640, { sea: 44 }, -470], target: [180, { sea: 14 }, -200], fov: 44, mobile: { pos: [660, { sea: 48 }, -470], fov: 52 } },
        { at: 112, pos: [190, { sea: 34 }, -205], target: [40, { sea: 8 }, -60], fov: 44, mobile: { pos: [200, { sea: 38 }, -210], fov: 52 } },
        // Arrival: over the harbour off the pier's north-west corner, looking south along Berth 5: open water
        // north of Berth 4 on the left (the teaser), the pipeline on the berth's north half on the right.
        { at: 155, pos: [56, { sea: 30 }, -115], target: [70.3, { sea: 3 }, -6.1], fov: 46, mobile: { pos: [56, { sea: 44 }, -122], target: [34, { sea: 27 }, -4], fov: 50 } },
      ],
      fog: [
        [0, 0.00026],
        [155, 0.00024],
      ],
      banks: [
        [0, 1],
        [155, 0.6],
      ],
      clearance: 8,
    },
    dwell: {
      length: 300,
      shots: [
        { at: 120, pos: [56.2, { sea: 30 }, -113], target: [70.5, { sea: 3 }, -4.1], fov: 46, mobile: { pos: [55.7, { sea: 44 }, -120], target: [33.7, { sea: 27 }, -2], fov: 50 } },
        { at: 300, pos: [56.6, { sea: 30 }, -109], target: [70.9, { sea: 3 }, -0.1], fov: 46, mobile: { pos: [55, { sea: 44 }, -116], target: [33, { sea: 27 }, 2], fov: 50 } },
      ],
      fog: [[300, 0.00024]],
      banks: [[300, 0.6]],
      marks: { teaser: { at: 80, hold: 90 } },
      // The pipeline's beats (landmarks/port.ts), in its real order: each runs from its cue to the next
      // (`done` closes the last), with a real-time minimum per beat; parked, the sequence loops.
      cues: { upload: 30, trigger: 75, read: 110, store: 160, serve: 205, done: 245 },
      clearance: 8,
    },
    land: 80,
    panel: {
      // A turn to the right: the pipeline moves into the clear (left) half; the fog bank takes the right.
      // The pipeline (shed at about (55, −32) to the beam's end at (13, −12)) in the clear left half.
      desktop: { pos: [75, { sea: 34 }, -100], target: [15, { sea: 6 }, -36], fov: 46 },
      // Phones: higher and looking down, the pipeline in the top third above the sheet.
      mobile: { pos: [60, { sea: 80 }, -140], target: [49, { sea: -22 }, -81], fov: 50 },
    },
  },
  {
    kind: 'stop',
    number: 4,
    id: 'jellybean-row',
    name: 'Jellybean Row',
    place: JELLYBEAN_ROW,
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

/** Temporary end (J3, until stop 4): on from the port, up off the water towards Jellybean Row. */
export const END: End = {
  kind: 'end',
  id: 'end',
  name: 'Jellybean Row',
  place: JELLYBEAN_ROW,
  // The anchor is the Jelly Bean Row node, local [-1683, 303]; the port lies 940 m south-south-west of it.
  approach: {
    length: 200,
    shots: [
      {
        at: 110,
        pos: [-300, { sea: 70 }, 740],
        target: [0, { sea: 40 }, 0],
        fov: 42,
        mobile: { pos: [-300, { sea: 90 }, 740], fov: 50 },
      },
      {
        at: 200,
        pos: [-250, { sea: 110 }, 620],
        target: [0, { sea: 30 }, 0],
        fov: 42,
        mobile: { pos: [-250, { sea: 130 }, 620], fov: 50 },
      },
    ],
    fog: [
      [0, 0.00024],
      [200, 0.0002],
    ],
    banks: [
      [0, 0.6],
      [200, 0.2],
    ],
  },
  hold: {
    length: 100,
    shots: [
      {
        at: 100,
        pos: [-245, { sea: 112 }, 610],
        target: [0, { sea: 30 }, 0],
        fov: 42,
        mobile: { pos: [-245, { sea: 132 }, 610], fov: 50 },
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
  banks: [number, number][];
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
  const banks: [number, number][] = [];
  let u = 0;
  let cues: Record<string, number> = {};
  const add = (seg: Segment | undefined, anchor: Built, base: number, marks: TimelineEntry['marks']) => {
    if (!seg) return 0;
    for (const s of seg.shots) shots.push({ ...s, u: base + s.at, anchor, clearance: seg.clearance ?? DEFAULT_CLEARANCE });
    for (const [at, d] of seg.fog ?? []) fog.push([base + at, d]);
    for (const [at, d] of seg.banks ?? []) banks.push([base + at, d]);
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
  return { entries, shots, fog, banks, total: u };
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

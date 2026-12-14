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

/**
 * A framing solved per viewport (frameSubject() in the scene's camera.ts): the camera looks along `look`, tilted by
 * `pitch`, from wherever puts every subject point, as large as possible, inside the safe area: the screen right of
 * the stop's teaser (desktop) or below it (phones), clear of the top bar and the bottom HUD, at the teaser's resting
 * place (its mark). Solved again on resize; no hand-tuning per screen.
 */
export interface Fit {
  /** The subject: points (metres from the anchor) that must all lie in the safe area. */
  subject: readonly Vec3[];
  /** The horizontal view direction [x, z] (any length). */
  look: readonly [number, number];
  /** Degrees above the horizontal (negative looks down). */
  pitch: number;
  /**
   * Right of the teaser (desktop), below it (phones), the whole band once the teaser has scrolled away, or clear of
   * the chapter panel (left of it on desktops, above the sheet on phones).
   */
  region: 'right' | 'below' | 'clear' | 'panel';
  /** Room kept round the subject for its labels (CSS px): top, right, bottom, left. */
  pad?: readonly [number, number, number, number];
  /** Metres back from the fitted pose, along the ray through the safe area's centre (a drift's earlier keys). */
  back?: number;
  /**
   * A preferred camera position (metres from the anchor): across the axis the fit leaves free, the camera stays as
   * close to it as the safe area allows (instead of centring the subject), e.g. ahead of where a rig hands over.
   */
  prefer?: Vec3;
  /**
   * Keeps the camera between `min` and `max` metres (horizontally) from a point (metres from the anchor), e.g. where
   * a rig's glide begins, so the glide stays forward at every screen size: closer than `min`, it backs off along the
   * ray through the safe area's centre; needing more room than `max` allows, the lens changes (the nearest that fits).
   */
  reach?: { from: Vec3; min: number; max: number };
  /**
   * Where on screen the subject goes, as fractions of the viewport [x0, y0, x1, y1] (y down), within the region's safe
   * area (the two are intersected): e.g. a hero in the lower-right third.
   */
  area?: readonly [number, number, number, number];
}

/** A key placed on a neighbouring key's line of sight: `along` metres (horizontally) ahead of it, or behind (< 0). */
export interface Relative {
  key: 'prev' | 'next';
  along: number;
}

/** A fixed framing: pos/target are metres from the entry's anchor. */
export interface Framing {
  pos: Vec3;
  target: Vec3;
  fov: number;
}

/** A framing solved per viewport. */
export interface FitFraming {
  fit: Fit;
  fov: number;
}

/**
 * A camera key. `at` is vh from the start of its segment. Either pos/target (metres from the entry's anchor) or a
 * `fit` (solved per viewport); `fov` is the vertical field of view at 16:10.
 */
export interface Shot {
  at: number;
  pos?: Vec3;
  target?: Vec3;
  fit?: Fit;
  /** On the previous or next key's line of sight (e.g. a glide's last key, lined up behind a fitted arrival). */
  from?: Relative;
  fov: number;
  /** Portrait framing (phones). Falls back to the desktop key's pos/target/fit/from and fov. */
  mobile?: { pos?: Vec3; target?: Vec3; fit?: Fit; from?: Relative; fov?: number };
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

export type LandmarkId = 'cabot-tower' | 'queens-battery' | 'harbour' | 'port' | 'jellybean-row' | 'george-street' | 'memorial' | 'night-sky' | 'transmit';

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
  /** Camera framing while the chapter panel is open (relative to the anchor). */
  panel?: { desktop: Framing | FitFraming; mobile: Framing | FitFraming };
  /** vh into the dwell (a moment's pass) where ?stop=, the map and #hash land. Default: its start (a moment without an approach: the pass's middle). */
  land?: number;
  /**
   * Where the teaser's text block sits in the screen at rest: centred (default), or at the top of the sky band, under
   * the top bar (a stop whose skyline rises into the middle band; journey.fitCheck() checks the gap above it).
   */
  teaser?: 'centre' | 'top';
}

export interface Stop extends EntryBase {
  kind: 'stop';
  number: number;
  /** Travel from the previous entry to this one. Stop 0 has none. */
  approach?: Segment;
  dwell?: Segment;
  /**
   * A dwell that tracks along a line (the port's lane): its horizontal direction [x, z]. journey.traceShot() then
   * checks the dwell's camera only ever moves along it (never back) up to its `done` cue (after it, the end move turns
   * for the next stop), and the approach alone for the distance rule.
   */
  track?: readonly [number, number];
  /**
   * A dwell walked along a path (Memorial University, first person): its polyline [x, z], metres from the anchor.
   * journey.traceShot() then checks the dwell's camera only ever moves on along it (its position along the path never
   * falls), and the approach alone for the distance rule.
   */
  walk?: readonly (readonly [number, number])[];
  /**
   * Approved stretches of the walk (each between two of the dwell's cues) that move back against the view: Memorial's
   * pull-back from the study's window, and the lean back at the CAIR desk. traceShot leaves both of its walk checks (position along the path, steps
   * against the view) out over it, and takes the position along the path up again from where it ends.
   */
  walkBack?: readonly (readonly [string, string])[];
  /**
   * Approved stretches of the approach (each between two of its cues) that move away from the anchor: Queen's
   * Battery's swing round Cabot Tower, from the tower's last pose (233 m from the battery) to the frame behind the
   * turret as the beam leaves (360 m; approved 2026-12-14, option (a): no visual change). traceShot leaves its distance
   * rule out over it (and the first step after it).
   */
  awayOk?: readonly (readonly [string, string])[];
  /** An approved interior the camera enters (Memorial's University Centre hall): see Interior. */
  interior?: Interior;
  /**
   * Clickable stations in the dwell (Memorial University's): each opens a card for one of the stop's experience entries
   * (StationCards.astro), labelled with one of its dates (lib/content.ts experienceMarks: start or end). Its moment
   * is scrubbed by scroll from the first cue to the second; phones may use their own cue pair.
   */
  stations?: readonly Station[];
}

/**
 * A custom interior inside a city building that the camera enters (Memorial's University Centre hall and its light
 * well, 2026-12-13: the city's building cut away there, the stop's own walls drawn): journey.traceShot()'s building
 * check leaves out the camera inside `building` (its OSM id) within any of the rings ([x, z], metres from the anchor).
 */
export interface Interior {
  building: number;
  rings: readonly (readonly (readonly [number, number])[])[];
}

export interface Station {
  id: string;
  /** The experience entry its card shows. */
  content: string;
  /** Which of its dates labels it. */
  which: 'start' | 'end';
  cues: { desktop: readonly [string, string]; phone: readonly [string, string] };
  /** A sequence the page shows one entry at a time: the entry's courses then its highlight in small boxes round the
   * station ('courses': StationCards.astro, stations.ts, journey.pops), or the terms from its start to its end on the
   * HUD's line ('terms': HudPlace.astro), or generic notifications ('toasts': CAIR's, MEM_TOASTS: on the laptop's
   * screen in the scene, and a couple popping beside the open card). */
  seq?: 'courses' | 'terms' | 'toasts';
  /** Ongoing (the entry has no end): its tag pulses. */
  ongoing?: boolean;
  /** No scene tag (its label is in the scene itself: the AWS banner). */
  untagged?: boolean;
}

/**
 * A passing moment (George Street, the night sky): no number and no dwell of its own, but it may open a project as a
 * stop does (teaser "·· <name>", OPEN, the chapter panel). `approach` is the travel to it (as a stop's), `pass` the
 * time spent there (its dwell: beats, the teaser, cues).
 */
export interface Moment extends EntryBase {
  kind: 'moment';
  approach?: Segment;
  pass?: Segment;
  /** An approved interior its approach passes through (the night sky's: rising up the University Centre's light well). */
  interior?: Interior;
  /** One line in its chapter panel about how the scene relates to the project (the night sky's globe vs the dashboard). */
  panelNote?: string;
}

/** The label a chapter carries before its name: a stop's number (04), or ·· for a passing moment. */
export function chapterNumber(e: Stop | Moment): string {
  return e.kind === 'stop' ? String(e.number).padStart(2, '0') : '··';
}

/**
 * Each city region's visibility window (city/shared.ts): shown from the start of the entry `from` (minus a vh) until
 * the end of `to` plus `after` vh (no `to`: to the end of the route). Downtown carries stops 2–4 and George Street, and
 * stays up into Memorial's approach while it is still under the climbing camera (behind it by then); the campus
 * (Memorial University) from its approach on.
 */
/** `again`: shown again from that entry's start to the route's end (downtown under the night sky's descent at dawn, END),
 * and the entry loads the region's landmarks (JourneyScene loadAround), so the layer's state is the same there. */
export const CITY_REGIONS: Record<string, { from: string; to?: string; after?: number; again?: string }> = {
  downtown: { from: 'harbour', to: 'george-street', after: 90, again: 'contact' },
  campus: { from: 'memorial-university' },
};

export type Entry = Stop | Moment;

/** Temporary end of the built route (J1 only; moves after each new stop until the route closes). */
export interface End {
  kind: 'end';
  id: 'end';
  name: string;
  place: Place;
  approach: Segment;
  hold: Segment;
  /** An approved interior the end move passes through (rising up the University Centre's light well). */
  interior?: Interior;
}

/** One key of the orbit camera (the night sky, above the cloud layer): where it is and where it looks, in the frame of the
 * ground point under it. */
export interface OrbitKey {
  /** vh from the night sky's start. */
  at: number;
  /** The point under the camera (deg) and the camera's height over the sea (m). */
  lat: number;
  lon: number;
  alt: number;
  /** Compass bearing of the view (deg, 0 = north) and its pitch (deg, −90 = straight down). */
  heading: number;
  pitch: number;
  /** Vertical lens (deg), before the portrait widening every shot gets (JourneyScene). */
  fov: number;
  /** A lens shift (NDC, + moves the picture right / up): the globe beside the teaser. */
  shift?: readonly [number, number];
  /** Phones (portrait): any of the above, instead. */
  phone?: Partial<Omit<OrbitKey, 'at' | 'phone'>>;
}

/**
 * The night sky (a passing moment, landmarks/night-sky.ts): Global Satellite Launch Visualizations. J4c v2, step 1: the
 * rise. From Memorial's light well (its approved first 40 vh) the camera rises over the campus and the city, into a
 * thin cloud layer (`cloud`), and inside it (`swap`, the cloud's veil at full) the world gives way to the orbit scene, in
 * Earth radii (orbit-pass.ts); above the cloud it climbs on to the curve of the Earth over Newfoundland and the Avalon
 * (`curve`), then pulls back to a three-quarter view of the globe, North America and the Atlantic towards it (`globe`).
 * The pass holds the globe (step 2 runs the years over it: scroll = the year; the range is the project's own, its
 * tagline's 1957–2025, lib/content.ts checks they agree); step 3 descends at dawn (END's approach).
 */
export const NIGHT_SKY = {
  years: [1957, 2025] as const,
  /** The rise (after the light well's 40 vh), the pass and the descent (END's approach), vh. */
  rise: 60,
  pass: 110,
  descent: 50,
  /**
   * Step 2, the years (vh from the night sky's start; the pass is 100–210 since round 3's pacing, 120–200 before): scroll is the date, one continuous axis from
   * `from` (a little before Sputnik) to the catalogue's last launch (public/journey/nightsky/sky.json `end`: FEB 2025),
   * linear between `run`'s two marks, held at either end. Scroll-driven only (no holds, no catch-up): everything drawn is
   * a function of the date. The finding line comes in once the date has reached the end.
   */
  dates: { run: [111, 204.5] as const, from: 1957.6 },
  /**
   * The globe's turn over the pass (landmarks/night-sky.ts): the view's longitude moves east, one whole turn, so the
   * globe turns under it. From the pass's start (the step 1 framing, North America) it turns to the first key by `lead`
   * (vh from the night sky's start, before the years run: the Soviet Union facing the camera for Sputnik), then follows
   * the date through `keys` (date, the view's longitude in deg, unwrapped: Asia through the 2000s and 2010s, the Pacific,
   * North America again) and ends a whole turn on, at the catalogue's end: the step 1 framing exactly, for step 3.
   */
  turn: {
    lead: 109.6,
    keys: [
      [1957.6, 72],
      [1975, 88],
      [1995, 104],
      [2008, 118],
      [2015, 140],
      [2019, 190],
    ] as const,
  },
  /**
   * The globe's framing while the years run and the teaser has gone (vh from the night sky's start: in from, full at, out
   * from, back at; back at the run's end, so FEB 2025 is the step 1 framing): desktop, a little larger (`grow`: the lens
   * scaled) and nearer the middle (`shift`, NDC); phones, up into the empty top half (`phone`, NDC) from the pass's
   * start to its end, clear of the panel under it, easing back to the step 1 framing over `phoneOut` (the descent's
   * first vh, step 3).
   */
  frame: {
    at: [124.75, 141.25, 185.25, 204.5] as const,
    grow: 0.86,
    shift: [-0.14, 0.05] as const,
    phone: [0, 0.44] as const,
    /** Phones: the lens over the pass (× fov, by the same weight as the lift): the globe ~15% larger, centred in the
     * space between the top bar and the panel (2026-12-14). Gone by phoneOut, so the descent starts from step 1's framing. */
    phoneGrow: 0.87,
    phoneAt: [105.5, 115.1] as const,
    phoneOut: [210, 224] as const,
  },
  /** The rise's cues (vh from the night sky's start): into the cloud's base, the swap, out of its top, the curve, the globe. */
  cues: { cloud: 58, swap: 64, clear: 70, curve: 83.5, globe: 100 },
  /** The cloud layer, metres over the sea (a thin deck of stratus over the Avalon). */
  cloud: { base: 760, top: 1380 },
  /**
   * The sun: its subsolar point (deg). The December solstice's declination, and the longitude that puts the sun 12°
   * under St. John's eastern horizon (nautical dawn; St. John's still in the night, the day beyond the Atlantic's
   * edge). Step 3 brings it up over the limb.
   */
  sun: { lat: -23.44, lon: 29.3 },
  /** Newfoundland and the Gulf (west, south, east, north, deg): the 10m coast and the finer lights (scripts/build-globe.mjs). */
  nlBox: [-62, 44, -50, 52] as const,
  /**
   * The orbit camera's keys after the swap (the first is the world's camera at `swap`, converted): above the cloud over
   * St. John's; the curve of the Earth from 480 km, the Avalon in the frame's lower half, the horizon in its upper third;
   * the globe from ~55,000 km, beside the teaser (desktop: right of it; phones: under it). Altitude only rises.
   */
  /**
   * Step 3, the descent at dawn (END's approach: vh 210–260 from the night sky's start; 200–250 before round 3's pacing). From `out` the panel, the count,
   * the finding, the credit and the year fade, and an open card closes. The orbit camera carries on through `keys`
   * (after NIGHT_SKY.keys, the same monotone path: height only falls, the distance to St. John's only falls): in low
   * over the night side west of the island (the sun under the eastern limb, out of frame while it is still up), east
   * along the limb at ~300–400 km, so the sun, fixed, comes up over the eastern limb (~234.5 desktop and phones: a
   * short flare through the bloom, amber to a white glint), and sets again as the camera drops (~239.5), down onto St.
   * John's into the cloud deck, its tops lit pink-gold from the side (`dawn`: the orbit's dawn weight, in and full). At
   * `land` (the veil whole) the world's camera takes over, the rise's cut in reverse: the orbit's last key is END's world
   * camera at `land`, converted. Under the deck (`clear`) the city at dawn (`world`: the world's dawn weight: the sky,
   * the fog and the light warm, the windows a little dimmer) and the harbour, down to the lab's opening view of Cabot
   * Tower (END's shots). The flare's peak is where the sun clears the limb (solved from the path, landmarks/night-sky.ts).
   * Reduced motion: still steps by scroll (`still`: the globe at dawn, the cloud), then the world's camera; no flare.
   */
  down: {
    out: 210,
    land: 246,
    clear: 250,
    dawn: [222, 236] as const,
    world: [246, 256] as const,
    /** Reduced motion: from these vh, the still of the limb at dawn (sun under it) and the still over the deck. */
    still: { limb: [222, 231] as const, cloud: [238, 243.6] as const },
    keys: [
      // (Phones: steeper while the sun is still up, so it stays above the frame until it is under the limb.)
      { at: 223, lat: 45, lon: -77, alt: 780e3, heading: 92, pitch: -58, fov: 42, phone: { pitch: -70 } },
      { at: 231, lat: 47, lon: -68.5, alt: 370e3, heading: 106, pitch: -17, fov: 50 },
      { at: 238, lat: 47.45, lon: -57.5, alt: 300e3, heading: 110, pitch: -15, fov: 50 },
    ] satisfies OrbitKey[] as OrbitKey[],
  },
  keys: [
    { at: 70, lat: 47.52, lon: -52.86, alt: 4200, heading: 68, pitch: -24, fov: 50 },
    // (The island in the clear half: right of the teaser on desktop, under it on phones.)
    { at: 83.5, lat: 45.3, lon: -58.5, alt: 480e3, heading: 50, pitch: -40, fov: 50, shift: [0.3, 0.14], phone: { heading: 58, pitch: -31, shift: [0, -0.24] } },
    { at: 100, lat: 31, lon: -47, alt: 54.6e6, heading: 6, pitch: -90, fov: 26, shift: [0.3, 0], phone: { alt: 44e6, shift: [0, -0.22] } },
    { at: 210, lat: 31, lon: -45, alt: 55.5e6, heading: 6, pitch: -90, fov: 26, shift: [0.3, 0], phone: { alt: 44.6e6, shift: [0, -0.22] } },
  ] satisfies OrbitKey[] as OrbitKey[],
};

/** The night sky's world keys: over the light well (MEM_CAIR_AT.lean), y metres over the sea. */
const nightUp = (y: number): Vec3 => {
  const [x, z] = MEM_CAIR_AT.lean;
  return memRel(x, y, z);
};

/** Cabot Tower's approach's vh from the night sky's (its approach, the descent at dawn, starts where the pass ends). */
const endAt = (nightVh: number) => nightVh - 40 - NIGHT_SKY.rise - NIGHT_SKY.pass;

/**
 * Cabot Tower (stop 6, contact; J4d step A): the morning, TRANSMITTING and the contact card (landmarks/transmit.ts,
 * ContactCard.astro). Its approach is the night sky's descent at dawn (NIGHT_SKY.down, unchanged: the temporary end's),
 * then `rise` vh up from the harbour over the Narrows, to the arrival from the harbour side: Signal Hill and the tower
 * on its crest (upper third), its cliffs dropping into the Narrows, the open sea and the horizon beyond, the sun
 * clearing it over the sea with its glitter path: the only daylight on the site, golden and low (sky-grade.ts: `day`
 * the morning's weight, `sun` the sun's elevation; the morning sun's bearing MORNING_BEARING). From `transmit` (the arrival) rings pulse out from the mast's top and over the sea towards Cornwall,
 * the opening's RECEIVING reversed, and the HUD reads TRANSMITTING; from `contact` the card holds to the page's end.
 * Every vh here is from the approach's start (the dwell's own from its start: `contact`).
 */
export const TRANSMIT = {
  /** (70 and 200 before round 3's pacing, 2026-12-14: the rise and the dwell's hold after the card are shorter.) */
  rise: 50,
  dwell: 120,
  /** The dwell's vh where the contact card comes in (fully in 6 vh later). */
  contact: 24,
  /** The morning's weight: 0 at the first vh, 1 at the second. */
  day: [NIGHT_SKY.descent + 1.4, NIGHT_SKY.descent + 44.3] as const,
  /** The sun's elevation (deg) by vh: under the sea's horizon at the harbour, clearing it over the Narrows' mouth as the
   * view comes round down the harbour, then held low (1–1.4° up, a low morning sun: just above the horizon in the arrival's frame, under the
   * top bar). The light's own elevation never drops under the dawn's 3° (sky-grade.ts). */
  sun: [
    [NIGHT_SKY.descent, -3],
    [NIGHT_SKY.descent + 35.7, -0.6],
    [NIGHT_SKY.descent + 44.3, 0.6],
    [NIGHT_SKY.descent + 50, 1.0],
    [NIGHT_SKY.descent + 98, 1.2],
    [NIGHT_SKY.descent + 170, 1.4],
  ] as const,
  /** The arcs' compass bearing (deg) and half-width: out through the Narrows' mouth (the wide shot) and over the open
   * sea behind the tower (the push-in). */
  out: 100,
  half: 40,
  /** The push in on the tower as TRANSMITTING begins (dwell vh): from the wide shot down the Narrows to the tower as the
   * frame's hero (the opening's scale), the sun and its path on the sea behind it. */
  push: [2, 26] as const,
};

/**
 * The loop (J4d step B): past the contact card, the day runs out and the journey closes on its own opening. Every vh here
 * is from the loop's start (the contact dwell's end); the loop is `length` vh, and its end is the opening frame (vh 0)
 * exactly, where the scroll wraps to the top (scroll.ts) with the velocity it has.
 *  - The card fades out over `card` (from the loop's first vh: never before, so nobody skips it by accident).
 *  - A time-lapse (landmarks/transmit.ts, sky-grade.ts): the sun swings from the morning's bearing round the south to the
 *    December sunset's (`sunset`, deg) and sets behind Signal Hill where the orbit's view meets it (transmit.ts solves the
 *    vh: `setAt`); the morning goes (`day`, vh from the set), the dawn's warm palette carries the dusk and goes in turn
 *    (`dusk`), the clouds clear (`clouds`), the stars come in (`stars`), the city's windows and the tower's lamp come back
 *    on with the night.
 *  - The camera (transmit.ts `loopCamera`): one orbit round the tower, anticlockwise (seen from above), the view always
 *    between the tower and the way it travels (so it only ever steps forward), spiralling out over the Narrows, the open
 *    sea and the north side, then in over the harbour onto the opening's pose, at the opening's own speed and heading.
 *  - TRANSMITTING goes (`tx`: the arcs fade, the HUD hands back), and in the last stretch the world un-builds to the
 *    opening's state (`unbuild`: the intro's reveal run backwards, stone → scan → wire, retreating to the tower; the city,
 *    the landmarks and the clouds go with the scan front; cabot-tower.ts), the terrain back on the lab's mesh, the fog to
 *    the opening's; the dots, the place and RECEIVING are the opening's from `open`.
 *  - `tail`: scroll room past the end (vh) so the wrap keeps the scroll's momentum. Reduced motion or a keyboard reader:
 *    no wrap; the page holds at the end and offers "Back to the start".
 */
export const LOOP = {
  /** (150 before round 3's pacing, 2026-12-14: every vh below ×0.8; the orbit's path is the same.) */
  length: 120,
  tail: 100,
  card: [0, 6] as const,
  /** The December sunset's compass bearing over St. John's (deg). */
  sunset: 236,
  /** vh from the sun's set (transmit.ts solves it): the morning's weight 1 → 0, the dusk (the dawn's palette) 1 → 0. */
  day: [-4, 13.6] as const,
  dusk: [7.2, 28] as const,
  clouds: [4.8, 25.6] as const,
  stars: [18.4, 36.8] as const,
  /** The sun's fall under the horizon after it sets (deg per vh). */
  sink: 0.65,
  /** The arcs fade and the HUD's TRANSMITTING hands back (loop vh). */
  tx: [84, 94.4] as const,
  /** The un-build (loop vh): stone → scan → wire, retreating to the tower; the lab's mesh from its start. */
  unbuild: [92, 115.2] as const,
  /** The dots and the HUD take the opening's state (loop vh). */
  open: 108.8,
  /**
   * The orbit's waypoints round the tower (transmit.ts loopCamera, loop-orbit.ts): [compass bearing from the tower (deg,
   * falling: anticlockwise seen from above), distance (m), height over the sea (m)]. From the contact view (WSW of the
   * tower, 257 m) south over the Narrows' cliff, out over the open sea east of the tower (the sunset behind Signal Hill),
   * north over Quidi Vidi's side, west over downtown's roofs (≥ 170 m), down the harbour and in along the opening's own
   * line (`approach` m of it, straight, at its speed and heading) onto its first frame. Heights clear the Southside Hills
   * (≤ 175 m) and the city's roofs.
   */
  orbit: [
    [181, 255, 196],
    [146, 720, 205],
    [100, 1260, 190],
    [50, 1500, 178],
    [0, 1580, 178],
    [-50, 1640, 178],
    [-92, 1720, 150],
    [-114, 1800, 85],
  ] as const,
  approach: 260,
  /** The view leans off the tower towards the way it travels by at least what keeps its step forward: the angle from
   * the travel never over this (deg). */
  lean: 80,
  /** The fog (loop vh, density): from the morning's clear air to the opening's. */
  fog: [
    [28, 0.00008],
    [78.4, 0.00035],
    [120, 0.001],
  ] as const,
};

// ── The route ────────────────────────────────────────────────────────────────

/**
 * Stop 0 is the lab's opening (/lab/signal/, commit 3a9dfb4): its fly-in to the name, key for key (q 0 → 0.2, vh 0 →
 * 70), then a short hold on the name and straight on into Queen's Battery's swing. (Round 3 pacing, 2026-12-14: the
 * lab's 1901 and Poldhu captions are gone, and with them their shots, the swing out to sea and the arcs over the water
 * at q 0.35–0.8; the intro is 90 vh, 200 before and 450 before that.) Lab progress q maps to intro vh through
 * INTRO_KNOTS, piecewise linear. The intro's reveal (landmarks/cabot-tower.ts) is measured in the same q (introQ): the
 * stone is done by the name (q 0.19), the city's build (q 0.2 → 0.52) runs through the name's hold, and the arcs
 * (q 0.72 →) start as the swing does, as they did. Past the intro q runs on at INTRO_TAIL per vh into Queen's
 * Battery's approach (the far build front and the arcs' fade, q 0.9 → 1).
 */
export const INTRO_KNOTS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.2, 70],
  [0.52, 84],
  [0.8, 89.5],
  [0.9, 90],
];
/** Lab progress per vh past the intro's end (the old 0.1 per 50 vh, at the battery's approach's new 0.75 pace). */
const INTRO_TAIL = 0.1 / 37.5;
const lab = (p: number) => {
  const K = INTRO_KNOTS;
  for (let i = 1; i < K.length; i++) if (p <= K[i]![0]) return K[i - 1]![1] + ((p - K[i - 1]![0]) / (K[i]![0] - K[i - 1]![0])) * (K[i]![1] - K[i - 1]![1]);
  return K.at(-1)![1] + (p - K.at(-1)![0]) / INTRO_TAIL;
};
/** The intro's lab progress at vh from its start (landmarks/cabot-tower.ts): lab()'s inverse, running on past its end. */
export function introQ(vh: number): number {
  const K = INTRO_KNOTS;
  if (vh <= 0) return 0;
  for (let i = 1; i < K.length; i++) if (vh <= K[i]![1]) return K[i - 1]![0] + ((vh - K[i - 1]![1]) / (K[i]![1] - K[i - 1]![1])) * (K[i]![0] - K[i - 1]![0]);
  return K.at(-1)![0] + (vh - K.at(-1)![1]) * INTRO_TAIL;
}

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
/**
 * Berth 5's frame (landmarks/port.ts): `a` metres along the berth south-west from the anchor, `n` metres in from its
 * edge onto the deck, `y` metres above the deck (about 2.7 m above the sea: port.ts raises it clear of the terrain).
 */
const B5 = { a: [-0.72539, 0.68834], n: [0.68834, 0.72539], deck: 2.7 } as const;
const onBerth = (a: number, n: number, y: number): Vec3 => [B5.a[0] * a + B5.n[0] * n, { sea: B5.deck + y }, B5.a[1] * a + B5.n[1] * n];
/**
 * The port's lane (landmarks/port.ts builds it): one line of stations along Berth 5, left to right in the pipeline's
 * order as seen from the slip; `a` metres along the berth, the lane `n` metres in from its edge.
 * gate: PRESIGNED PUT; s3: the sealed container (S3 · PRIVATE); drop: where the rail-mounted gantry sets it down
 * (OBJECTCREATED); arch: the scanning arch (REKOGNITION); ledger: the stacked rows (DYNAMODB); api: the outbound gate,
 * the lane running on to `out` (API).
 */
export const PORT_LANE = { n: 14, gate: -60, s3: -36, drop: -10, arch: 10, ledger: 30, api: 52, out: 72 } as const;
/**
 * The tracking keys: [vh into the dwell, a] where each fitted key centres the lane, at the middle of each beat, on where
 * its action is then (the card; the rows; the beam). Between keys port.ts's rig keeps the action itself there.
 */
export const PORT_TRACK: readonly (readonly [number, number])[] = [
  [0, PORT_LANE.gate + 2],
  [69, PORT_LANE.s3 - 2],
  [102, (PORT_LANE.s3 + PORT_LANE.drop) / 2 + 1.5],
  [140, PORT_LANE.arch],
  [179, 22],
  // The API beat: on the outbound gate (port.ts holds it there while the arm lifts, the beam passes and the arm settles).
  [213, PORT_LANE.api + 2],
];
/** The API close-up is held from the beat's middle through \`done\` to \`rise\` (a metre on, so the keys stay distinct). */
const PORT_HOLD = PORT_TRACK.at(-1)![1] + 1;
const trackAt = (vh: number) => PORT_TRACK.find(([at]) => at === vh)![1];
/** Square-on to the lane: Berth 5's normal (the lane runs left to right across the screen). */
const PORT_LOOK = [B5.n[0], B5.n[1]] as const;
/** The tracking keys look 15° down. */
const PORT_PITCH = -18;
/** The tracking keys' lens: long (vertical, at 16:10; phones widen it as every key does). */
export const PORT_FOV = 22;
/** From this far into the dwell the teaser has gone: the keys centre the action, and fitCheck() requires it there. */
export const PORT_CLEAR = 86;
/** A tracking key's subject: the lane `half` metres either side of `a`, from the deck to above the card and the arch. */
const laneAt = (a: number, half: number): Vec3[] =>
  [a - half, a + half].flatMap((x) => [PORT_LANE.n - 3, PORT_LANE.n + 3].flatMap((n) => [0, 10].map((y) => onBerth(x, n, y))));
/**
 * Where the station sits on screen: the middle third once the teaser has gone (its neighbours show at the sides);
 * while it is up, the middle of what the teaser leaves. Phones: the middle third of the height, most of the width.
 */
const PORT_AREA = { clear: [1 / 3, 0.3, 2 / 3, 0.7], right: [0, 0.3, 0.92, 0.7] } as const;
const PORT_AREA_PHONE = { clear: [0.05, 1 / 3, 0.95, 2 / 3], below: [0.05, 0, 0.95, 1] } as const;
const portTrack = (a: number, region: Fit['region'], back = 0): Fit => ({
  subject: laneAt(a, 7),
  look: PORT_LOOK,
  pitch: PORT_PITCH,
  region,
  area: region === 'right' ? PORT_AREA.right : PORT_AREA.clear,
  back,
});
// Phones look down more steeply: a portrait frame's long lens otherwise fills its upper half with the yard and the hull.
const PORT_PITCH_PHONE = -30;
const portTrackPhone = (a: number, region: Fit['region'], back = 0): Fit => ({
  subject: laneAt(a, 11),
  look: PORT_LOOK,
  pitch: PORT_PITCH_PHONE,
  region,
  area: region === 'below' ? PORT_AREA_PHONE.below : PORT_AREA_PHONE.clear,
  back,
});
/**
 * The end state: the whole lane, all six stations, from a crane rising off the lane's far end and turning a little back
 * along it (25° off the normal: nearly side-on, so the stations stay large), so the camera never runs back down the lane.
 */
const PORT_WHOLE: Vec3[] = [-68, PORT_LANE.out + 2].flatMap((a) => [0, PORT_LANE.n + 6].flatMap((n) => [0, 17].map((y) => onBerth(a, n, y))));
const riseLook = (deg: number) => {
  const t = (deg * Math.PI) / 180;
  return [B5.n[0] * Math.cos(t) - B5.a[0] * Math.sin(t), B5.n[1] * Math.cos(t) - B5.a[1] * Math.sin(t)] as const;
};
const PORT_RISE: Fit = { subject: PORT_WHOLE, look: riseLook(25), pitch: -19, region: 'clear', pad: [40, 24, 30, 24] };
/**
 * Phones: from above the lane's far end looking back down it, steeply, so the lane runs up the portrait frame and fills
 * it: the subject is the lane strip alone (the stations, their tops and the room their labels take beside them), not
 * the deck out to the yard.
 */
const PORT_STRIP: Vec3[] = [-64, PORT_LANE.api + 6].flatMap((a) => [PORT_LANE.n - 4, PORT_LANE.n + 7].flatMap((n) => [0, 12].map((y) => onBerth(a, n, y))));
const PORT_RISE_PHONE: Fit = { subject: PORT_STRIP, look: riseLook(74), pitch: -44, region: 'clear', pad: [48, 34, 40, 34] };
const PORT_RISE_PHONE_FOV = 28;
const PORT_PANEL = (phone: boolean): Fit => ({ subject: PORT_WHOLE, look: PORT_LOOK, pitch: phone ? -26 : -20, region: 'panel', pad: [30, 24, 24, 24] });

/**
 * The harbour's hero (J3d): the eligible supply vessel at anchor nearest the splash (harbour.ts SHIPS reads it from
 * here), in local metres; `yaw` as ship.ts (radians from +x towards −z). The ring reaches it first.
 */
export const HARBOUR_HERO = { x: -1060, z: 330, yaw: 1.25 } as const;
/** The splash (shot.ts SPLASH), local metres. */
const SPLASH_AT = { x: -1040, z: 560 } as const;

/**
 * The harbour's telephoto (J3d): a 25° lens (22° on phones), looking a little south of west from east of the splash,
 * over open water north of the Southside spit. The hero goes in the lower-right third on desktops (low and right of
 * centre on phones); the camera keeps at least `reach` metres from the splash. The impact (shot.ts) sits on the
 * arrival's line of sight just behind it, so the glide from the splash is forward.
 */
const HARBOUR_LENS = { fov: 25, phoneFov: 22, reach: 520, look: [-1, 0.09] as const };
const HARBOUR_AREA = [0.6, 0.6, 0.84, 0.82] as const;
const HARBOUR_AREA_PHONE = [0.32, 0.62, 0.85, 0.8] as const;

/**
 * The harbour's arrival subject (metres from its anchor): the hero's hull and superstructure (ship.ts supply vessel:
 * 72 m long, 16 m beam, the house top about 15 m above the waterline; not its mast).
 */
const HARBOUR_SUBJECT: Vec3[] = (() => {
  const a = toLocal(47.56406, -52.69901);
  const c = Math.cos(HARBOUR_HERO.yaw);
  const s = Math.sin(HARBOUR_HERO.yaw);
  const pts: Vec3[] = [];
  for (const lx of [-36, 36])
    for (const lz of [-8, 8])
      for (const y of [0, 15]) {
        // Ship frame x towards the bow; Builder yaw turns +x towards −z.
        const x = HARBOUR_HERO.x + lx * c + lz * s;
        const z = HARBOUR_HERO.z - lx * s + lz * c;
        pts.push([x - a.x, { sea: y }, z - a.z]);
      }
  return pts;
})();
/** Degrees of pitch that put the horizon `above` (NDC, 0.1 = 45% from the top) above the centre at a vertical fov. */
const horizonPitch = (fov: number, above = 0.1) => (-Math.atan(above * Math.tan((fov * Math.PI) / 360)) * 180) / Math.PI;
/** The splash, metres from the harbour's anchor. */
const SPLASH_REL: Vec3 = (() => {
  const a = toLocal(47.56406, -52.69901);
  return [SPLASH_AT.x - a.x, { sea: 0 }, SPLASH_AT.z - a.z];
})();
/** Portrait screens widen the key's fov (shot.ts effectiveFov) by up to 1.6 / 0.78: the horizon pitch uses the widened one. */
const PHONE_WIDEN = 1.6 / 0.78;
const phoneEff = (fov: number) => (2 * Math.atan(PHONE_WIDEN * Math.tan((fov * Math.PI) / 360)) * 180) / Math.PI;
/**
 * The arrival: a telephoto shot west across the radar from east of the splash, the hero in the lower-right third and
 * downtown's hillside looming behind it, the horizon at 45%, the teaser over the sky band. The camera keeps at least
 * `reach` metres from the splash (backing off along the safe area's centre ray if the hero alone would bring it nearer).
 */
const HARBOUR_FIT: Fit = {
  subject: HARBOUR_SUBJECT,
  look: HARBOUR_LENS.look,
  pitch: horizonPitch(HARBOUR_LENS.fov),
  region: 'right',
  area: HARBOUR_AREA,
  reach: { from: SPLASH_REL, min: HARBOUR_LENS.reach, max: HARBOUR_LENS.reach + 400 },
};
const HARBOUR_FIT_PHONE: Fit = {
  ...HARBOUR_FIT,
  pitch: horizonPitch(phoneEff(HARBOUR_LENS.phoneFov)),
  region: 'below',
  area: HARBOUR_AREA_PHONE,
};

const JELLYBEAN_ROW: Place = { lat: 47.56739, lon: -52.70448, source: 'OSM node 11118258222 (Jelly Bean Row)' };
const GEORGE_STREET: Place = { lat: 47.561369, lon: -52.711050, source: 'OSM way 154420813 (George Street): the crossing, on its straight stretch' };
/** Memorial University (OSM way 843545518): the walk starts on the service road by its turning circle (OSM way 651855426), 90.5 m east and 50.5 m south of Memorial Tower (OSM node 2048250898). */
const MEMORIAL_PLACE: Place = { lat: 47.5719388, lon: -52.7335559, source: 'OSM way 651855426 (a service road on Memorial University’s St. John’s campus, OSM way 843545518), by Memorial Tower (OSM node 2048250898)' };

/**
 * Jellybean Row (stop 4, landmarks/jellybean-row.ts). The houses restyled as row houses: OSM buildings within 90 m of
 * the Jelly Bean Row node (11118258222, at the foot of Holloway Street), building=house or yes, unnamed, at most 11 m
 * tall and under 300 m² (named and larger buildings keep their city boxes: King George V Institute 118772687, Javelin
 * House 118772690, the retail block 1112309095, the large footprints 1198547289, 1198570469, 1198570470, and 1066830684
 * at 13.8 m). Flat roofs with cornices (OSM has no roof:shape here). `row`: the stepped terrace of nine (ways
 * 1112309129–1112309137) climbing north-east from the node, the stop's subject.
 */
export const JELLYBEAN = {
  row: [1112309129, 1112309130, 1112309131, 1112309132, 1112309133, 1112309134, 1112309135, 1112309136, 1112309137],
  others: [
    1066830689, 1066830683, 1056539537, 1056538212, 1056538210, 1056538209, 1198547290, 1198547291, 1198547292, 1198547293, 1198547294, 1112309096,
    1112309097, 1112309098, 1112309104, 1112309105, 1112309106,
  ],
  /** JOB POSTED: the house the job is posted from (the row's middle). */
  posted: 1112309133,
  /** OFFER: the houses whose offers arc to it, in launch order (the first `phone` on phones). The first is ACCEPTED. */
  offers: [1066830689, 1056539537, 1056538212, 1198547290, 1112309137, 1056538210, 1198547291, 1112309129],
  phone: 5,
  /**
   * City buildings hidden while the stop is on screen: they stand between the camera and the houses (the dark block
   * at the foot of the row, south of the accepted house, and its neighbours down the slope).
   */
  clear: [1066830684, 118772687, 118772690],
} as const;
/** Centroids (metres from the node) and heights above the sea (ground, roof) of the houses the framings use. */
const JB_AT = {
  posted: [20.5, -33.9, 14.8, 23.8],
  first: [0.5, -12.8, 14.2, 23.2],
  last: [46.5, -62.1, 16.5, 25.5],
  accepted: [-0.5, 32.8, 10.9, 21.5],
  south: [36.3, 25.0, 7.5, 16.5],
  west: [-33.1, -8.0, 18.7, 25.7],
  northWest: [-41.6, -46.1, 26, 35],
} as const;
type JbKey = keyof typeof JB_AT;
/** A house's box as subject points (half-size `r` metres), from its ground to `above` metres over its roof. */
const jbHouse = (k: JbKey, r = 6, above = 0): Vec3[] => {
  const [x, z, g, t] = JB_AT[k];
  return [-r, r].flatMap((dx) => [-r, r].flatMap((dz) => [g, t + above].map((y): Vec3 => [x + dx, { sea: y }, z + dz])));
};
/** Every beat's subject: the row with its pin, and the offering houses round it. */
const JB_ALL: Vec3[] = [...jbHouse('first'), ...jbHouse('last'), ...jbHouse('posted', 6, 8), ...jbHouse('accepted'), ...jbHouse('south'), ...jbHouse('west'), ...jbHouse('northWest')];
/** The end: the whole row in colour and the houses round it. */
const JB_END: Vec3[] = [...jbHouse('first', 8), ...jbHouse('last', 8), ...jbHouse('accepted', 6), ...jbHouse('west', 6)];
/** Looking north-north-west, up Holloway Street's slope, at the row's long side from the south. */
const JB_LOOK = [-0.3, -1] as const;
const jbFit = (subject: Vec3[], region: Fit['region'], pitch = -26, pad?: Fit['pad']): Fit => ({ subject, look: JB_LOOK, pitch, region, ...(pad ? { pad } : {}) });
/**
 * Where each beat's action is (metres from the node; jellybean-row.ts computes the same from the OSM footprints):
 * the pin over the posted house (JOB POSTED, OFFER: the offers land on it), and the accepted arc's middle (ACCEPTED,
 * CHAT). A box centred on it, `r` metres round (`h` up and down), wide enough for every house in the beat, so a
 * centred fit centres the action.
 */
export const JB_ACTION = { pin: [20.5, { sea: 28 }, -33.9], deal: [11.7, { sea: 34 }, -6] } as const satisfies Record<string, Vec3>;
// (Looking down, a box's near half fills more of the screen than its far half: `ahead` moves the box away along the
// view by that many metres, so its middle on screen, which the fit centres, falls on the action.)
const jbAround = (c: Vec3, r: number, h: number, ahead: number, right = 8, rz = r): Vec3[] => {
  const y = (c[1] as { sea: number }).sea;
  const L = Math.hypot(JB_LOOK[0], JB_LOOK[1]);
  const x0 = c[0] + (JB_LOOK[0] * ahead - JB_LOOK[1] * right) / L;
  const z0 = c[2] + (JB_LOOK[1] * ahead + JB_LOOK[0] * right) / L;
  return [-r, r].flatMap((dx) => [-rz, rz].flatMap((dz) => [y - h, y + h].map((yy): Vec3 => [x0 + dx, { sea: yy }, z0 + dz])));
};
/** OFFER: centred on the pin, every offering house in frame. */
const JB_OFFERS = jbAround(JB_ACTION.pin, 72, 14, 12);
/** Phones: their five offers fit a narrower box across the view (the screen's width is what runs out). */
const JB_OFFERS_PHONE = jbAround(JB_ACTION.pin, 46, 12, 4, 6, 66);
const JB_TALK_PHONE = jbAround(JB_ACTION.deal, 34, 16, 4, 4, 44);
/** Phones' arrival: the pinned house and the row (the neighbourhood comes in as the lens widens for the beats). */
const JB_ROW: Vec3[] = [...jbHouse('first', 5), ...jbHouse('last', 5), ...jbHouse('posted', 5, 10)];
/** ACCEPTED and CHAT: centred on the arc, both houses in frame. */
const JB_TALK = jbAround(JB_ACTION.deal, 48, 18, 12);
/** From this far into the dwell the teaser has gone (the beats' keys centre the action from here). */
export const JB_CLEAR = 70;

/**
 * George Street (a passing moment, landmarks/george-street.ts): Playlist Migrator. The street is OSM way 154420813
 * (one-way, lit), running south-west from the bend by Adelaide Street down towards Water Street; the anchor is on it.
 * The buildings fronting it are OSM ways 699267070–109 and a few neighbours (12 m: estimated, OSM has no height here).
 *
 * The stream's two buildings are illustrative picks (two that face each other across the street, framed well from
 * the street's north-east end): no claim about any real venue on George Street.
 */
export const GEORGE = {
  /** The street (metres from the anchor), from its south-west end (OSM way 154420813's nodes, to the bend). */
  street: [
    [-66.2, 135.9],
    [-62.7, 128.6],
    [-40.3, 82.4],
    [-10.8, 21.2],
    [18.7, -41.1],
    [22, -46.3],
    [42.7, -65.4],
    [55.8, -77],
    [59.6, -80.3],
    [91.8, -107.7],
  ],
  /** The songs leave this one (the east side)… */
  sender: 699267097,
  /** …and light this one's windows, across the street (the west side: a 22.5 m wall on the street, 6 bays, 3 floors). */
  receiver: 353442015,
  /** Every other building with a corner within this many metres of the street: no lit windows while the moment is on screen. */
  fronting: 16,
  /**
   * City buildings hidden while the moment is on screen: they stand between the camera and the stream (699267090 juts
   * out past the receiver's front on the west side; 699267098 clips the sender's front from the centred key; 699267099,
   * 699267081 and 699267087 stand at the bend the camera comes down round, 9–18 m from it, and would fill the frame).
   */
  clear: [699267090, 699267098, 699267099, 699267081, 699267087],
};
/**
 * The straight stretch the pair stands on (OSM nodes 1672875596 → 9325913741), looked down from the bend at its
 * north-east end: south-south-west. Both facing walls run along it, so both read from there.
 */
const GS_AXIS = [-0.431, 0.902] as const;
/** The axis turned `deg` degrees towards the east (the camera's left): the pair moves right on screen, beside the teaser. */
const gsLook = (deg: number) => {
  const t = (deg * Math.PI) / 180;
  const [x, z] = GS_AXIS;
  // (Facing [x, z], the left hand is [-z, x] turned: east of a south-south-west view.)
  return [x * Math.cos(t) + z * Math.sin(t), z * Math.cos(t) - x * Math.sin(t)] as const;
};
/**
 * The subject is the stream itself: the pair's facing walls on the street (metres from the anchor, from the OSM
 * footprints: the sender's west face, the receiver's east face), from the ground to their roofs, and the arcs' top.
 */
const GS_SENDER_WALL = [
  [5.7, 3.9],
  [9.2, -2.7],
] as const;
const GS_RECEIVER_WALL = [
  [-13.2, 9.8],
  [-3.5, -10.5],
] as const;
const GS_MID: Vec3 = [0, 0, 0];
/** The sender's wall facing up the street, toward the camera: its windows go dark one by one as the songs leave. */
const GS_SENDER_FRONT = [
  [9.2, -2.7],
  [21.8, 3.3],
] as const;
// The crossing: the two facing walls from the street to the receiver's top lit floor (10 m), and the label over it.
const GS_PAIR: Vec3[] = [
  ...[...GS_SENDER_WALL, ...GS_RECEIVER_WALL].flatMap(([x, z]) => [0, 10].map((y): Vec3 => [x, y, z])),
  [GS_MID[0], 11, GS_MID[2]],
];
/**
 * Where the camera stands: in the street, at eye level (3 m, just over the crowd's heads), on its centre line ~30 m up
 * the street from the crossing, looking slightly up along it.
 */
const GS_PREFER: Vec3 = [12.7, 3, -28.5];
/**
 * Within `min`..`max` metres of the crossing (the anchor: traceShot measures to it, so coming closer only lowers the
 * distance), and never back round the bend; a narrower safe area widens the lens instead.
 */
const GS_REACH = { from: GS_MID, min: 29, max: 36 };
/** The arrival keeps a little further out (the glide on to the centred key only closes in). */
const GS_ARRIVE = 31;
/**
 * Phones: the walk itself fills the frame under its label: the two doorways (as george-street.ts places them, on bay
 * boundaries of the facing walls) from the street to over the walkers' lights, and the label's height over the middle.
 */
const GS_WALK: Vec3[] = [
  [7.3, 0, 0.9],
  [7.3, 2.8, 0.9],
  [-5.9, 0, -5.5],
  [-5.9, 2.8, -5.5],
  [0.7, 6.6, -2.3],
];
/** Centred (desktop): the walk and the receiving wall up to its third lit floor, so the walkers sit near the middle. */
const GS_CROSSING: Vec3[] = [...GS_WALK, ...GS_RECEIVER_WALL.map(([x, z]): Vec3 => [x, 8, z])];
const gsFit = (region: Fit['region'], pitch: number, yaw = 0, pad?: Fit['pad'], min = GS_REACH.min, subject = GS_PAIR, max = GS_REACH.max): Fit => ({
  subject,
  look: gsLook(yaw),
  pitch,
  region,
  prefer: GS_PREFER,
  reach: { from: GS_REACH.from, min, max },
  ...(pad ? { pad } : {}),
});
/** Phones come closer to the walk (the anchor is the crossing: the distance only falls). */
const GS_WALK_REACH = { arrive: 17, min: 14 } as const;
/**
 * Phones frame the walk itself, between the doorways: where the walkers turn across (1.6 m out of each door, as
 * george-street.ts OUT) from the street to over their lights, and the label over the middle. The doorways sit just
 * outside the frame's edges; on a portrait screen the whole door-to-door span would leave the people tiny.
 */
const GS_WALK_PHONE: Vec3[] = [
  [5.9, 0, 0.2],
  [5.9, 2.8, 0.2],
  [-4.5, 0, -4.8],
  [-4.5, 2.8, -4.8],
  [0.7, 6.6, -2.3],
];
const gsWalk = (region: Fit['region'], pitch: number, min: number = GS_WALK_REACH.min, pad?: Fit['pad']) => gsFit(region, pitch, 0, pad, min, GS_WALK_PHONE);
/**
 * The desktop arrival: the pair and the sender's emptying front, all right of the teaser. Wider than the dwell's
 * subject, so it stands further back (within `GS_ARRIVE_MAX`, nearer than the bend key before it: the approach only
 * closes in).
 */
const GS_ARRIVE_MAX = 46;
const GS_ARRIVAL: Vec3[] = [...GS_PAIR, ...GS_SENDER_FRONT.flatMap(([x, z]) => [0, 10].map((y): Vec3 => [x, y, z]))];
/** From this far into the pass the teaser has gone: the keys centre the stream, and fitCheck() requires it there. */
export const GS_CLEAR = 40;
/** Degrees the desktop arrival turns east of the axis: the pair right of the teaser, the camera still over the street. */
const GS_YAW = 14;

/**
 * Memorial University (stop 5, landmarks/memorial.ts): a first-person walk through the St. John's campus at night,
 * from the road by the entrance sign, along the Queen Elizabeth II Library's stepped side, up the steps onto the tower
 * plaza, through the arch at Memorial Tower's base, to the University Centre's lit entrance.
 *
 * The places, from OpenStreetMap and the reference photographs (screenshots/references/memorial/, not in the repo):
 *  - the Queen Elizabeth II Library, OSM relation 9072451: a near-square footprint about 70 m a side, its corners
 *    pointing north, east, south and west. Its north-west and north-east sides are the stepped terraces; the
 *    south-east (the main entrance, OSM entrance node 2179708631) and south-west sides are brick over a concrete base;
 *  - Memorial Tower, OSM node 2048250898 (tagged "Veteran's Memorial Tower"): the slab on the plaza;
 *  - the tower plaza, OSM way 1158839929 (Veteran's Memorial Court), raised over the parking lots round it;
 *  - the University Centre, OSM way 649770927, its plaza entrance OSM node 6097155588.
 * The walk follows real footways where OSM has them (ways 242268132, 211253735, 209828198, 209828192, the steps
 * 1158839932) and the line through the arch to the University Centre's door. The entrance sign is illustrative: the
 * real signs stand at the campus's road entrances, not at this turning circle; it greets the walk where it starts.
 *
 * Frame: "tower" metres, x east and z south of the tower node (the route's own frame, shifted), heights in metres
 * above the sea. memRel() turns them into metres from the anchor (the walk's start).
 */
/** The walk's start (the anchor), tower metres: on the service road at its turning circle (OSM way 651855426). */
const MEM_START = [90.5, 50.5] as const;
/** A tower-frame point as a shot coordinate: metres from the anchor, the height above the sea. */
const memRel = (x: number, sea: number, z: number): Vec3 => [x - MEM_START[0], { sea }, z - MEM_START[1]];
export const MEMORIAL = {
  osm: { library: 9072451, tower: 2048250898, universityCentre: 649770927, plaza: 1158839929, ucEntrance: 6097155588 },
  /** The tower node, metres from the anchor (x, z). */
  tower: [-MEM_START[0], -MEM_START[1]] as const,
  /** The library in the campus city data (relations are stored with their id negated): hidden, the stop draws it. */
  libraryCity: -9072451,
  /** The library's footprint corners (OSM relation 9072451's outer ring), tower metres. */
  library: { n: [23.2, 25.3], e: [67.9, 78.4], s: [14.1, 124.0], w: [-30.8, 71.3] },
  /** The plaza (OSM way 1158839929's outline), tower metres, and its deck's height (m above the sea). */
  plaza: [
    [26.4, -51.6], [28.5, -53.4], [31.6, -55.0], [33.9, -55.8], [36.4, -55.6], [39.6, -54.2], [42.6, -51.5], [44.4, -48.8], [44.9, -46.8],
    [45.4, -42.4], [45.7, -38.3], [45.8, -32.6], [44.6, -28.7], [44.7, -22.6], [40.5, -19.0], [41.6, -18.1], [37.4, -13.9], [35.7, -15.1],
    [29.0, -9.7], [31.1, -7.6], [32.0, -6.1], [33.5, -3.6], [34.2, 0.1], [35.6, 3.1], [37.9, 5.8], [36.8, 6.9], [35.4, 8.3], [34.7, 7.4],
    [26.3, -2.4], [24.7, -2.7], [23.2, -3.7], [20.3, -6.2], [9.1, 3.3], [8.1, 4.1], [7.1, 3.2], [4.8, 5.1], [2.1, 7.3], [-0.2, 8.1],
    [-3.0, 7.9], [-5.5, 7.1], [-7.1, 5.5], [-8.3, 4.0], [-9.3, 1.9], [-9.3, -0.8], [-8.7, -3.6], [-6.8, -6.2], [-2.9, -9.6], [-8.9, -17.5],
    [2.5, -27.8], [4.1, -29.3], [7.9, -25.2], [9.3, -26.4], [10.0, -25.9], [11.3, -25.1], [12.7, -24.7], [14.8, -24.9], [15.7, -25.3],
    [16.3, -24.7], [17.0, -23.9], [18.5, -23.5], [20.0, -23.3], [21.6, -23.5], [22.8, -24.1], [26.8, -27.9], [31.2, -32.0], [32.9, -33.8],
    [33.2, -35.3], [32.6, -37.6], [31.3, -39.3], [32.0, -40.3], [32.7, -41.6], [32.7, -42.9], [32.3, -44.4], [31.2, -46.3], [29.7, -47.9],
    [27.1, -50.8],
  ] as readonly (readonly [number, number])[],
  plazaY: 63.2,
  /** The tower: its slab (m across the arch's axis, along it), its height over the plaza, the arch (width, height). */
  slab: { w: 7.2, d: 4.2, h: 30, archW: 3.4, archH: 5.6 },
  /** The arch's axis (unit, tower frame): walked from the south-west to the north-east, the University Centre's door ahead. */
  arch: [0.644, -0.765] as const,
  /** The University Centre's plaza entrance (OSM node 6097155588) and the stretch of facade it is on, tower metres. */
  ucDoor: [23.9, -30.9] as const,
  ucFacade: [
    [18.9, -26.2],
    [28.7, -35.4],
  ] as const,
  /** The entrance sign (illustrative), tower metres, and the way its face looks (towards the walk's start). */
  sign: { at: [82.6, 42.0], face: [0.68, 0.73] } as const,
  /** Lamp posts, tower metres: OSM street_lamp 8439120711 on the plaza, the rest placed along the walk (as photographed). */
  lamps: [
    [8.8, -8.1], [-3.5, -13], [16, -30], [28, -12], [-11.5, 10.5], [-3, 11],
    [30, 33], [48, 50], [62, 62.5], [76, 70], [88, 59], [96.5, 41], [100, 30],
    [12, 24.5], [-9, 23],
  ] as readonly (readonly [number, number])[],
  /** Picnic tables and benches on the plaza (OSM bench nodes 2199963071, 2199963079, 2481589810, 2481589820, 2481589830,
   * 2481589835, 2481589824, 2481589839, 2199963094), tower metres. */
  benches: [[10.4, -3.2], [14.7, -6.7], [16.3, 3.5], [20.6, -0.3], [-3.1, -15.8], [1.0, -19.7], [37.6, -15.8], [40.0, -17.3], [43.5, -24.9]] as readonly (readonly [number, number])[],
  /** Bicycle stands (OSM nodes 2481589846, 2481589828), tower metres. */
  bikes: [[22.3, -20.3], [42.7, -22.7]] as readonly (readonly [number, number])[],
  /**
   * The walk, tower metres [x, z, the ground's height above the sea (NRCan HRDEM, sampled when it was chosen; the
   * steps and the plaza are the stop's own)]: the road by the sign; footway 242268132 to the library's east corner;
   * footway 211253735 along its north-east side (the terraces on the left); round its north corner and west on
   * footway 209828198; north up the steps (OSM 1158839932, a straight flight here) onto the plaza; north-east through
   * the arch; across the plaza to the University Centre's door.
   */
  walk: [
    [90.5, 50.5, 63.4], [86.5, 53.6, 63.3], [80.5, 59.2, 63.3], [74.5, 65.2, 63.3], [70.6, 67.6, 63.3], [66, 64.5, 63.1],
    [57.3, 56.2, 62.8], [46.2, 42.7, 61.4], [34, 30.5, 61.5], [24.5, 20.6, 61.9], [18.5, 18.6, 61.5], [11, 20.3, 60.6],
    [4, 21.2, 59.7], [-2.5, 20.6, 59.7], [-6.6, 18.8, 59.7], [-7.3, 16.3, 59.8], [-7.0, 12.3, 61.4], [-6.7, 8.2, 63.2],
    [-5.2, 5.9, 63.2], [-3.2, 3.8, 63.2], [0, 0, 63.2], [3.2, -3.8, 63.2], [7.5, -8.5, 63.2], [12.5, -12, 63.2], [16, -13.4, 63.2],
    [19, -14, 63.2],
  ] as readonly (readonly [number, number, number])[],
  /** Walk vertices: the library's north corner, the foot and top of the steps, the arch, the end. */
  at: { corner: 9, foot: 15, top: 17, arch: 20, end: 25 },
  /** Eye level over the ground (m). */
  eye: 1.7,
} as const;
/** The walk's arc length (m, horizontal) at each vertex. */
const MEM_CUM = MEMORIAL.walk.reduce<number[]>((c, p, i, w) => (c.push(i ? c[i - 1]! + Math.hypot(p[0] - w[i - 1]![0], p[1] - w[i - 1]![1]) : 0), c), []);
export const MEM_WALK_LENGTH = MEM_CUM.at(-1)!;
const memS = (k: keyof typeof MEMORIAL.at) => MEM_CUM[MEMORIAL.at[k]]!;
/** The walk at arc length s (m): tower metres [x, z, ground height above the sea]. */
export function memWalkAt(s: number): [number, number, number] {
  const d = Math.min(MEM_WALK_LENGTH, Math.max(0, s));
  let k = 1;
  while (k < MEM_CUM.length - 1 && MEM_CUM[k]! < d) k++;
  const a = MEMORIAL.walk[k - 1]!;
  const b = MEMORIAL.walk[k]!;
  const t = (d - MEM_CUM[k - 1]!) / Math.max(1e-6, MEM_CUM[k]! - MEM_CUM[k - 1]!);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
/** From this far into the dwell the teaser has gone (the walk begins). (40 before round 3's pacing, 2026-12-14.) */
export const MEM_CLEAR = 30;
/** Where the walk is (m along it) at each vh of the walk as it was (235074a; before the detour it is the dwell's vh only
 * through MEM_EARLY): a slow start under the teaser, a pause at the foot of the steps, slow up them. The detour's points
 * and memBaseVh are written in this timeline, so it is kept as it was. */
export const MEM_PACE: readonly (readonly [number, number])[] = [
  [0, 0],
  [40, 1.2],
  [128, memS('corner')],
  [168, memS('foot') - 1],
  [180, memS('foot') + 0.3],
  [206, memS('top') + 0.4],
  [230, memS('arch')],
  [262, memS('end') - 0.2],
  [270, memS('end')],
];
/** The walk's arc length at a dwell vh: a monotone cubic through MEM_PACE (never back, no stop between keys). */
export function memWalkS(vh: number): number {
  const P = MEM_PACE;
  if (vh <= P[0]![0]) return P[0]![1];
  if (vh >= P.at(-1)![0]) return P.at(-1)![1];
  const n = P.length;
  const d = P.slice(1).map((p, i) => (p[1] - P[i]![1]) / (p[0] - P[i]![0]));
  const m = P.map((_, i) => (i === 0 ? d[0]! : i === n - 1 ? d[n - 2]! : d[i - 1]! * d[i]! <= 0 ? 0 : (2 * d[i - 1]! * d[i]!) / (d[i - 1]! + d[i]!)));
  let i = 0;
  while (P[i + 1]![0] < vh) i++;
  const [x0, y0] = P[i]!;
  const [x1, y1] = P[i + 1]!;
  const h = x1 - x0;
  const t = (vh - x0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i]! + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i + 1]!;
}
/**
 * The library station's detour (stations 'study'; an approved exception to the walk as it stood at 235074a). The eye
 * leaves the walkway where it heads straight at the library (vh MEM_DETOUR.vhA, on the straight run past the sign, so
 * the walk's corner rounding does not reach it), carries on towards the study's window and slows to a stop 3.1 m from
 * the glass in front of it (MEM_DETOUR.hold, the library's frame: u along its north-east side from the north corner, v
 * inward from the colonnade's face). It stands still there for the moment (study → studyDone: the lamp, the courses
 * popping up one by one), then pulls back out: backing away from the glass, still facing it (`pull`, the way it moves
 * off), and curving left onto the walkway, which it joins on its run along the library (its walk position at vh vhB
 * of the walk as it was: before the lamp at u 53, which it then passes as the walk always has), at the walk's speed. Two Hermite pieces walked by arc length, the
 * speed zero where they meet (so the turn from arriving to backing off is never a jump); the stretch takes MEM_SHIFT vh
 * more than the walk it replaces, and everything after it is the walk as it was, MEM_SHIFT vh later. The pull-back
 * (studyDone → spin) is the stop's `walkBack`: traceShot's walk checks leave it out. The walkers, the paving and the
 * snowbanks stay on the walkway (memorial.ts paves the detour as one surface and opens the banks where it crosses them).
 */
export const MEM_DETOUR = {
  /** Where it leaves and rejoins the walk: vh of the walk as it was (MEM_PACE). */
  vhA: 68,
  vhB: 82,
  /** The dwell vh where the eye reaches vhA's point and leaves the walk (round 3's pacing: the walk as it was, sped up
   * by MEM_EARLY; 68 before). */
  leave: 47.5,
  /** The hold (library frame u, v; the glass is at v 1.3, the columns' face at v 0.05) and the way it is moving there. */
  hold: [61.2, -1.8],
  holdDir: [-1, 0],
  /** The way the pull-back leaves the hold (library frame): back out from the glass, a little along towards the corner. */
  pull: [-0.3, -1],
  /** The study's moment (dwell vh): it arrives at `study`, stands still, and pulls back from `studyDone` (the courses'
   * end: `courses` + MEM_COURSES.n × MEM_COURSES.share). */
  study: 60,
  studyDone: 66 + 6 * 10.5,
  /** The lamp is on by this (dwell vh). */
  lamp: 64,
  /** The courses' box (bsc-memorial.yaml `courses`, then its highlight) from here: MEM_COURSES. The last entry goes over
   * the pull-back's first `popOut` vh. */
  courses: 66,
  popOut: 5,
  /** The pull-back's mean speed, as a share of the walk's where it rejoins (eased in from standing still). */
  pullPace: 0.5,
} as const;
/**
 * The walk to the detour on the dwell's scroll (round 3's pacing, 2026-12-14): [dwell vh, vh of the walk as it was],
 * piecewise linear: the hold under the teaser (MEM_CLEAR), then the walk on to the detour's departure 1.6× as fast as
 * it was. The path is the walk's own (memWalkS).
 */
const MEM_EARLY: readonly (readonly [number, number])[] = [
  [0, 0],
  [MEM_CLEAR, 40],
  [MEM_DETOUR.leave, MEM_DETOUR.vhA],
];
/** The vh of the walk as it was at a dwell vh up to the detour's departure (MEM_EARLY). */
export function memEarly(vh: number): number {
  const K = MEM_EARLY;
  if (vh <= 0) return 0;
  for (let i = 1; i < K.length; i++) if (vh <= K[i]![0]) return K[i - 1]![1] + ((vh - K[i - 1]![0]) / (K[i]![0] - K[i - 1]![0])) * (K[i]![1] - K[i - 1]![1]);
  return K.at(-1)![1] + vh - K.at(-1)![0];
}
/** MEM_EARLY's rate where the eye leaves the walk (walk vh per dwell vh). */
const MEM_EARLY_RATE = (MEM_EARLY[2]![1] - MEM_EARLY[1]![1]) / (MEM_EARLY[2]![0] - MEM_EARLY[1]![0]);
/**
 * The study's course boxes (one entry at a time, each at its own spot round you: memorial.ts study.spots; each course,
 * then the term GPA): how many entries (the yaml's courses and its highlight; StationCards.astro checks), each one's
 * equal share of the hold (vh), its fade in and out (vh), and how far its fades reach past its share into the
 * neighbours' (vh: one fades out as the next fades in): 10.5 + 2 × 0.8 − 2 × 1.6 = 8.9 vh at full opacity each (11.5 and
 * 9.9 before round 3's pacing).
 */
export const MEM_COURSES = { n: 6, share: 10.5, fade: 1.6, overlap: 0.8 } as const;
/**
 * The terms (station 'grad', `seq: 'terms'`): from the BSc's start to its end (bsc-memorial.yaml, four months a step:
 * SEP, JAN, MAY), the HUD's line (HudPlace.astro) from `spin`, each term `step` vh, so the last (the BSc's end)
 * arrives at `grad`. StationCards.astro checks the count.
 */
export const MEM_DATES = { n: 12, step: 6.7, fade: 1.1 } as const;
/** Graduation's moment (vh): the hands stop, the face and the tower turn gold, the beam rises (GRAD in memorial.ts). */
export const MEM_GRAD_VH = 18;
/** The library's frame (u, v) as tower metres. */
function memLib(u: number, v: number): [number, number] {
  const L = MEMORIAL.library;
  const la = Math.hypot(L.e[0] - L.n[0], L.e[1] - L.n[1]);
  const lb = Math.hypot(L.w[0] - L.n[0], L.w[1] - L.n[1]);
  return [L.n[0] + ((L.e[0] - L.n[0]) / la) * u + ((L.w[0] - L.n[0]) / lb) * v, L.n[1] + ((L.e[1] - L.n[1]) / la) * u + ((L.w[1] - L.n[1]) / lb) * v];
}
function memLibDir(du: number, dv: number): [number, number] {
  const o = memLib(0, 0);
  const p = memLib(du, dv);
  const l = Math.hypot(p[0] - o[0], p[1] - o[1]);
  return [(p[0] - o[0]) / l, (p[1] - o[1]) / l];
}
const memSlope = (vh: number) => (memWalkS(vh + 0.01) - memWalkS(vh - 0.01)) / 0.02;
/** The detour's curve: dense points (tower metres) with their arc length from its start, and the hold's arc length. */
const MEM_CURVE = (() => {
  const sA = memWalkS(MEM_DETOUR.vhA);
  const sB = memWalkS(MEM_DETOUR.vhB);
  const w = MEMORIAL.walk;
  const unit = (a: readonly number[], b: readonly number[]): [number, number] => {
    const l = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    return [(b[0]! - a[0]!) / l, (b[1]! - a[1]!) / l];
  };
  const P0 = memWalkAt(sA);
  const P1 = memWalkAt(sB);
  // Two pieces meeting at the hold, where the eye stands still: arriving (along the colonnade), leaving (backing out).
  const H = memLib(...MEM_DETOUR.hold);
  const pieces: { p: [number, number]; t: [number, number] }[][] = [
    [
      { p: [P0[0], P0[1]], t: unit(w[2]!, w[3]!) },
      { p: H, t: memLibDir(...MEM_DETOUR.holdDir) },
    ],
    [
      { p: H, t: memLibDir(...MEM_DETOUR.pull) },
      { p: [P1[0], P1[1]], t: unit(w[5]!, w[6]!) },
    ],
  ];
  const pts: [number, number][] = [];
  const cum: number[] = [];
  let holdS = 0;
  for (let k = 0; k < pieces.length; k++) {
    const [a, b] = pieces[k] as [(typeof pieces)[0][0], (typeof pieces)[0][0]];
    const c = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
    const N = 400;
    for (let i = k ? 1 : 0; i <= N; i++) {
      const t = i / N;
      const t2 = t * t;
      const t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      const q: [number, number] = [0, 1].map((j) => h00 * a.p[j]! + h10 * c * a.t[j]! + h01 * b.p[j]! + h11 * c * b.t[j]!) as [number, number];
      const prev = pts.at(-1);
      cum.push(prev ? cum.at(-1)! + Math.hypot(q[0] - prev[0], q[1] - prev[1]) : 0);
      pts.push(q);
    }
    if (k === 0) holdS = cum.at(-1)!;
  }
  return { sA, sB, pts, cum, length: cum.at(-1)!, holdS };
})();
/** How much longer (m) the eye's path is than the walk it replaces. */
export const MEM_EXTRA_M = MEM_CURVE.length - (MEM_CURVE.sB - MEM_CURVE.sA);
/** Where the pull-back is back on the walkway (dwell vh): its length at `pullPace` of the walk's speed there. */
export const MEM_REJOIN = Math.round(MEM_DETOUR.studyDone + (MEM_CURVE.length - MEM_CURVE.holdS) / (MEM_DETOUR.pullPace * memSlope(MEM_DETOUR.vhB)));
/** How many vh more the stretch takes than the walk it replaces. */
export const MEM_SHIFT = MEM_REJOIN - MEM_DETOUR.vhB;
/**
 * After the detour (2026-12-13, Part B, approved): the walk's own path at its own pace table in dwell vh from the rejoin
 * (`MEM_AFTER`, vh after `MEM_REJOIN`), so the clock's dates (MEM_DATES) fill the walk along the library and
 * graduation plays on the climb up the steps: no pause at their foot, one continuous movement, the climb slow enough
 * for graduation and its beam to read. A monotone cubic from the rejoin's speed (never back, no jump in speed).
 */
export const MEM_AFTER = { corner: 31, foot: 60, top: 98, arch: 116, endNear: 136, end: 142 } as const;
const MEM_PACE2: readonly (readonly [number, number])[] = [
  [MEM_REJOIN, memWalkS(MEM_DETOUR.vhB)],
  [MEM_REJOIN + MEM_AFTER.corner, memS('corner')],
  [MEM_REJOIN + MEM_AFTER.foot, memS('foot')],
  [MEM_REJOIN + MEM_AFTER.top, memS('top') + 0.4],
  [MEM_REJOIN + MEM_AFTER.arch, memS('arch')],
  [MEM_REJOIN + MEM_AFTER.endNear, memS('end') - 0.2],
  [MEM_REJOIN + MEM_AFTER.end, memS('end')],
];
/** The walk's arc length at a dwell vh from the rejoin on (MEM_PACE2). */
function memPace2(vh: number): number {
  const P = MEM_PACE2;
  if (vh <= P[0]![0]) return P[0]![1];
  if (vh >= P.at(-1)![0]) return P.at(-1)![1];
  const n = P.length;
  const d = P.slice(1).map((p, i) => (p[1] - P[i]![1]) / (p[0] - P[i]![0]));
  const m = P.map((_, i) => (i === 0 ? Math.min(memSlope(MEM_DETOUR.vhB), 3 * d[0]!) : i === n - 1 ? d[n - 2]! : (2 * d[i - 1]! * d[i]!) / (d[i - 1]! + d[i]!)));
  let i = 0;
  while (P[i + 1]![0] < vh) i++;
  const [x0, y0] = P[i]!;
  const [x1, y1] = P[i + 1]!;
  const h = x1 - x0;
  const t = (vh - x0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i]! + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i + 1]!;
}
/** Inverts an increasing function on [lo, hi]. */
const memInvert = (fn: (x: number) => number, y: number, lo: number, hi: number) => {
  for (let i = 0; i < 48; i++) {
    const m = (lo + hi) / 2;
    if (fn(m) < y) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
};
/** The dwell vh at the walk's own vh b (from the rejoin on): where the walk's position at b is reached. */
export const memDwellVh = (b: number) => memInvert(memPace2, memWalkS(b), MEM_REJOIN, MEM_REJOIN + MEM_AFTER.end);
/** A point of the University Centre's plaza front (MEMORIAL.ucFacade): `t` m along it from its first end, `out` m out
 * from it towards the plaza (negative: inside), tower metres. */
export function memUc(t: number, out: number): [number, number] {
  const [a, b] = MEMORIAL.ucFacade;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as const;
  // (Out: towards the tower, which stands on the plaza.)
  const n0 = [d[1], -d[0]] as const;
  const sg = n0[0] * (0 - a[0]) + n0[1] * (0 - a[1]) > 0 ? 1 : -1;
  return [a[0] + d[0] * t + sg * n0[0] * out, a[1] + d[1] * t + sg * n0[1] * out];
}
const memUcDir = (t: number, out: number): [number, number] => {
  const [x0, z0] = memUc(0, 0);
  const [x1, z1] = memUc(t, out);
  const l = Math.hypot(x1 - x0, z1 - z0);
  return [(x1 - x0) / l, (z1 - z0) / l];
};
/** A point of the tower frame in the University Centre front's frame (memUc's inverse): [t along, out]. */
export const memUcOf = (p: readonly [number, number]): [number, number] => {
  const o = memUc(0, 0);
  const a = memUcDir(1, 0);
  const n = memUcDir(0, 1);
  return [(p[0] - o[0]) * a[0] + (p[1] - o[1]) * a[1], (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1]];
};
/**
 * The CAIR station (stations 'cair', 2026-12-13, asked for: a first-person moment, "the visitor sees through my eyes
 * while I work"): past the arch the walk carries on to the University Centre's door and into its lit entrance hall (a
 * custom interior: the city's building cut away, an approved exception to the building check, `interior` below),
 * slows, curves to a desk and sits down (the eye lowering from standing to seated as it stops), facing a laptop.
 * Everything here is in the front's frame (memUc: t m along the front, out m out towards the plaza; negative: inside).
 * The way: from the walk `depart` m past the arch, under the canopy inside its column (`under`), through the door
 * (its middle, OSM node 6097155588; `door.half` the opening's half-width), curving in the hall to the seat (`seat`,
 * the eye seated, facing `face`). The moment (cair → cairDone) is first person at the desk; then the lean back
 * (`lean` m back, the eye rising to `eyeLean`, the gaze lifting to the light well), and the end move (the night sky's approach, route.ts)
 * rises straight up the light well (`well`: an open shaft, no glass, centred over the lean) and out over the roof.
 */
export const MEM_CAIR = {
  depart: 7,
  under: [-2, 2.3] as const,
  door: { t: memUcOf(MEMORIAL.ucDoor)[0], half: 1.85 },
  seat: [10.3, -5.4] as const,
  face: [1, 0] as const,
  /** The office (CAIR's: memorial.ts): from t0 to t1 along the front (t1 the hall's old east wall, inside the building;
   * its window looking out), `back` m in; its drop ceiling `h` m over its floor. Behind a glass wall in the back, the server
   * room (`server`: t0 → t1, back to `back`). */
  hall: { t0: 0.6, t1: 12.9, back: -8.5, h: 2.9 },
  server: { t0: 7.4, t1: 11.8, back: -10.5 },
  /** The light well: its half-width (m), the roof's height above the sea (the University Centre, OSM way 649770927:
   * 23.4 m over its base; measured from the scene's terrain), and its curb over the roof. */
  well: { half: 2.5, roof: 0, curb: 0.4 },
  /** Eye heights over the hall's floor: standing (the walk's), seated, leaning back. */
  eyeSeat: 1.34,
  /** The way's time over L / v0 (route.ts memCairPace): 1.5 is the plain slow-down; more lingers at the end. */
  slow: 2.05,
  eyeLean: 1.55,
  lean: 0.3,
  /** vh: the eye lowers to seated over the walk's last `sit`; the label `label` vh before it is seated; the
   * notifications from `notes` vh after; the moment's tail `tail`; the lean back `out`, to the dwell's end. */
  sit: 17,
  label: 4,
  notes: 3,
  tail: 3,
  out: 8,
} as const;
/** The University Centre's roof (m above the sea): its base (city.ts: the middle of the terrain under its footprint)
 * + 23.4 m, as the scene builds it (memorial.ts checks it). */
export const MEM_UC_ROOF = 83.2;
/**
 * The CAIR notifications (station 'cair'): generic events only (no PR titles or numbers), sliding in at the laptop
 * screen's top-right one after another (memorial.ts draws them on the screen), each its share of the moment (vh);
 * the card keeps a couple popping beside it while open (stations.ts). `fade`: vh to slide in or out.
 */
export const MEM_TOASTS = {
  events: ['All checks passed', 'Review approved', 'Pull request merged', 'Merged into main'],
  share: 5.5,
  fade: 1.2,
} as const;
/** The CAIR way in (tower metres, dense, with arc lengths): Hermite pieces from the walk at `depart` (its heading),
 * under the canopy, through the door (heading in), to the seat (heading `face`); each piece's tangents its chord. */
const MEM_CAIR_CURVE = (() => {
  const sA = memS('arch') + MEM_CAIR.depart;
  const P0 = memWalkAt(sA);
  const P1 = memWalkAt(sA + 0.5);
  const t0l = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]);
  const C = MEM_CAIR;
  const way: { p: [number, number]; t: [number, number] }[] = [
    { p: [P0[0], P0[1]], t: [(P1[0] - P0[0]) / t0l, (P1[1] - P0[1]) / t0l] },
    { p: memUc(...C.under), t: memUcDir(1, 0) },
    { p: memUc(C.door.t, 0), t: memUcDir(0, -1) },
    { p: memUc(...C.seat), t: memUcDir(...C.face) },
  ];
  const pts: [number, number][] = [];
  const cum: number[] = [];
  /** Where each waypoint lies along it (m). */
  const at: number[] = [0];
  for (let w = 0; w + 1 < way.length; w++) {
    const a = way[w]!;
    const b = way[w + 1]!;
    const c = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
    const N = 300;
    for (let i = w ? 1 : 0; i <= N; i++) {
      const t = i / N;
      const t2 = t * t;
      const t3 = t2 * t;
      const q = [0, 1].map((j) => (2 * t3 - 3 * t2 + 1) * a.p[j]! + (t3 - 2 * t2 + t) * c * a.t[j]! + (-2 * t3 + 3 * t2) * b.p[j]! + (t3 - t2) * c * b.t[j]!) as [number, number];
      const prev = pts.at(-1);
      cum.push(prev ? cum.at(-1)! + Math.hypot(q[0] - prev[0], q[1] - prev[1]) : 0);
      pts.push(q);
    }
    at.push(cum.at(-1)!);
  }
  return { sA, pts, cum, length: cum.at(-1)!, at };
})();
/** The CAIR way's distance at τ (0..1 of its time): a Hermite piece from 0 (speed m0 = T v0, per unit τ) to L (standing). */
const memCairPace = (t: number, L: number, m0: number) => L * (3 * t * t - 2 * t * t * t) + m0 * (t * t * t - 2 * t * t + t);
/** Where the CAIR way leaves the walk (dwell vh), the walk's speed there (m/vh), the door, and the eye seated. */
const MEM_CAIR_VH = (() => {
  // (Exact, not rounded to a whole vh: a rounded departure put the walk and the way 0.1–0.4 m apart there, a step back.)
  const dep = memInvert(memPace2, MEM_CAIR_CURVE.sA, MEM_REJOIN + MEM_AFTER.arch, MEM_REJOIN + MEM_AFTER.end);
  const v0 = (memPace2(dep + 0.01) - memPace2(dep - 0.01)) / 0.02;
  // (One Hermite piece in time from the walk's speed v0 to standing still: T = MEM_CAIR.slow L / v0, longer than the
  // plain v0 (1 − τ²)'s 1.5 L / v0, so the last metres behind you at the desk take their time; monotone for slow ≤ 3.)
  const L = MEM_CAIR_CURVE.length;
  const T = Math.round((MEM_CAIR.slow * L) / v0);
  const frac = (d: number) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (memCairPace(m, L, T * v0) < d) lo = m;
      else hi = m;
    }
    return lo;
  };
  const door = dep + T * frac(MEM_CAIR_CURVE.at[2]!);
  const seated = dep + T;
  const cair = seated - MEM_CAIR.label;
  const done = seated + MEM_CAIR.notes + MEM_TOASTS.events.length * MEM_TOASTS.share + MEM_CAIR.tail;
  return { dep, v0, T, door, seated, cair, done, end: done + MEM_CAIR.out };
})();
/** The Memorial dwell's length (vh): to the CAIR moment's end and the lean back. */
export const MEM_DWELL_LENGTH = MEM_CAIR_VH.end;
/** The eye path's length (m): the walk's to the CAIR departure, plus the detours' extra (the study's) and the CAIR way. */
export const MEM_EYE_LENGTH = MEM_CAIR_CURVE.sA + MEM_EXTRA_M + MEM_CAIR_CURVE.length;
/** The vh of the walk as it was (MEM_PACE's timeline) for a dwell vh outside the stretch (inside it, the vh itself;
 * past the CAIR departure, the departure's). */
export const memBaseVh = (vh: number) => (vh <= MEM_DETOUR.leave ? memEarly(vh) : vh < MEM_REJOIN ? vh : memInvert(memWalkS, memPace2(Math.min(vh, MEM_CAIR_VH.dep)), MEM_DETOUR.vhB, 270));
/** The CAIR station's points (tower metres): the seat (the eye's), the lean back; the front's axes (along, out); the
 * way's vh marks (dwell vh: the door, seated). */
export const MEM_CAIR_AT = (() => {
  const C = MEM_CAIR;
  const lean = memUc(C.seat[0] - C.face[0] * C.lean, C.seat[1] - C.face[1] * C.lean);
  return { seat: memUc(...C.seat), lean, face: memUcDir(...C.face), along: memUcDir(1, 0), out: memUcDir(0, 1), door: MEM_CAIR_VH.door, seated: MEM_CAIR_VH.seated } as const;
})();
/** The hall and its light well as rings (tower metres), for the building check's exemption (`interior`). */
/** The laptop's screen seen from the seated eye: its middle `dist` m ahead (horizontal), `drop` m below the eye. */
export const MEM_CAIR_SCREEN = { dist: 0.62, drop: 0.5 } as const;
/** The eye's height over the hall's floor leaning back (k 0 → 1: seated → leaning back). */
const MEMORIAL_CAIR_EYE = (k: number) => MEM_CAIR.eyeSeat + (MEM_CAIR.eyeLean - MEM_CAIR.eyeSeat) * k * k * (3 - 2 * k);
/** Memorial's interior (the CAIR hall and its light well), for the stop and the end move. */
const STOPS_MEM_INTERIOR = () => ({ building: 649770927, rings: MEM_CAIR_RINGS.map((r) => r.map(([x, z]) => { const q = memRel(x, 0, z); return [q[0], q[2]] as const; })) });
const MEM_CAIR_RINGS = (() => {
  const H = MEM_CAIR.hall;
  const r = (t0: number, t1: number, o0: number, o1: number) => [memUc(t0, o0), memUc(t1, o0), memUc(t1, o1), memUc(t0, o1)];
  const [lt, lo] = memUcOf(MEM_CAIR_AT.lean);
  const w = MEM_CAIR.well.half;
  return [r(H.t0, H.t1, H.back, 0.05), r(lt - w, lt + w, lo - w, lo + w)];
})();
/**
 * The eye path at σ (m along it): tower metres [x, z], whether it is on the detour, and the walk's own arc length
 * there (the same σ before it, σ less the extra after it; across it, spread evenly), for the steps' heights and the
 * step bob. Off the detour the caller rounds the walk's corners as before (memorial.ts eyeAt).
 */
export function memEyeAt(sig: number): { x: number; z: number; detour: boolean; s: number } {
  const C = MEM_CURVE;
  if (sig <= C.sA) {
    const [x, z] = memWalkAt(sig);
    return { x, z, detour: false, s: sig };
  }
  const K = MEM_CAIR_CURVE;
  if (sig >= K.sA + MEM_EXTRA_M) {
    // (The CAIR detour: its curve; s carries on past the departure, for the step bob; the plaza is level.)
    const d = Math.min(K.length, sig - K.sA - MEM_EXTRA_M);
    let k = 1;
    while (k < K.cum.length - 1 && K.cum[k]! < d) k++;
    const a = K.pts[k - 1]!;
    const b = K.pts[k]!;
    const t = (d - K.cum[k - 1]!) / Math.max(1e-9, K.cum[k]! - K.cum[k - 1]!);
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, detour: true, s: K.sA + d };
  }
  if (sig >= C.sA + C.length) {
    const s = sig - MEM_EXTRA_M;
    const [x, z] = memWalkAt(s);
    return { x, z, detour: false, s };
  }
  const d = sig - C.sA;
  let k = 1;
  while (k < C.cum.length - 1 && C.cum[k]! < d) k++;
  const a = C.pts[k - 1]!;
  const b = C.pts[k]!;
  const t = (d - C.cum[k - 1]!) / Math.max(1e-9, C.cum[k]! - C.cum[k - 1]!);
  return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, detour: true, s: C.sA + (d / C.length) * (C.sB - C.sA) };
}
/** Whether σ lies on the detour or within `m` metres of it (the walk's corner rounding must not reach into it). */
export const memNearDetour = (sig: number, m = 0) => (sig > MEM_CURVE.sA - m && sig < MEM_CURVE.sA + MEM_CURVE.length + m) || sig > MEM_CAIR_CURVE.sA + MEM_EXTRA_M - m;
/**
 * The eye's arc length at a dwell vh: the walk's pace (MEM_PACE) outside the stretch (MEM_SHIFT vh later after it);
 * across it, Hermite pieces from the departure (the walk's speed) to the hold (standing still from study to
 * studyDone) and from there to the rejoin (the walk's speed there): never back along the path, no jump in speed.
 */
export function memEyeSigma(vh: number): number {
  const D = MEM_DETOUR;
  const C = MEM_CURVE;
  if (vh <= D.leave) return memWalkS(memEarly(vh));
  if (vh >= MEM_CAIR_VH.dep) {
    // (The CAIR way: from the walk's speed at the departure to standing still at the seat: memCairPace.)
    const t = Math.min(1, (vh - MEM_CAIR_VH.dep) / MEM_CAIR_VH.T);
    const L = MEM_CAIR_CURVE.length;
    return MEM_CAIR_CURVE.sA + MEM_EXTRA_M + Math.min(L, memCairPace(t, L, MEM_CAIR_VH.T * MEM_CAIR_VH.v0));
  }
  if (vh >= MEM_REJOIN) return memPace2(vh) + MEM_EXTRA_M;
  if (vh >= D.study && vh <= D.studyDone) return C.sA + C.holdS;
  const K: [number, number, number][] =
    vh < D.study
      ? [
          [D.leave, C.sA, memSlope(D.vhA) * MEM_EARLY_RATE],
          [D.study, C.sA + C.holdS, 0],
        ]
      : [
          [D.studyDone, C.sA + C.holdS, 0],
          [MEM_REJOIN, C.sB + MEM_EXTRA_M, memSlope(D.vhB)],
        ];
  const [x0, y0, m0] = K[0]!;
  const [x1, y1, m1] = K[1]!;
  const h = x1 - x0;
  const t = (vh - x0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m1;
}
/** The eye path as a polyline (tower metres), for traceShot's walk checks and the detour's paving. */
export const MEM_EYE_LINE: readonly (readonly [number, number])[] = (() => {
  const C = MEM_CURVE;
  const out: [number, number][] = [];
  let c = 0;
  MEMORIAL.walk.forEach((p, i) => {
    if (i) c += Math.hypot(p[0] - MEMORIAL.walk[i - 1]![0], p[1] - MEMORIAL.walk[i - 1]![1]);
    if (c < C.sA) out.push([p[0], p[1]]);
  });
  for (let i = 0; i < C.pts.length; i += 8) out.push(C.pts[i]!);
  out.push(C.pts.at(-1)!);
  c = 0;
  MEMORIAL.walk.forEach((p, i) => {
    if (i) c += Math.hypot(p[0] - MEMORIAL.walk[i - 1]![0], p[1] - MEMORIAL.walk[i - 1]![1]);
    if (c > C.sB && c < MEM_CAIR_CURVE.sA) out.push([p[0], p[1]]);
  });
  // (Then the CAIR detour to its hold.)
  for (let i = 0; i < MEM_CAIR_CURVE.pts.length; i += 12) out.push(MEM_CAIR_CURVE.pts[i]!);
  out.push(MEM_CAIR_CURVE.pts.at(-1)!);
  return out;
})();
/** Where the detour leaves and rejoins the walk (m along the walk as it was): memorial.ts paves the junction between. */
export const MEM_DETOUR_WALK = { sA: MEM_CURVE.sA, sB: MEM_CURVE.sB } as const;
/** The detour alone (tower metres), for its paving and the snowbanks' gaps. */
export const MEM_DETOUR_LINE: readonly (readonly [number, number])[] = MEM_CURVE.pts.filter((_, i) => i % 8 === 0);
/** The walk's key at dwell vh `at`, where it stood at vh `was` of the walk as it was before the study's detour (the
 * spline's first walk key: kept, so the dwell's spline before the walk, and its lens, are unchanged). */
const memWalkKeyAsWas = (at: number, was: number): Shot => {
  const vh = at;
  const s = memWalkS(was);
  const [x, z, y] = memWalkAt(s);
  const [tx, tz, ty] = memWalkAt(s + 9);
  return { at: vh, pos: memRel(x, y + MEMORIAL.eye, z), target: memRel(tx, ty + MEMORIAL.eye, tz), fov: 50, mobile: { fov: 56 } };
};
/** The dwell's key at vh (the landmark's rig walks it exactly; these keep the route's spline close): eye level, looking on. */
const memWalkKey = (vh: number): Shot => {
  const sig = memEyeSigma(vh);
  const e = memEyeAt(sig);
  const t = memEyeAt(sig + 9);
  const [x, z, y] = [e.x, e.z, memWalkAt(e.s)[2]];
  const [tx, tz, ty] = [t.x, t.z, memWalkAt(t.s)[2]];
  // (Seated at the CAIR desk: on the laptop's screen; then leaning back, the gaze lifting to the light well.)
  if (vh >= MEM_CAIR_VH.seated - 1e-6) {
    const k = Math.min(1, Math.max(0, (vh - MEM_CAIR_VH.done) / MEM_CAIR.out));
    const A = MEM_CAIR_AT;
    const [px, pz] = [A.seat[0] + (A.lean[0] - A.seat[0]) * k, A.seat[1] + (A.lean[1] - A.seat[1]) * k];
    const py = MEMORIAL.plazaY + MEMORIAL_CAIR_EYE(k);
    const sc = [A.seat[0] + A.face[0] * MEM_CAIR_SCREEN.dist, MEMORIAL.plazaY + MEM_CAIR.eyeSeat - MEM_CAIR_SCREEN.drop, A.seat[1] + A.face[1] * MEM_CAIR_SCREEN.dist];
    const up = [px + A.face[0] * 1.0, py + 1.4, pz + A.face[1] * 1.0];
    const tg = sc.map((c, i) => c + (up[i]! - c) * k);
    return { at: vh, pos: memRel(px, py, pz), target: memRel(tg[0]!, tg[1]!, tg[2]!), fov: k > 0 ? 50 : 46, mobile: { fov: k > 0 ? 56 : 48 } };
  }
  return { at: vh, pos: memRel(x, y + MEMORIAL.eye, z), target: memRel(tx, ty + MEMORIAL.eye, tz), fov: 50, mobile: { fov: 56 } };
};
/** The arrival: the sign right of the teaser (below it on phones), Memorial Tower over the campus beyond, at eye level. */
const MEM_SIGN_SUBJECT: Vec3[] = (() => {
  const [x, z] = MEMORIAL.sign.at;
  const [fx, fz] = MEMORIAL.sign.face;
  const ax = -fz;
  const az = fx;
  return [-2.3, 2.3].flatMap((s) => [64.2, 67].map((y) => memRel(x + ax * s, y, z + az * s)));
})();
const memArrival = (phone: boolean): Fit => ({
  // (Phones: the sign alone below the teaser, at eye level; the tower stands over it, under the teaser's text.)
  subject: phone ? MEM_SIGN_SUBJECT : [...MEM_SIGN_SUBJECT, memRel(0, MEMORIAL.plazaY + MEMORIAL.slab.h, 0), memRel(0, MEMORIAL.plazaY, 0)],
  look: [-MEM_START[0], -MEM_START[1] + 14],
  pitch: phone ? -7 : 4,
  region: phone ? 'below' : 'right',
  pad: [24, 24, 24, 24],
  prefer: memRel(MEM_START[0], 63.8 + MEMORIAL.eye, MEM_START[1]),
  reach: { from: memRel(MEMORIAL.sign.at[0], 63.4, MEMORIAL.sign.at[1]), min: 14, max: 24 },
});
/**
 * The chapter panel: the teaser's framing, from the arrival's own eye (the walk's start, 14 m from the sign), turned so
 * the sign and the clock tower stand beside the panel: desktops yaw right 26° (the subject left of the panel); phones
 * tilt down onto the tower so its clock stands in the strip above the sheet. Fixed poses, not fits: the camera never
 * leaves the arrival's spot. (The first campus's fit, from the plaza's north-east, put the camera behind the rebuilt
 * plaza's walls: a black frame; a fit beside the panel walks past the sign behind the lamps, or under the ground on
 * phones, where the strip is too thin for the sign and the tower together.)
 */
const MEM_PANEL = {
  desktop: { pos: [3.5, { sea: 65.3 }, -0.4], target: [-29.9, { sea: 68.8 }, -37.5], fov: 38 },
  mobile: { pos: [5.2, { sea: 72.1 }, -3.4], target: [-35.4, { sea: 50.8 }, -23.4], fov: 50 },
} satisfies { desktop: Framing; mobile: Framing };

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
        // The name's hold (its text full until 86): the fly-in carries on a metre or so.
        { at: 82, pos: [-29, 9, 49.3], target: [-5.8, 9.5, -4.1], fov: 38 },
        // Then out round the tower on the beam's side, up to the turret's height and looking down at the tower's middle (the
        // tower stays in frame through the rise on desktop too), so Queen's
        // Battery's swing goes on round to its frame behind the turret, never through the tower (a straight swing from
        // the name's low pose passed 9 m from its axis). (The lab's keys at q 0.35–0.8, out to sea and back for the
        // 1901 and Poldhu captions, are not in the journey: round 3 pacing, 2026-12-14.)
        { at: lab(0.9), pos: [20, 24, 26], target: [1, 9, -1], fov: 40 },
      ],
      fog: [
        [lab(0), 0.001],
        [lab(0.12), 0.002],
        [lab(0.2), 0.0026],
        [lab(0.5), 0.00027],
        [lab(0.8), 0.00015],
      ],
      marks: {
        // (The lab's 1901 and Poldhu captions, at q 0.5 and 0.8, are not in the journey, nor their shots: round 3
        // pacing, 2026-12-14.)
        receiving: { at: lab(0) },
        tower: { at: lab(0.2) },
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
    // Stretches that move away from the battery, approved as exemptions from traceShot's distance rule (Stop awayOk):
    // - swing → beamLeaves: the swing round the tower to the frame behind its turret (2026-12-14, option (a); since
    //   round 3 it starts out on the tower's beam side, the intro's last key, the swing out to sea gone: vh 90–105).
    // - easeIn → arrive: the chase easing in to the arrival, up to 1.1 m back out (vh 219–240; 2026-12-14).
    // - fire → flightOut: the camera following the ball away from the battery towards the harbour (vh 355–450;
    //   2026-12-14). The flight has its own check: traceShot() measures its distance to the splash, never rising.
    awayOk: [
      ['swing', 'beamLeaves'],
      ['easeIn', 'arrive'],
      ['fire', 'flightOut'],
    ],
    // The beam leaves the tower's lit window and the camera rides behind it, down the hill
    // to the hero gun (OSM node 11117330046, at [-19.2, 0, 3.1] from the anchor). Between the
    // cues the landmark's camera rig chases the beam head; the shots below hold the ends.
    approach: {
      length: 150,
      shots: [
        // Behind the tower's turret, looking down the hill along the beam's path.
        { at: 15, pos: [306, { sea: 186 }, -190], target: [150, { sea: 146 }, -70], fov: 46 },
        // The dive: above and behind the hero gun as the beam comes down onto its vent.
        { at: 125, pos: [-4, 9, -12], target: [-19, 1, 3], fov: 46, mobile: { pos: [0, 11, -16], target: [-19, 0, 3], fov: 50 } },
      ],
      fog: [
        [0, 0.00015],
        [150, 0.0004],
      ],
      // (`swing`: the approach's start; swing → beamLeaves is the stop's `awayOk`.)
      // (`easeIn`: only the start of the stop's `awayOk` easeIn → arrive.)
      cues: { swing: 0, beamLeaves: 15, chaseIn: 28, dive: 118, easeIn: 129, vent: 137, chaseOut: 146 },
      clearance: 1.2,
    },
    dwell: {
      length: 210,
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
          at: 85,
          pos: [-17.7, 1.85, -2.8],
          target: [-19.0, 0.8, 9.3],
          fov: 40,
          mobile: { pos: [-17.2, 2.35, -5.1], target: [-20.2, 2.9, 8.9], fov: 44 },
        },
        // Held until the gun goes off at the `fire` cue; from there the shot's rig (landmarks/shot.ts)
        // takes the camera from this pose down the arc to the splash, only ever closer to it.
        {
          at: 115,
          pos: [-17.6, 1.85, -2.6],
          target: [-19.1, 0.8, 9.3],
          fov: 40,
          mobile: { pos: [-17.1, 2.35, -4.9], target: [-20.3, 2.9, 8.9], fov: 44 },
        },
      ],
      fog: [
        [0, 0.0004],
        [210, 0.0003],
      ],
      marks: { teaser: { at: 56, hold: 63 } },
      // Scrolling past `fire` sets the gun off (a click on it fires it sooner); `fire`→`clear` carries
      // the ball only its first few metres out of the muzzle (the launch, gun and smoke in frame),
      // then scroll carries it on to the harbour (stop 2's `splash` cue).
      // (`arrive` and `flightOut`, the dwell's start and end: only the ends of the stop's `awayOk` stretches.)
      cues: { arrive: 0, fire: 115, clear: 124, flightOut: 210 },
      clearance: 1.2,
    },
    land: 56,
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
    // The telephoto lifts downtown's skyline into the middle band: the teaser goes up into the sky.
    teaser: 'top',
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
        // Arrival (J3d): a telephoto shot west across the radar from east of the splash, the hero in the lower-right
        // third and downtown's hillside behind it, the horizon at 45% (HARBOUR_FIT, solved per viewport).
        {
          at: 210,
          fit: HARBOUR_FIT,
          fov: HARBOUR_LENS.fov,
          mobile: { fit: HARBOUR_FIT_PHONE, fov: HARBOUR_LENS.phoneFov },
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
      length: 200,
      shots: [
        // Held through the teaser (a slow drift on, forward along the arrival's line of sight), then on towards the wharves.
        {
          at: 92,
          from: { key: 'prev', along: 8 },
          fov: HARBOUR_LENS.fov,
          mobile: { from: { key: 'prev', along: 8 }, fov: HARBOUR_LENS.phoneFov },
        },
        {
          at: 200,
          from: { key: 'prev', along: 35 },
          fov: HARBOUR_LENS.fov,
          mobile: { from: { key: 'prev', along: 35 }, fov: HARBOUR_LENS.phoneFov },
        },
      ],
      fog: [[200, 0.00026]],
      banks: [[200, 1]],
      marks: { teaser: { at: 62, hold: 70 } },
    },
    land: 62,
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
    track: B5.a,
    // A low camera over the pier apron: 2 m terrain near the anchor. No levelling (the anchor is the quay edge).
    detail: 'fine',
    // From the harbour, one continuous move: down from the radar to 25–40 m and west along the waterfront, past the
    // ships at berths 12–14 and at anchor, low round the pier's tip, turning into the slip to look square-on at the
    // lane. Its distance to the anchor never increases (journey.traceShot(n, 'port')).
    approach: {
      length: 155,
      shots: [
        { at: 60, pos: [640, { sea: 44 }, -470], target: [180, { sea: 14 }, -200], fov: 44, mobile: { pos: [660, { sea: 48 }, -470], fov: 52 } },
        // Off the pier's tip, low, half-turned towards the gate: the turn into the side-on view.
        { at: 112, pos: onBerth(-124, -44, 15), target: onBerth(PORT_LANE.gate, PORT_LANE.n, 2), fov: 32, mobile: { pos: onBerth(-130, -52, 17), fov: 36 } },
        // Arrival: square-on to the lane at the gate, right of the teaser (desktop) or below it (phones).
        { at: 155, fit: portTrack(trackAt(0), 'right', 6), fov: PORT_FOV, mobile: { fit: portTrackPhone(trackAt(0), 'below'), fov: PORT_FOV } },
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
      length: 280,
      // Side-on tracking: one fitted key per beat, at its middle, on where its action is (the card, the container), so the
      // camera runs along the lane, left to right only, as the beats play (journey.traceShot(n, 'port') checks the
      // lane position never falls). Right of (or below) the teaser while it is up, then the middle of the screen. From
      // \`done\` the crane rise: up off the lane's far end and turning back along it, wide to the whole lane.
      shots: [
        ...PORT_TRACK.slice(1).map(([at, a]) => {
          const clear = at >= PORT_CLEAR;
          return { at, fit: portTrack(a, clear ? 'clear' : 'right'), fov: PORT_FOV, mobile: { fit: portTrackPhone(a, clear ? 'clear' : 'below'), fov: PORT_FOV } };
        }),
        // Held on the API gate until the beat has played (\`done\`) and on to \`rise\`; then the crane rise.
        { at: 228, fit: portTrack(PORT_HOLD, 'clear'), fov: PORT_FOV, mobile: { fit: portTrackPhone(PORT_HOLD, 'clear'), fov: PORT_FOV } },
        { at: 235, fit: portTrack(PORT_HOLD + 0.5, 'clear'), fov: PORT_FOV, mobile: { fit: portTrackPhone(PORT_HOLD + 0.5, 'clear'), fov: PORT_FOV } },
        { at: 280, fit: PORT_RISE, fov: 30, mobile: { fit: PORT_RISE_PHONE, fov: PORT_RISE_PHONE_FOV } },
      ],
      fog: [[280, 0.00024]],
      banks: [[280, 0.6]],
      marks: { teaser: { at: 0, hold: 52 } },
      // The pipeline's beats (landmarks/port.ts), in its real order: each runs from its cue to the next (\`done\`
      // closes the last), with a real-time minimum per beat; parked, the beat in view loops.
      // \`rise\` starts the crane rise (port.ts holds it until the API beat has played).
      cues: { upload: 15, seal: 52, trigger: 86, read: 119, store: 161, serve: 198, done: 228, rise: 235 },
      clearance: 8,
    },
    land: 0,
    panel: {
      // The whole lane, square-on, clear of the panel: left of it on desktops, above the sheet on phones.
      desktop: { fit: PORT_PANEL(false), fov: 30 },
      mobile: { fit: PORT_PANEL(true), fov: 34 },
    },
  },
  {
    kind: 'stop',
    number: 4,
    id: 'jellybean-row',
    name: 'Jellybean Row',
    place: JELLYBEAN_ROW,
    content: { kind: 'project', slug: 'jobdone' },
    status: 'built',
    landmark: 'jellybean-row',
    // Its own fine terrain under the houses (they sit on it).
    detail: 'fine',
    // From the port's crane rise: up off the water and north-north-east over the harbour and Water Street, coming down
    // the line of sight onto the row from the south. Its distance to the node never increases (traceShot).
    approach: {
      length: 130,
      shots: [
        { at: 54, pos: [-190, { sea: 120 }, 560], target: [0, { sea: 20 }, 0], fov: 40, mobile: { pos: [-190, { sea: 140 }, 560], fov: 46 } },
        { at: 99, pos: [-85, { sea: 115 }, 390], target: [12, { sea: 18 }, -20], fov: 34, mobile: { pos: [-90, { sea: 150 }, 400], fov: 38 } },
        // Arrival: the row and the houses round it right of the teaser (below it on phones).
        // (Phones: the row and its pin on a long lens, filling the screen below the teaser; the beats' keys widen the
        // lens as they come nearer, so the camera still only moves in.)
        { at: 130, fit: jbFit(JB_OFFERS, 'right'), fov: 30, mobile: { fit: jbFit(JB_ROW, 'below', -42), fov: 14 } },
      ],
      fog: [
        [0, 0.00024],
        [130, 0.00026],
      ],
      banks: [
        [0, 0.6],
        [84, 0],
      ],
      clearance: 10,
    },
    dwell: {
      length: 270,
      // Held through the teaser and JOB POSTED; centred on the whole neighbourhood for the offers; in on the deal for
      // ACCEPTED and CHAT; then up over the row for the full-colour end. Every key nearer the node than the last.
      shots: [
        { at: 41, from: { key: 'prev', along: 3 }, fov: 30, mobile: { from: { key: 'prev', along: 3 }, fov: 14 } },
        { at: JB_CLEAR, fit: jbFit(JB_OFFERS, 'clear'), fov: 30, mobile: { fit: jbFit(JB_OFFERS_PHONE, 'clear', -46), fov: 32 } },
        { at: 131, from: { key: 'prev', along: 4 }, fov: 30, mobile: { from: { key: 'prev', along: 4 }, fov: 32 } },
        // (A wider lens than the offers' key: the deal spans the row and the accepted house south of it, and the camera
        // still comes nearer.)
        { at: 168, fit: jbFit(JB_TALK, 'clear', -24), fov: 34, mobile: { fit: jbFit(JB_TALK_PHONE, 'clear', -46), fov: 38 } },
        { at: 209, from: { key: 'prev', along: 4 }, fov: 34, mobile: { from: { key: 'prev', along: 4 }, fov: 38 } },
        { at: 270, fit: jbFit(JB_END, 'clear', -32, [40, 24, 70, 24]), fov: 34, mobile: { fit: jbFit(JB_END, 'clear', -50, [48, 20, 40, 20]), fov: 48 } },
      ],
      fog: [[270, 0.00026]],
      marks: { teaser: { at: 0, hold: 49 } },
      // The beats (landmarks/jellybean-row.ts): each from its cue to the next; \`rise\` starts the end move (held until
      // CHAT has played).
      cues: { posted: 12, offers: 57, accepted: 131, chat: 168, done: 209, rise: 214 },
      clearance: 10,
    },
    land: 0,
    panel: {
      desktop: { fit: jbFit(JB_ALL, 'panel', -20, [30, 24, 24, 24]), fov: 32 },
      mobile: { fit: jbFit(JB_ALL, 'panel', -30, [30, 20, 20, 20]), fov: 34 },
    },
  },
  {
    kind: 'moment',
    id: 'george-street',
    name: 'George Street',
    place: GEORGE_STREET,
    content: { kind: 'project', slug: 'playlist-migrator' },
    status: 'built',
    landmark: 'george-street',
    detail: 'fine',
    // (The teaser sits over the dark near facades on the street's east side, left of the pair.)
    // From Jellybean Row's full-colour view: south-west over Water Street's roofs, then down onto George Street at its
    // north-east end, looking down the street. Its distance to the anchor never increases (traceShot).
    approach: {
      length: 70,
      shots: [
        // The turn from the row (it looked north-north-west) round through the west to George Street (south-west),
        // level, so the view never tips down past the camera.
        { at: 14, pos: [480.5, { sea: 98 }, -523.5], target: [130.5, { sea: 40 }, -583.5], fov: 40, mobile: { pos: [480.5, { sea: 104 }, -523.5], fov: 46 } },
        { at: 32, pos: [260.5, { sea: 95 }, -383.5], target: [-6.5, 8, -1.5], fov: 40, mobile: { pos: [260.5, { sea: 110 }, -383.5], fov: 46 } },
        // Down onto the street's north-east stretch, over its middle, then low round the bend into the straight stretch.
        { at: 55, pos: [70.5, 20, -89.5], target: [-6.5, 8, -1.5], fov: 40, mobile: { pos: [70.5, 22, -89.5], fov: 44 } },
        { at: 63, pos: [22.5, 7.5, -45.5], target: [-1.5, 5, 2.5], fov: 36, mobile: { pos: [22.5, 7.5, -45.5], fov: 40 } },
        // Arrival: at eye level in the street, the crossing right of the teaser (on phones, the walk below it).
        { at: 70, fit: gsFit('right', 5, GS_YAW, undefined, GS_ARRIVE, GS_ARRIVAL, GS_ARRIVE_MAX), fov: 34, mobile: { fit: gsWalk('below', 4, GS_WALK_REACH.arrive), fov: 34 } },
      ],
      fog: [
        [0, 0.00026],
        [40, 0.00026],
        // Up as the camera comes down into the street: the harbour and the Southside Hills beyond the roofs go into the
        // fog (at ~0.0016 the street, 40 m off, keeps ~95% of its contrast; the hills ~800 m off, a fifth).
        [70, 0.0016],
      ],
      // (Eye level at the end: 3 m over the street.)
      clearance: 2.4,
    },
    pass: {
      length: 70,
      shots: [
        // The teaser has gone: centred on the crossing.
        { at: GS_CLEAR, fit: gsFit('clear', 3, 0, undefined, GS_REACH.min, GS_CROSSING), fov: 34, mobile: { fit: gsWalk('clear', 4), fov: 34 } },
        { at: 70, from: { key: 'prev', along: 1.5 }, fov: 34, mobile: { from: { key: 'prev', along: 1.5 }, fov: 34 } },
      ],
      fog: [[70, 0.0016]],
      marks: { teaser: { at: 0, hold: 14 } },
      // The crossing (landmarks/george-street.ts): one beat, `flow` → `done`; the camera waits for it to finish.
      cues: { flow: 8, done: 56 },
      clearance: 2.4,
    },
    land: 0,
    panel: {
      desktop: { fit: gsFit('panel', 4, -GS_YAW, [30, 24, 24, 24]), fov: 36 },
      // (Phones look down: the walk sits in the strip above the sheet, so the ray through it climbs ~23° over the
      // view's axis; backing off along it from a level view sank the camera under the street, looking up at the lights.
      // At -34° the ray through the strip points a little down, so backing off along it rises.)
      mobile: { fit: gsWalk('panel', -34, GS_REACH.min, [30, 20, 20, 20]), fov: 38 },
    },
  },
  {
    kind: 'stop',
    number: 5,
    id: 'memorial-university',
    name: 'Memorial University',
    place: MEMORIAL_PLACE,
    content: { kind: 'experience', ids: ['cair-memorial', 'bsc-memorial', 'aws-solutions-architect'] },
    status: 'built',
    landmark: 'memorial',
    // The eye's path (the walk with the library station's detour): traceShot checks the dwell against it.
    walk: MEM_EYE_LINE.map(([x, z]) => [x - MEM_START[0], z - MEM_START[1]] as const),
    // The pull-back from the study's window backs away from it (approved): left out of traceShot's walk checks.
    // (The study's pull-back; the lean back at the CAIR desk.)
    walkBack: [
      ['studyDone', 'spin'],
      ['cairDone', 'leanEnd'],
    ],
    // Eye level on the paths: the finest terrain round the walk.
    detail: 'close',
    // From George Street's crossing: up off the street, turning north-west over the city's west end, then down over
    // the campus's east side onto the service road at eye level, by the entrance sign. Its distance to the anchor never
    // increases (traceShot).
    approach: {
      length: 140,
      shots: [
        // Rising out of the street (the camera still over it), already turned north-west.
        { at: 20, pos: [1674, 34, 1110], target: [1484, 20, 922], fov: 40, mobile: { pos: [1674, 40, 1110], fov: 46 } },
        { at: 62, pos: [1130, 150, 720], target: memRel(0, 70, 0), fov: 40, mobile: { pos: [1130, 170, 720], fov: 46 } },
        { at: 101, pos: [620, 110, 330], target: memRel(0, 70, 0), fov: 38, mobile: { pos: [620, 130, 330], fov: 44 } },
        // Over the campus's east side above the roofs, coming in on the arrival's line of sight from the east-south-east
        // (the sign right of the teaser all the way): over the buildings south-east of the turning circle (OSM ways
        // 111662179 and 111662183: the straight line in ran through them) clear of their roofs, then down past the
        // nearer one's north-west front onto the road. Never inside a building below its roof (traceShot).
        { at: 123, pos: [200, 46, 100], target: memRel(10, 66, 10), fov: 38, mobile: { pos: [200, 52, 100], fov: 44 } },
        { at: 131, pos: [70, 21, 30], target: [-40, 14, -14], fov: 38, mobile: { pos: [70, 22, 30], fov: 44 } },
        { at: 135, pos: [25, 14.5, 8.5], target: [-66, 11, -28], fov: 38, mobile: { pos: [25, 15, 8.5], fov: 44 } },
        { at: 138.4, pos: [9, 3.6, 2], target: [-81, 8, -34], fov: 38, mobile: { pos: [9, 3.9, 2], fov: 44 } },
        // Arrival: on the road at eye level, the sign right of the teaser (below it on phones), the tower beyond.
        { at: 140, fit: memArrival(false), fov: 38, mobile: { fit: memArrival(true), fov: 40 } },
      ],
      // Night over the campus: the fog thins to the distance only.
      fog: [
        [0, 0.0016],
        [39, 0.0003],
        [140, 0.0006],
      ],
      clearance: 1.7,
    },
    dwell: {
      // The walk to the detour, the library station's detour, then the walk at its own pace table (MEM_AFTER).
      length: MEM_DWELL_LENGTH,
      // The walk (landmarks/memorial.ts walks it at eye level, exactly, from memEyeSigma; these keys follow it). Held on
      // the sign under the teaser, a slow drift forward; then on along the walk, the detour to the study's window.
      shots: [
        { at: MEM_CLEAR, from: { key: 'prev', along: 1.2 }, fov: 38, mobile: { from: { key: 'prev', along: 1.2 }, fov: 40 } },
        // (Round 3's pacing: the walk-as-was key at 70 and the detour's key at 80 now stand at 49 and 55; the walk's keys
        // after the rejoin at the same places along it as before, by the after-table: 20, 46, 68, … → 13.5, 31, 45.5, ….)
        memWalkKeyAsWas(49, 70),
        ...[55, MEM_DETOUR.study, MEM_DETOUR.studyDone, (MEM_DETOUR.studyDone + MEM_REJOIN) / 2, MEM_REJOIN, ...[13.5, 31, 45.5, 60, 72.7, 85.3, 98, 107, 116].map((v) => MEM_REJOIN + v), MEM_CAIR_VH.dep, MEM_CAIR_VH.dep + MEM_CAIR_VH.T * 0.5, MEM_CAIR_VH.door, MEM_CAIR_VH.seated, MEM_CAIR_VH.done, MEM_CAIR_VH.end].map(memWalkKey),
      ],
      fog: [
        [0, 0.0006],
        [MEM_DWELL_LENGTH, 0.0006],
      ],
      marks: { teaser: { at: 0, hold: 20 } },
      // Named points of the walk (memorial.ts): the walk starts; the library's corner; the foot of the steps (the pause
      // looking up at the tower); the top; the arch; the University Centre's door. Step 2's beats hang on these.
      // The library station (memorial.ts STUDY, route stations below): you at a desk through the lit window. The eye
      // leaves the walkway for it (MEM_DETOUR), stops 3.1 m from the glass facing it and stands still for the moment
      // (study → studyDone, the same on phones: the lamp, then the courses one by one), then pulls back out onto the
      // walkway (studyDone → spin); after it the walk runs at its own pace table (MEM_AFTER). Every moment here is
      // scrubbed by scroll.
      // The tower (station 'grad'): the clock's hands spin from `spin` (back on the walkway), slowly, then faster; at the
      // pause at the foot of the steps the gaze lifts to the clock and the shield, and graduation plays (grad →
      // gradDone: the hands freeze, the face flares warm, the shield glows, the tower floodlit, the hands ease back to
      // the real time).
      cues: {
        walk: MEM_CLEAR,
        study: MEM_DETOUR.study,
        lamp: MEM_DETOUR.lamp,
        courses: MEM_DETOUR.courses,
        studyDone: MEM_DETOUR.studyDone,
        spin: MEM_REJOIN,
        corner: MEM_REJOIN + MEM_AFTER.corner,
        foot: MEM_REJOIN + MEM_AFTER.foot,
        // (MAY 2025, the last of the clock's dates: MEM_DATES; graduation scrubbed by scroll over MEM_GRAD_VH, on the
        // climb up the steps.)
        grad: MEM_REJOIN + (MEM_DATES.n - 1) * MEM_DATES.step,
        gradDone: MEM_REJOIN + (MEM_DATES.n - 1) * MEM_DATES.step + MEM_GRAD_VH,
        top: MEM_REJOIN + MEM_AFTER.top,
        // The AWS banner on the plaza's lamp past the arch (memorial.ts BANNER) lights up: seen through the arch from
        // the top of the steps, as the walk crosses to it (desktop and phones: measured).
        aws: MEM_REJOIN + MEM_AFTER.top + 4,
        awsDone: MEM_REJOIN + MEM_AFTER.top + 16,
        arch: MEM_REJOIN + MEM_AFTER.arch,
        // The CAIR station (MEM_CAIR): past the arch the walk goes on through the University Centre's door
        // (`cairDoor`) into its hall and sits down at a desk (`seated`): first person at the laptop, the label from
        // `cair`, the notifications on its screen from `notes` (MEM_TOASTS) to `cairDone`; then the lean back to the
        // dwell's end, and the end move rises up the light well.
        cairDepart: MEM_CAIR_VH.dep,
        cairDoor: Math.round(MEM_CAIR_VH.door * 10) / 10,
        cair: MEM_CAIR_VH.cair,
        seated: MEM_CAIR_VH.seated,
        notes: MEM_CAIR_VH.seated + MEM_CAIR.notes,
        cairDone: MEM_CAIR_VH.done,
        leanEnd: MEM_CAIR_VH.end,
      },
      clearance: 1.2,
    },
    stations: [
      { id: 'study', content: 'bsc-memorial', which: 'start', seq: 'courses', cues: { desktop: ['study', 'studyDone'], phone: ['study', 'studyDone'] } },
      { id: 'grad', content: 'bsc-memorial', which: 'end', seq: 'terms', cues: { desktop: ['grad', 'gradDone'], phone: ['grad', 'gradDone'] } },
      { id: 'aws', content: 'aws-solutions-architect', which: 'start', untagged: true, cues: { desktop: ['aws', 'awsDone'], phone: ['aws', 'awsDone'] } },
      { id: 'cair', content: 'cair-memorial', which: 'start', seq: 'toasts', cues: { desktop: ['cair', 'cairDone'], phone: ['cair', 'cairDone'] } },
    ],
    // The University Centre's hall and its light well (CAIR): a custom interior the walk enters (approved, 2026-12-13);
    // the building check leaves the camera inside them out.
    interior: STOPS_MEM_INTERIOR(),
    land: 0,
    panel: MEM_PANEL,
  },
  {
    kind: 'moment',
    id: 'night-sky',
    name: 'The night sky',
    // (Memorial's anchor: the rise out of the light well is measured from it, and the sky has no landmark of its own.)
    place: { ...MEMORIAL_PLACE, source: 'The sky over Memorial University’s campus (no landmark; the anchor is Memorial’s)' },
    content: { kind: 'project', slug: 'satellite-launch-visualizations' },
    // (Review 2026-12-14: the globe is not the project; say so where the project opens.)
    panelNote: 'The globe here is a new take on the same history, drawn from the GCAT catalogue. The project itself is the Jupyter dashboard in the video below.',
    status: 'built',
    landmark: 'night-sky',
    // From the CAIR desk, leaning back: up the University Centre's light well (an open shaft, MEM_CAIR.well), straight
    // up through its middle (the keys on one vertical, so the spline never swings towards its walls), the gaze tipped
    // up ~55° (the rim and the sky over the city, not the black zenith); out over the roof (Memorial's end move as
    // approved at fca3315, its first 40 vh unchanged). Then the rise (NIGHT_SKY): up over the campus, turning east-
    // south-east over the city's lights, into the cloud's base (`cloud`) and through it; inside it (`swap`) the orbit
    // scene takes over (landmarks/night-sky.ts) and these keys only carry the world's camera on up, unseen.
    approach: {
      length: 40 + NIGHT_SKY.rise,
      shots: [
        ...[
          [10, 5],
          [20, 12.5],
          [30, MEM_UC_ROOF - MEMORIAL.plazaY + 1],
          [40, MEM_UC_ROOF - MEMORIAL.plazaY + 10],
        ].map(([at, y]): Shot => {
          const [x, z] = MEM_CAIR_AT.lean;
          const [fx, fz] = MEM_CAIR_AT.face;
          return { at: at!, pos: memRel(x, MEMORIAL.plazaY + y!, z), target: memRel(x + fx * 2, MEMORIAL.plazaY + y! + 2.8, z + fz * 2), fov: 50, mobile: { fov: 56 } };
        }),
        // (Straight up the light well's vertical: the rise never moves away from the anchor, only up.)
        // (Looking down ~18° over the city before the cloud: the horizon, where the terrain's edge meets the sea, stays
        // up under the cloud's ceiling and the haze.)
        { at: 49, pos: nightUp(230), target: [1500, -420, 900], fov: 48, mobile: { fov: 54 } },
        { at: 56.5, pos: nightUp(520), target: [2600, -560, 1500], fov: 48, mobile: { fov: 54 } },
        { at: NIGHT_SKY.cues.swap, pos: nightUp(1050), target: [3800, -300, 1900], fov: 50, mobile: { fov: 54 } },
        { at: 40 + NIGHT_SKY.rise, pos: nightUp(2400), target: [5200, 1400, 2400], fov: 50, mobile: { fov: 54 } },
      ],
      fog: [
        [0, 0.0006],
        [40, 0.00028],
        [56.5, 0.00032],
      ],
      // (Over the hall's floor while leaning back from the CAIR desk; the keys after it stand far higher than any clearance.)
      clearance: 1.2,
      cues: NIGHT_SKY.cues,
    },
    interior: STOPS_MEM_INTERIOR(),
    // The globe (landmarks/night-sky.ts, its own camera): held while step 2's years will run. The world's keys stand on,
    // unseen, over the cloud.
    pass: {
      length: NIGHT_SKY.pass,
      shots: [{ at: NIGHT_SKY.pass, pos: nightUp(2600), target: [5400, 1500, 2500], fov: 50, mobile: { fov: 54 } }],
      marks: { teaser: { at: 0, hold: 14 } },
    },
    land: 0,
    panel: {
      desktop: { pos: nightUp(2600), target: [5400, 1500, 2500], fov: 50 },
      mobile: { pos: nightUp(2600), target: [5400, 1500, 2500], fov: 54 },
    },
  },
  {
    kind: 'stop',
    number: 6,
    id: 'contact',
    name: 'Cabot Tower',
    place: CABOT_TOWER,
    content: { kind: 'contact' },
    status: 'built',
    landmark: 'transmit',
    // (The night sky's descent at dawn is this stop's approach, as it was the temporary end's; then the rise.)
    approach: {
      length: NIGHT_SKY.descent + TRANSMIT.rise,
      shots: [
        // (Unseen while the orbit scene is on. A key just past the pass's end, still on the night sky's circle round its
        // anchor (110.8 m) but 2.5 m round it towards here: it turns the spline's tangent at the pass's end along the
        // circle, so the hidden world camera's distance to the night sky never grows over the pass (traceShot). Without it
        // the next key pulled the pass out ~21 m and back. Nothing drawn changes: the path before the swap and from
        // `land` on is the same.)
        { at: 4, pos: [-3929.88, { sea: 2610 }, -291.98], target: [1536.13, { sea: 1563.48 }, 2297.01], fov: 50, mobile: { fov: 54 } },
        // (Unseen while the orbit scene is on: carried on towards the harbour, high, so the city's cells are built there.)
        { at: 12, pos: [-3300, { sea: 2400 }, 900], target: [0, 0, 0], fov: 50, mobile: { fov: 54 } },
        // `land`: in the deck (760–1380 m), facing the tower: the orbit's last key, converted.
        { at: endAt(NIGHT_SKY.down.land), pos: [-2700, { sea: 1050 }, 1000], target: [0, 10, 0], fov: 50, mobile: { fov: 54 } },
        { at: endAt(NIGHT_SKY.down.land) + 5, pos: [-2000, { sea: 600 }, 860], target: [0, 10, 0], fov: 42, mobile: { fov: 48 } },
        { at: endAt(NIGHT_SKY.down.land) + 10, pos: [-1400, { sea: 160 }, 700], target: [-10, 0, 10], fov: 32, mobile: { fov: 38 } },
        // Over the harbour at dawn: the lab's first frame (stop 0, pos [-1150, sea 40, 780]), a little nearer.
        { at: NIGHT_SKY.descent, pos: [-1000, { sea: 55 }, 540], target: [-20, -15, 10], fov: 26, mobile: { fov: 32 } },
        // The rise over the harbour into the view down the Narrows: Signal Hill and the tower on its crest on the left
        // (upper third), its cliffs dropping into the Narrows, the open sea and the horizon beyond its mouth, the
        // Battery's houses at the city's edge; the sun comes up over the sea (TRANSMIT.sun, sky-grade.ts MORNING_BEARING),
        // the morning comes in (TRANSMIT.day). The distance to the tower only falls (1140 m at `rise` → 1042 at the
        // arrival → 997 at the dwell's end). Phones look further down (the tower in their upper third, above the sheet).
        { at: NIGHT_SKY.descent + 17.1, pos: [-960, { sea: 100 }, 570], target: [0, 10, 0], fov: 28, mobile: { fov: 36 } },
        { at: NIGHT_SKY.descent + 34.3, pos: [-890, { sea: 165 }, 605], target: [400, { sea: 20 }, 220], fov: 32, mobile: { target: [400, { sea: -150 }, 120], fov: 42 } },
        { at: NIGHT_SKY.descent + TRANSMIT.rise, pos: [-820, { sea: 220 }, 640], target: [563, { sea: -40 }, 53], fov: 31, mobile: { target: [436, { sea: -70 }, -85], fov: 30 } },
      ],
      fog: [
        [endAt(NIGHT_SKY.down.land), 0.0002],
        [NIGHT_SKY.descent, 0.00022],
        [NIGHT_SKY.descent + TRANSMIT.rise, 0.00005],
      ],
      cues: {
        land: endAt(NIGHT_SKY.down.land),
        clear: endAt(NIGHT_SKY.down.clear),
        rise: NIGHT_SKY.descent,
        transmit: NIGHT_SKY.descent + TRANSMIT.rise,
      },
    },
    dwell: {
      length: TRANSMIT.dwell,
      // The wide shot holds as TRANSMITTING begins, then pushes in (TRANSMIT.push) until the tower is the frame's hero,
      // left of the middle on desktop (the card on the right, the sun and its path between), centred above the sheet on
      // phones; then a slow drift on to the dwell's end.
      shots: [
        { at: TRANSMIT.push[0], pos: [-815, { sea: 219 }, 637], target: [568, { sea: -41 }, 50], fov: 31, mobile: { target: [441, { sea: -71 }, -88], fov: 30 } },
        { at: TRANSMIT.push[1], pos: [-240, { sea: 175 }, 140], target: [678, { sea: 100 }, -214], fov: 17, mobile: { target: [643, { sea: -1 }, -329], fov: 28 } },
        { at: TRANSMIT.dwell, pos: [-222, { sea: 174 }, 130], target: [696, { sea: 99 }, -224], fov: 17, mobile: { target: [661, { sea: -2 }, -339], fov: 28 } },
      ],
      fog: [[TRANSMIT.dwell, 0.00005]],
      cues: { contact: TRANSMIT.contact },
    },
    land: TRANSMIT.contact + 8,
  },
];

/**
 * The temporary end of the built route: none now. Cabot Tower (stop 6) closes it; step B (J4d) turns its end back into
 * the opening frame.
 */
export const END: End | null = null;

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
  /** Total scroll length in vh (the page scrolls through this; the story element is one screen taller, plus the loop's
   * tail). With the loop, its end: the opening frame again. */
  total: number;
  /** The loop (J4d step B, LOOP): its span (absolute vh; `end` = total), the scroll room past it, and its cues (absolute
   * vh: card, tx, unbuild, open, each [from, to] or one vh). null: the route ends at the last entry. */
  loop: LoopSpan | null;
}

export interface LoopSpan {
  start: number;
  end: number;
  tail: number;
  card: readonly [number, number];
  tx: readonly [number, number];
  unbuild: readonly [number, number];
  open: number;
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
    for (const s of seg.shots) {
      if (!s.fit && !s.from && !(s.pos && s.target)) throw new Error(`route: a shot of ${anchor.id} at ${s.at} vh needs pos and target, a fit, or from`);
      shots.push({ ...s, u: base + s.at, anchor, clearance: seg.clearance ?? DEFAULT_CLEARANCE });
    }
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
      u += add(e.approach, e, u, marks);
      const dwellStart = u;
      u += add(e.pass, e, u, marks);
      const land = dwellStart + (e.land ?? (e.approach ? 0 : e.pass.length / 2));
      entries.push({ entry: e, index: entries.length, start, dwellStart, end: u, marks, land, cues });
    }
  }
  // The loop: after Cabot Tower's dwell (the contact stop, the route's last), ending on the opening's first key.
  let loop: LoopSpan | null = null;
  const last = entries.at(-1);
  if (!end && last && last.entry.kind === 'stop' && last.entry.content.kind === 'contact' && entries[0]?.entry.kind === 'stop') {
    const start = u;
    const opening = entries[0].entry.dwell!.shots[0]!;
    shots.push({ ...opening, at: LOOP.length, u: start + LOOP.length, anchor: entries[0].entry, clearance: DEFAULT_CLEARANCE });
    for (const [at, d] of LOOP.fog) fog.push([start + at, d]);
    u += LOOP.length;
    last.end = u;
    const abs = (r: readonly [number, number]) => [start + r[0], start + r[1]] as const;
    loop = { start, end: u, tail: LOOP.tail, card: abs(LOOP.card), tx: abs(LOOP.tx), unbuild: abs(LOOP.unbuild), open: start + LOOP.open };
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
  return { entries, shots, fog, banks, total: u, loop };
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

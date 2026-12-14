import { Color, Vector3, type Material, type Object3D, type ShaderMaterial } from 'three';
import type { Lights } from './effects';
import type { Shared } from '../signal/materials';
import type { Tokens } from '../signal/tokens';

/**
 * The world's light after the night (one place for it, so the stops that change it never fight): the night sky's dawn
 * under the cloud deck (`dawn`, landmarks/night-sky.ts: NIGHT_SKY.down.world) and Cabot Tower's morning (`day`, 0..1, and
 * the sun's elevation `sunEl`, landmarks/transmit.ts). The shared sky colours (the lab's skyColor(): uHaze at the horizon,
 * uFog above it, uInk at the zenith), the wire, the light's direction, the terrain's and every structure's base colour
 * and the water are written from the tokens on every change, so dawn = day = 0 puts every one of them back exactly.
 * Only uniform values change: the lab's files stay as they are.
 *
 * The morning is golden and low (no flat noon): a blue-grey sky overhead going gold only low on the horizon, the sun a
 * few degrees up over the open sea beyond the Narrows (its bearing swings from the dawn's `SUN_BEARING` to
 * `MORNING_BEARING` as the morning comes in, before it clears the horizon), the land neutral, lit warm on the faces
 * turned to the sun and cool on the others (effects.ts withLights: uDaySun, uDaySky).
 */
export const GRADE = {
  dawn: 0,
  day: 0,
  sunEl: 3,
  /** The sun's compass bearing (deg) when something other than the morning's weight sets it (the loop's time-lapse,
   * transmit.ts); NaN: sunBearing(day). */
  bearing: Number.NaN,
  /** The loop (route.ts LOOP, set by transmit.ts): the night falling after the dusk (0..1: the dawn's palette, which
   * carries the dusk, goes; night-sky.ts) and the sky clearing (0..1: the cloud deck goes). 0 outside the loop. */
  night: 0,
  clear: 0,
};

const D2R = Math.PI / 180;
/** The sunrise's compass bearing (deg): the dawn's light and the morning sun. */
export const SUN_BEARING = 118;

/** The morning sun's bearing (deg): rising over the open sea beyond the Narrows, seen from the harbour side. */
export const MORNING_BEARING = 72;
/** The sun's bearing (deg) at the morning's weight `day`. */
export function sunBearing(day: number) {
  const k = day * day * (3 - 2 * day);
  return SUN_BEARING + (MORNING_BEARING - SUN_BEARING) * k;
}

/** The sun's direction at elevation `el` (deg) and bearing `bearing` (world: x east, z south). */
export function sunDir(el: number, out = new Vector3(), bearing = SUN_BEARING) {
  const b = bearing * D2R;
  const e = el * D2R;
  return out.set(Math.sin(b) * Math.cos(e), Math.sin(e), -Math.cos(b) * Math.cos(e)).normalize();
}

const DAWN = {
  haze: new Color(0.42, 0.2, 0.13),
  fog: new Color(0.06, 0.042, 0.045),
};
/** The morning (sRGB hex, read as linear colours by three). */
const DAY = {
  // (Deepened away from the sun so it has contrast, review 2026-12-14; the gold stays on the horizon.)
  ink: new Color('#26395a'),
  fog: new Color('#56687f'),
  haze: new Color('#cf9a5e'),
  wire: new Color('#e6eaee'),
  water: new Color('#1c3148'),
  /** Base colours: × gain, a touch cool (the light terms bring the warmth: withLights's uDaySun and uDaySky). */
  tint: { land: new Color(0.92, 0.95, 1.0), stone: new Color(1.0, 0.97, 0.94) },
  land: 2.3,
  stone: 2.0,
  /** The low sun's light and the sky's fill on the land (× the base). */
  sun: new Color(1.0, 0.66, 0.36).multiplyScalar(2.6),
  sky: new Color(0.32, 0.43, 0.62).multiplyScalar(0.7),
};

interface Bound {
  shared: Shared;
  tokens: Tokens;
  light0: Vector3;
  scene: Object3D | null;
  water: ShaderMaterial | null;
  lights: Lights | null;
  /** Every structure material seen (its uBase as built). */
  bases: Map<ShaderMaterial, Color>;
  last: string;
  scanAt: number;
}
let bound: Bound | null = null;

/** Binds the grade to the scene's shared uniforms (once; the first landmark to call it). `scene`: any object in the scene. */
export function bindGrade(shared: Shared, tokens: Tokens, scene: Object3D | null, water?: ShaderMaterial, lights?: Lights) {
  if (!bound || bound.shared !== shared) {
    bound = { shared, tokens, light0: shared.uLightDir.value.clone(), scene, water: water ?? null, lights: lights ?? null, bases: new Map(), last: '', scanAt: -1 };
  }
  if (lights && !bound.lights) bound.lights = lights;
  if (scene && !bound.scene) bound.scene = scene;
  if (water && !bound.water) bound.water = water;
}

const tmp = new Color();
const sun = new Vector3();

/** Finds the structure materials (the lab's, sharing uLightDir, with a colour uBase) not yet seen. */
function scan(b: Bound) {
  let root = b.scene;
  while (root?.parent) root = root.parent;
  root?.traverse((o) => {
    const m = (o as { material?: Material | Material[] }).material;
    if (!m) return;
    for (const mm of Array.isArray(m) ? m : [m]) {
      const u = (mm as ShaderMaterial).uniforms;
      if (!u || u.uLightDir !== b.shared.uLightDir || !(u.uBase?.value as Color | undefined)?.isColor) continue;
      if (!b.bases.has(mm as ShaderMaterial)) b.bases.set(mm as ShaderMaterial, (u.uBase!.value as Color).clone());
    }
  });
}

/**
 * Writes the grade (call after changing GRADE; cheap when nothing changed). While it is day, new structure materials
 * (a landmark loaded late, the city's) are picked up every half second.
 */
export function applyGrade(time = 0) {
  const b = bound;
  if (!b) return;
  const { dawn, day, sunEl, bearing } = GRADE;
  const key = `${dawn.toFixed(5)}|${day.toFixed(5)}|${sunEl.toFixed(4)}|${bearing.toFixed(3)}`;
  const rescan = day > 0 && (b.scanAt < 0 || time - b.scanAt > 0.5);
  if (key === b.last && !rescan) return;
  const sh = b.shared;
  const t = b.tokens;
  if (rescan) {
    b.scanAt = time;
    const n = b.bases.size;
    scan(b);
    if (key === b.last && b.bases.size === n) return;
  }
  if (day === 0) b.scanAt = -1;
  b.last = key;
  sh.uHaze.value.copy(t.haze).lerp(DAWN.haze, dawn * 0.7).lerp(DAY.haze, day);
  sh.uFog.value.copy(t.fog).lerp(DAWN.fog, dawn * 0.6).lerp(DAY.fog, day);
  sh.uInk.value.copy(t.ink).lerp(DAY.ink, day);
  sh.uWire.value.copy(t.wire).lerp(DAY.wire, day * 0.45);
  sh.uLightDir.value.copy(b.light0).lerp(sunDir(sunEl, sun, Number.isNaN(bearing) ? sunBearing(day) : bearing), dawn).normalize();
  if (b.lights) {
    b.lights.uDaySun.value.copy(DAY.sun).multiplyScalar(day);
    b.lights.uDaySky.value.copy(DAY.sky).multiplyScalar(day);
  }
  for (const [m, base0] of b.bases) {
    const land = base0.equals(t.land);
    const gain = 1 + ((land ? DAY.land : DAY.stone) - 1) * day;
    const tint = land ? DAY.tint.land : DAY.tint.stone;
    tmp.copy(base0).multiplyScalar(gain);
    tmp.r *= 1 + (tint.r - 1) * day;
    tmp.g *= 1 + (tint.g - 1) * day;
    tmp.b *= 1 + (tint.b - 1) * day;
    (m.uniforms.uBase!.value as Color).copy(tmp);
  }
  const w = b.water?.uniforms.uWater?.value as Color | undefined;
  w?.copy(t.water).lerp(DAY.water, day);
}

/** The tokens changed (?accent=, the debug panel): the grade is written again over them. */
export function regrade() {
  if (bound) bound.last = '';
  applyGrade();
}

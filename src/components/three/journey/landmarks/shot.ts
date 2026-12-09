import { MathUtils, Vector3 } from 'three';
import type { Timeline } from '../../../../journey/route';
import type { CameraShot } from './types';

/**
 * The cannon shot that links stop 1 to stop 2: fired from Queen's Battery's hero
 * gun over the Narrows, it comes down in the harbour basin, off the downtown
 * wharves (open water in the NRCan grid, about 120 m off the south shore and
 * 440 m from Harbour Drive). One parabola: straight line in plan, 4·APEX·s·(1−s)
 * of lift.
 *
 * There is only ever one ball. Scrolling past stop 1's `fire` cue sets the gun off
 * (a click on the gun fires it sooner); from then on scroll carries the ball down
 * the arc to stop 2's `splash` cue, and back up it when scrolling back. Fired, the
 * ball clears the muzzle on its own (LEAD_M) and then waits there for scroll, so a
 * reader who stops sees it hang in the smoke. Scroll from `fire` to stop 1's `clear`
 * cue covers only the first CLEAR_M metres (the launch, the gun and its smoke in
 * frame); from there it accelerates. The battery draws the ball and its ribbon; the
 * harbour makes the splash; both hand the camera to flightCamera().
 */
export const SPLASH = new Vector3(-1040, 0, 560);
/** Peak lift above the muzzle–splash line (metres). */
export const APEX = 110;
/** Queen's Battery's hero gun, OSM node 11117330046 (the westernmost, nearest the harbour). */
export const HERO_GUN = [47.5685809, -52.6861911] as const;
/** Metres of arc the ball covers on its own once fired (out of the bore), before it waits for scroll. */
export const LEAD_M = 3.5;
/** Metres of arc scroll covers from `fire` to `clear`. */
export const CLEAR_M = 6;
/** The ball's glow: its size in metres, and its on-screen size limits (CSS px at a 1440 px wide viewport). */
export const BALL_M = 1.1;
export const BALL_PX = [14, 24] as const;

/**
 * The flight's shared state (module state: the battery and harbour chunks share
 * this module). The battery sets the muzzle once built and the lead every frame.
 */
export const flight = {
  /** The hero gun's muzzle (world); an estimate until the battery is built. */
  muzzle: null as Vector3 | null,
  /** The arc's length (metres), from the muzzle. */
  length: 900,
  /** Progress (0..1) at CLEAR_M and LEAD_M metres of arc. */
  sClear: CLEAR_M / 900,
  sLead: LEAD_M / 900,
  /** 0..sLead: how far the fired ball has run on its own. 0 when the gun is not fired. */
  lead: 0,
  /** Scene time (s) of the splash, set by the harbour; -1 above the splash cue. The ribbon fades from it. */
  splashAt: -1,
};

/** Sets the muzzle (the battery, once built) and the arc lengths that depend on it. */
export function setMuzzle(m: Vector3) {
  flight.muzzle = m.clone();
  const a = new Vector3();
  const b = new Vector3();
  let len = 0;
  trajectory(m, 0, a);
  for (let i = 1; i <= 400; i++) {
    trajectory(m, i / 400, b);
    len += a.distanceTo(b);
    a.copy(b);
  }
  flight.length = len;
  flight.sClear = CLEAR_M / len;
  flight.sLead = LEAD_M / len;
}

/** A point on the shot's arc, s = 0 at the muzzle to 1 at the splash. */
export function trajectory(muzzle: Vector3, s: number, out = new Vector3()) {
  return out.copy(muzzle).lerp(SPLASH, s).setY(muzzle.y + (SPLASH.y - muzzle.y) * s + 4 * APEX * s * (1 - s));
}

/** Horizontal distance (metres) from the ball at progress s to the splash: the HUD's RANGE. */
export function rangeAt(muzzle: Vector3, s: number) {
  return Math.hypot(SPLASH.x - muzzle.x, SPLASH.z - muzzle.z) * (1 - MathUtils.clamp(s, 0, 1));
}

export interface FlightSpan {
  fire: number;
  clear: number;
  splash: number;
}

/** The flight's scroll span (absolute vh): stop 1's `fire` and `clear` cues, stop 2's `splash` cue. */
export function flightSpan(t: Timeline): FlightSpan {
  const b = t.entries.find((e) => e.entry.id === 'queens-battery')?.cues;
  const splash = t.entries.find((e) => e.entry.id === 'harbour')?.cues.splash;
  if (b?.fire === undefined || b.clear === undefined || splash === undefined)
    throw new Error('shot: route.ts needs the `fire` and `clear` (stop 1) and `splash` (stop 2) cues');
  if (!(b.fire < b.clear && b.clear < splash)) throw new Error('shot: route.ts cues must run fire < clear < splash');
  return { fire: b.fire, clear: b.clear, splash };
}

/** Cubic Hermite from 0 to 1 with end slopes m0, m1 (monotonic for slopes in [0, 3]). */
const hermite = (k: number, m0: number, m1: number) => {
  const k2 = k * k;
  const k3 = k2 * k;
  return (k3 - 2 * k2 + k) * m0 + (-2 * k3 + 3 * k2) + (k3 - k2) * m1;
};

/**
 * The ball's progress along the arc from scroll alone (0 before `fire`, 1 from
 * `splash`): `fire`→`clear` covers the first CLEAR_M metres at an even pace (the
 * launch); then it accelerates from that same speed (no kink) and runs into the
 * water still moving.
 */
export function scrollProgress(span: FlightSpan, u: number) {
  const sc = flight.sClear;
  if (u <= span.fire) return 0;
  if (u < span.clear) return (sc * (u - span.fire)) / (span.clear - span.fire);
  const k = MathUtils.clamp((u - span.clear) / (span.splash - span.clear), 0, 1);
  const m0 = ((sc / (span.clear - span.fire)) * (span.splash - span.clear)) / (1 - sc);
  return sc + (1 - sc) * hermite(k, Math.min(m0, 3), 0.9);
}

/** The ball's progress: scroll, or its own lead once fired, whichever is further. */
export function progress(span: FlightSpan, u: number) {
  return Math.max(scrollProgress(span, u), flight.lead);
}

/** The vertical field of view the scene really uses (JourneyScene widens it on portrait screens; the lab's rule). */
export function effectiveFov(fov: number, aspect: number) {
  if (aspect >= 1.6) return fov;
  const k = 1.6 / Math.max(aspect, 0.78);
  return MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(fov) / 2) * k));
}

/**
 * The ball's glow diameter on screen (CSS px): BALL_M in perspective, held within
 * BALL_PX (scaled down on narrow screens, to 0.7 at phone widths).
 */
export function ballPx(distance: number, fovEff: number, height: number, width: number) {
  const k = MathUtils.clamp(width / 1440, 0.7, 1);
  const px = (BALL_M * 0.5 * height) / (Math.tan(MathUtils.degToRad(fovEff) / 2) * Math.max(distance, 0.01));
  return MathUtils.clamp(px, BALL_PX[0] * k, BALL_PX[1] * k);
}

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);

/** Where the horizon sits on screen during the flight (NDC y): in the upper third, on any screen. */
const HORIZON_Y = 0.36;
/** Where the ball sits on screen during the flight (NDC y): just below centre, rising to centre for the impact. */
const ballY = (s: number) => MathUtils.lerp(-0.12, -0.01, smooth(0.65, 1, s));

const _h = new Vector3();
const _side = new Vector3();
const _b = new Vector3();
const _d0 = new Vector3();
const _d1 = new Vector3();
const _v = new Vector3();
const UP = new Vector3(0, 1, 0);

/** Metres the impact pose sits behind the harbour's arrival, on its line of sight (the glide from the splash is forward). */
export const IMPACT_LEAD = 30;
/** Smooth minimum of a and b (width k): never above either, non-decreasing in each. */
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
const _e = new Vector3();

/** The impact position in plan: IMPACT_LEAD metres behind the arrival, on its horizontal line of sight. */
export function impactPlan(end: CameraShot, out = new Vector3()) {
  _e.copy(end.target).sub(end.pos).setY(0).normalize();
  return out.copy(end.pos).addScaledVector(_e, -IMPACT_LEAD);
}

/** The camera's position and field of view at progress s, before the distance guard and the aim. Returns the launch blend. */
function chasePose(muzzle: Vector3, s: number, start: CameraShot, end: CameraShot, aspect: number, cam: CameraShot) {
  const portrait = aspect < 0.9;
  const h = _h.copy(SPLASH).sub(muzzle).setY(0);
  const D = h.length();
  h.divideScalar(D);
  // Points north of the flight line (the line runs west-south-west).
  _side.set(-h.z, 0, h.x);
  const sm = s * flight.length;
  const ball = trajectory(muzzle, s, _b);

  // The start pose in the shot's frame: along-track, sideways, height.
  _d0.copy(start.pos).sub(muzzle);
  const a0 = _d0.dot(h);
  const l0 = _d0.dot(_side);
  const y0 = start.pos.y;
  // The impact pose (J3d): behind the harbour's telephoto arrival, on its line of sight.
  impactPlan(end, _d1).sub(muzzle);
  const aE = _d1.dot(h);
  const lE = _d1.dot(_side);

  // The chase: close behind just after the launch, then a steady chase distance, until it reaches the impact
  // pose's along-track place, where it eases to a stop (a smooth minimum: a only ever grows) and the ball flies on
  // away from it, held by the long lens. Sideways it moves over to the impact pose as it nears that place.
  const back = MathUtils.lerp(10, portrait ? 56 : 46, smooth(0, 0.09, s));
  const aC = s * D - back;
  const lat = -(portrait ? 20 : 16) * smooth(0, 0.09, s);
  const near = smooth(-260, 0, aC - aE);
  // Launch blend: eased over the first 24 m of arc (the gun and smoke in frame until about 9 m).
  const w = smooth(0, 24, sm);
  const a = MathUtils.lerp(a0, Math.max(a0, smin(aC, aE, 120)), w);
  const l = MathUtils.lerp(l0, MathUtils.lerp(lat, lE, near), w);
  cam.pos.copy(muzzle).addScaledVector(h, a).addScaledVector(_side, l);
  cam.fov = MathUtils.lerp(start.fov, MathUtils.lerp(portrait ? 52 : 48, end.fov, near), w);
  const fovEff = MathUtils.degToRad(effectiveFov(cam.fov, aspect));
  // Height: the ball held at ballY(s), with the view pitched to put the horizon at HORIZON_Y.
  const plan = Math.hypot(ball.x - cam.pos.x, ball.z - cam.pos.z);
  const below = Math.atan(HORIZON_Y * Math.tan(fovEff / 2)) + Math.atan(-ballY(s) * Math.tan(fovEff / 2));
  const yC = ball.y + Math.max(2.5, plan * Math.tan(below));
  cam.pos.y = MathUtils.lerp(y0, yC, w);
  return w;
}

/**
 * The distance guard: per start pose and framing, the running minimum of the chase's
 * distance to the splash over s (sampled once). The camera is pulled onto it, so its
 * distance to the splash never grows however the chase is tuned (sub-metre in practice).
 */
const GUARD_N = 600;
const guards = new WeakMap<CameraShot, Map<string, Float32Array>>();
function guardOf(muzzle: Vector3, start: CameraShot, end: CameraShot, aspect: number) {
  let byAspect = guards.get(start);
  if (!byAspect) guards.set(start, (byAspect = new Map()));
  const v = (p: Vector3) => `${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`;
  const key = `${aspect.toFixed(2)}|${v(muzzle)}|${flight.length.toFixed(1)}|${v(end.pos)}|${v(end.target)}|${end.fov.toFixed(2)}`;
  let g = byAspect.get(key);
  if (!g) {
    g = new Float32Array(GUARD_N + 1);
    const tmp = { pos: new Vector3(), target: new Vector3(), fov: 46 };
    let min = Infinity;
    for (let i = 0; i <= GUARD_N; i++) {
      chasePose(muzzle, i / GUARD_N, start, end, aspect, tmp);
      min = Math.min(min, tmp.pos.distanceTo(SPLASH));
      g[i] = min;
    }
    byAspect.set(key, g);
  }
  return g;
}

/**
 * The camera from the firing to the splash, a function of the ball's progress s
 * alone (so of scroll, and of the ball's short own lead).
 *
 * Launch (the first few CLEAR_M): from the route's three-quarter pose at the gun
 * (`start`), it eases forward, inwards and up to just behind and above the ball,
 * slowly enough that the gun and its smoke stay in frame as the ball clears the
 * muzzle. It aims at the ball from the first frame the ball exists.
 *
 * Chase: it trails the ball in plan (`back` metres behind along the flight line,
 * a little to the south of it so the ribbon reads) at a height that holds the ball just below the
 * centre of the frame with the horizon in the upper third (HORIZON_Y), until it reaches the
 * impact pose (`end`, the harbour's telephoto arrival, IMPACT_LEAD metres back on its line of
 * sight): there it eases to a stop and narrows to the arrival's lens, and the ball flies on away
 * from it into the basin, coming down in front of the ships and downtown.
 *
 * Its along-track coordinate never decreases and every term is a function of s; the
 * guard above then makes its distance to the splash non-increasing by construction
 * (checked by journey.traceShot()).
 */
export function flightCamera(muzzle: Vector3, s: number, start: CameraShot, end: CameraShot, aspect: number, cam: CameraShot) {
  const w = chasePose(muzzle, s, start, end, aspect, cam);
  // The guard: onto the running minimum (linear between samples, so also non-increasing).
  const g = guardOf(muzzle, start, end, aspect);
  const x = MathUtils.clamp(s, 0, 1) * GUARD_N;
  const i = Math.min(GUARD_N - 1, Math.floor(x));
  const rMax = MathUtils.lerp(g[i]!, g[i + 1]!, x - i);
  _v.copy(cam.pos).sub(SPLASH);
  const r = _v.length();
  if (r > rMax) cam.pos.copy(SPLASH).addScaledVector(_v, rMax / r);

  const sm = s * flight.length;
  const ball = trajectory(muzzle, s, _b);
  const fovEff = MathUtils.degToRad(effectiveFov(cam.fov, aspect));
  // Aim: on the ball from the first frame it exists (the start pose's direction until then),
  // pitched so it sits at ballY(s) once the chase has the camera.
  _d1.copy(ball).sub(cam.pos);
  const dist = Math.max(1, _d1.length());
  _d1.divideScalar(dist);
  const right = _v.crossVectors(_d1, UP).normalize();
  _d1.applyAxisAngle(right, w * Math.atan(-ballY(s) * Math.tan(fovEff / 2)));
  _d0.copy(start.target).sub(start.pos).normalize();
  _d0.lerp(_d1, smooth(0, 0.4, sm)).normalize();
  cam.target.copy(cam.pos).addScaledVector(_d0, Math.max(30, dist));
}

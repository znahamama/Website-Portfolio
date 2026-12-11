import { MathUtils } from 'three';
import { journey } from '../../../journey/state';
import type { LandmarkFrame } from './types';

/**
 * A stop's scroll-driven sequence of beats (the port's pipeline, Jellybean Row's JobDone): beat k runs from cue k to
 * cue k + 1 (route.ts), so scroll alone gives a phase 0..BEATS. What shows (`p`) follows it with a real-time minimum
 * per beat (`minS`, seconds); scrolled back, it eases back to the scroll's phase (a replay from scroll).
 *  - Scrolled past `rush` (or out of the dwell) before it has caught up, the rest plays within `catchUp` seconds.
 *  - Parked `park` seconds in the dwell, the beat in view plays from its start up to the scroll's point in it, holds,
 *    fades, rewinds under the fade and plays again.
 *  - Jumped into the dwell (?p=, the map), it starts from the beat in view, not from the first.
 * The camera waits for it: cameraU() is the journey position whose camera matches what shows, so a stop's rig never
 * leaves a beat before it has played (and catches up smoothly once it has).
 */
export interface BeatOptions {
  /** For errors. */
  name: string;
  /** The beats' cues in route.ts, in order; the last closes the last beat. */
  cues: readonly string[];
  /** Seconds each beat takes at least. */
  minS: readonly number[];
  /** From this cue (default: the dwell's end) the rest plays within `catchUp`. */
  rush?: string;
  catchUp?: number;
  /**
   * In a catch-up, the last beat still takes this long (s): the beats before it play within `catchUp`, then the last
   * one plays visibly (the port's API: the arm lifts, the beam passes, the arm settles). Default: none.
   */
  finale?: number;
  /** The parked loop (default on). Off: a parked reader sees the beat in view play once and hold (George Street). */
  loop?: boolean;
  /** Parked on the last beat, hold its end instead of replaying it (Memorial: the constellation is the hand-off). */
  holdLast?: boolean;
  park?: number;
  loopHold?: number;
  loopFade?: number;
}

export function createBeats(o: BeatOptions) {
  const BEATS = o.cues.length - 1;
  const CATCH_UP = o.catchUp ?? 0.5;
  const PARK = o.park ?? 2.5;
  const LOOP_HOLD = o.loopHold ?? 2.2;
  const LOOP_FADE = o.loopFade ?? 0.7;
  const st = {
    /** The visible phase, 0..BEATS (beat index + progress within it). */
    p: 0,
    still: 0,
    lastU: -1,
    /** Parked loop: on; the beat it replays; where it stops; its hold timer; the fade (1 shown, 0 gone). */
    loop: false,
    beat: 0,
    end: 0,
    hold: 0,
    fade: 1,
    rush: 0,
    /** The camera's journey position (cameraU), -1 before the first frame. */
    cam: -1,
  };

  const cue = (f: LandmarkFrame, k: string) => {
    const x = f.entry.cues[k];
    if (x === undefined) throw new Error(`${o.name}: route.ts has no cue '${k}'`);
    return x;
  };
  /** The phase scroll alone gives at journey position u (0..BEATS). */
  const scrollPhase = (f: LandmarkFrame, u = f.u) => {
    for (let k = 0; k < BEATS; k++) {
      const a = cue(f, o.cues[k]!);
      const b = cue(f, o.cues[k + 1]!);
      if (u < b) return k + MathUtils.clamp((u - a) / (b - a), 0, 1);
    }
    return BEATS;
  };
  /** The journey position where scroll gives phase p (Infinity once every beat has played). */
  const uOfPhase = (f: LandmarkFrame, p: number) => {
    if (p >= BEATS) return Infinity;
    const k = Math.max(0, Math.floor(p));
    return MathUtils.lerp(cue(f, o.cues[k]!), cue(f, o.cues[k + 1]!), MathUtils.clamp(p - k, 0, 1));
  };
  const step = (k: number, dt: number) => dt / o.minS[Math.min(BEATS - 1, Math.max(0, k))]!;

  /** Advances the visible phase for this frame. Reduced motion: every beat played once the dwell has begun. */
  const update = (f: LandmarkFrame) => {
    const e = f.entry;
    const S = scrollPhase(f);
    const jumped = st.lastU >= 0 && Math.abs(f.u - st.lastU) > 60;
    const moved = st.lastU < 0 || Math.abs(f.u - st.lastU) > 0.02;
    st.lastU = f.u;
    st.still = moved ? 0 : st.still + f.dt;
    const rushFrom = o.rush ? cue(f, o.rush) : e.end;
    const leaving = f.u >= e.dwellStart && journey.u >= rushFrom;
    const inDwell = f.u >= e.dwellStart && f.u < e.end && !leaving;
    if (f.reduced) {
      st.p = f.u >= e.dwellStart ? BEATS : 0;
      st.loop = false;
      st.fade = 1;
    } else if (f.u < cue(f, o.cues[0]!)) {
      st.p = 0;
      st.loop = false;
      st.fade = 1;
      st.rush = 0;
    } else if (!inDwell) {
      const last = o.finale ? BEATS - 1 : BEATS;
      if (st.rush === 0) st.rush = Math.max(1 / Math.min(...o.minS), (last - st.p) / CATCH_UP);
      st.loop = false;
      st.fade = 1;
      // (Past the last beat with no finale there is nothing left to play: it holds. Never 1 / undefined: a NaN phase
      // would stay until the reader scrolled back above the first cue, and put George Street's people at NaN.)
      const rate = st.p < last ? st.rush : o.finale ? 1 / o.finale : 0;
      st.p = Math.min(BEATS, st.p + rate * f.dt);
    } else {
      st.rush = 0;
      if (jumped && S > st.p) st.p = Math.floor(S);
      if (o.loop !== false && !st.loop && st.still > PARK && Math.abs(st.p - S) < 0.05 && !(o.holdLast && S >= BEATS - 1)) {
        st.loop = true;
        st.hold = 0;
        st.beat = Math.min(BEATS - 1, Math.floor(S));
        st.end = S;
      }
      if (st.loop && moved) st.loop = false;
      if (st.loop) {
        const k = st.beat;
        if (st.hold <= 0 && st.p < st.end) st.p = Math.min(st.end, st.p + step(k, f.dt));
        else {
          st.hold += f.dt;
          if (st.hold > LOOP_HOLD) {
            st.fade = Math.max(0, st.fade - f.dt / LOOP_FADE);
            if (st.fade <= 0) st.p = Math.max(k, st.p - f.dt / LOOP_FADE);
            if (st.fade <= 0 && st.p <= k) st.hold = 0;
          }
        }
        if (st.hold <= 0 && st.fade < 1) st.fade = Math.min(1, st.fade + f.dt / LOOP_FADE);
      } else {
        st.fade = Math.min(1, st.fade + f.dt / 0.3);
        if (S >= st.p) st.p = Math.min(S, st.p + step(Math.floor(st.p), f.dt));
        else st.p = st.p - (st.p - S) * (1 - Math.exp(-f.dt * 10));
      }
    }
    return st;
  };

  /**
   * The journey position the camera should be at: the scroll's, unless what shows is behind it (a real-time minimum,
   * a catch-up), then where scroll would show it. From held to free it closes the gap within about half a second.
   * Only for the live frame (traces and other samples get the scroll's: the sequence fully caught up).
   */
  const cameraU = (f: LandmarkFrame) => {
    if (!f.live || f.reduced) return (st.cam = f.u);
    const S = scrollPhase(f);
    const held = !st.loop && st.p < S - 1e-4 && uOfPhase(f, st.p) < f.u;
    const target = held ? uOfPhase(f, st.p) : f.u;
    // Held, it follows what shows exactly (in a catch-up too, so the action stays in frame); released, it eases on.
    const gap = target - st.cam;
    if (held || st.cam < 0 || gap <= 1.5) st.cam = target;
    else st.cam += gap * (1 - Math.exp(-f.dt * 7));
    return st.cam;
  };

  return { BEATS, st, cue, scrollPhase, uOfPhase, update, cameraU };
}

import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';
import { toLocal, type Built, type Fit, type FitFraming, type Framing, type Relative, type Timeline, type TimelineShot, type Vec3 } from '../../../journey/route';
import { effectiveFov } from './landmarks/shot';

/**
 * The camera path: one centripetal Catmull-Rom spline through every shot of the
 * route (position and target), sampled per segment with the lab's settle easing,
 * so the camera eases into each shot and holds through a dwell. Shots are relative
 * to their entry's anchor (its place, at its raw ground height), resolved here once
 * the heightfield is known. Portrait screens use each shot's `mobile` framing.
 */
export interface Anchor {
  x: number;
  z: number;
  /** Raw ground height at the anchor (the lab's `g`). */
  ground: number;
}

export function anchorOf(e: Built, groundAt: (x: number, z: number) => number): Anchor {
  const { x, z } = toLocal(e.place.lat, e.place.lon);
  return { x, z, ground: groundAt(x, z) };
}

export function resolve(v: Vec3, a: Anchor, out = new Vector3()) {
  const y = v[1];
  return out.set(a.x + v[0], typeof y === 'number' ? a.ground + y : y.sea, a.z + v[2]);
}

/** Piecewise lookup over [u, value] stops, smoothstep between them (the lab's `track`). */
export function track(stops: readonly (readonly [number, number])[], u: number) {
  if (!stops.length) return 0;
  if (u <= stops[0]![0]) return stops[0]![1];
  for (let i = 1; i < stops.length; i++) {
    const [u1, v1] = stops[i]!;
    const [u0, v0] = stops[i - 1]!;
    if (u <= u1) return MathUtils.lerp(v0, v1, MathUtils.smoothstep(u, u0, u1));
  }
  return stops[stops.length - 1]![1];
}

/** A screen rectangle in CSS px (viewport, y down). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The viewport the path is solved for: its size and, per stop, the safe area a `fit` frames its subject in. */
export interface View {
  width: number;
  height: number;
  safe(entryId: string, region: Fit['region']): Rect;
}

const UP = new Vector3(0, 1, 0);

/**
 * Frames a subject: with the view direction fixed (`look`, unit), the camera position that puts every point inside
 * `safe` (CSS px) as large as possible. In the camera's own axes each point's screen x is
 * (p·r − c_r) / ((p·f − c_f) tan_x), so "inside the rect" is linear in the camera position c: for a given distance
 * c_f the feasible c_r and c_u are intervals, which only widen as the camera backs off. A bisection finds the
 * closest c_f with both non-empty; the tight axis fills the rect, the other is centred in it (or held as near
 * `prefer` as it allows). `back` then moves the
 * camera back along the ray through the rect's centre (the subject shrinks about that centre, staying inside).
 * `fov` is the vertical field of view actually rendered (after the portrait widening).
 */
export function frameSubject(points: readonly Vector3[], safe: Rect, o: { look: Vector3; fov: number; width: number; height: number; back?: number; prefer?: Vector3 }) {
  const f = o.look.clone().normalize();
  const r = new Vector3().crossVectors(f, UP).normalize();
  const u = new Vector3().crossVectors(r, f);
  const ty = Math.tan(MathUtils.degToRad(o.fov) / 2);
  const tx = (ty * o.width) / o.height;
  // A degenerate area (a layout mid-change) still frames something: at least a tenth of the screen about its centre.
  const cx = (safe.x0 + safe.x1) / 2;
  const cy = (safe.y0 + safe.y1) / 2;
  const hw = Math.max((safe.x1 - safe.x0) / 2, o.width / 20);
  const hh = Math.max((safe.y1 - safe.y0) / 2, o.height / 20);
  const X0 = ((cx - hw) / o.width) * 2 - 1;
  const X1 = ((cx + hw) / o.width) * 2 - 1;
  const Y0 = 1 - ((cy + hh) / o.height) * 2;
  const Y1 = 1 - ((cy - hh) / o.height) * 2;
  const P = points.map((p) => [p.dot(r), p.dot(u), p.dot(f)] as const);
  const zMin = Math.min(...P.map((p) => p[2]));
  const bounds = (cf: number) => {
    let lr = -Infinity;
    let hr = Infinity;
    let lu = -Infinity;
    let hu = Infinity;
    for (const [pr, pu, pf] of P) {
      const z = pf - cf;
      lr = Math.max(lr, pr - X1 * tx * z);
      hr = Math.min(hr, pr - X0 * tx * z);
      lu = Math.max(lu, pu - Y1 * ty * z);
      hu = Math.min(hu, pu - Y0 * ty * z);
    }
    return { lr, hr, lu, hu, ok: lr <= hr && lu <= hu };
  };
  let far = zMin - 1e5;
  let near = zMin - 2;
  for (let i = 0; i < 80; i++) {
    const mid = (far + near) / 2;
    if (bounds(mid).ok) far = mid;
    else near = mid;
  }
  const b = bounds(far);
  // Across the free axis: centred, or as near the preferred position as the area allows.
  const pick = (lo: number, hi: number, want: number | undefined) => (want === undefined ? (lo + hi) / 2 : MathUtils.clamp(want, lo, hi));
  const pos = new Vector3()
    .addScaledVector(r, pick(b.lr, b.hr, o.prefer?.dot(r)))
    .addScaledVector(u, pick(b.lu, b.hu, o.prefer?.dot(u)))
    .addScaledVector(f, far);
  const depth = P.reduce((s, p) => s + p[2], 0) / P.length - far;
  if (o.back) {
    const ray = f.clone().addScaledVector(r, ((X0 + X1) / 2) * tx).addScaledVector(u, ((Y0 + Y1) / 2) * ty).normalize();
    pos.addScaledVector(ray, -o.back);
  }
  return { pos, target: pos.clone().addScaledVector(f, depth + (o.back ?? 0)) };
}

/** A fit's view direction (unit). */
export function lookOf(fit: Fit) {
  const p = MathUtils.degToRad(fit.pitch);
  const h = Math.hypot(fit.look[0], fit.look[1]);
  return new Vector3((fit.look[0] / h) * Math.cos(p), Math.sin(p), (fit.look[1] / h) * Math.cos(p));
}

/** The inverse of the scene's portrait widening (effectiveFov): the key's field of view for a rendered one. */
function nominalFov(eff: number, aspect: number) {
  if (aspect >= 1.6) return eff;
  const k = 1.6 / Math.max(aspect, 0.78);
  return MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(eff) / 2) / k));
}

/** A fit, solved for this viewport (see frameSubject): the pose and the key's field of view. */
export function solveFit(fit: Fit, fov: number, a: Anchor, view: View, entryId: string) {
  const aspect = view.width / view.height;
  const pad = fit.pad ?? [0, 0, 0, 0];
  const safe = view.safe(entryId, fit.region);
  const rect = { x0: safe.x0 + pad[3], y0: safe.y0 + pad[0], x1: safe.x1 - pad[1], y1: safe.y1 - pad[2] };
  if (fit.area) {
    // A place on screen for the subject (fractions of the viewport), inside the region's safe area.
    const [ax0, ay0, ax1, ay1] = fit.area;
    rect.x0 = Math.max(rect.x0, ax0 * view.width);
    rect.y0 = Math.max(rect.y0, ay0 * view.height);
    rect.x1 = Math.min(rect.x1, ax1 * view.width);
    rect.y1 = Math.min(rect.y1, ay1 * view.height);
  }
  const points = fit.subject.map((v) => resolve(v, a));
  const look = lookOf(fit);
  const prefer = fit.prefer && resolve(fit.prefer, a);
  const solve = (eff: number, back = fit.back ?? 0) => frameSubject(points, rect, { look, fov: eff, width: view.width, height: view.height, back, prefer });
  let eff = effectiveFov(fov, aspect);
  let shot = solve(eff);
  if (fit.reach) {
    const o = resolve(fit.reach.from, a);
    const reach = (p: Vector3) => Math.hypot(p.x - o.x, p.z - o.z);
    const { min, max } = fit.reach;
    if (reach(shot.pos) > max) {
      // Too far: another lens. The distance isn't monotone in it (a narrower lens can frame a low band from nearer;
      // a wider one from higher and further), so step out from the key's own, both ways, to the first that fits.
      const base = eff;
      for (let k = 1; k <= 100; k++) {
        const cand = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
        if (cand < 20 || cand > 75) continue;
        const c = solve(cand);
        if (reach(c.pos) <= max) {
          eff = cand;
          shot = c;
          break;
        }
      }
    }
    if (reach(shot.pos) < min) {
      // Too near: back off along the ray through the safe area's centre (the subject shrinks inside it).
      let lo = 0;
      let hi = 3000;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (reach(solve(eff, (fit.back ?? 0) + mid).pos) < min) lo = mid;
        else hi = mid;
      }
      shot = solve(eff, (fit.back ?? 0) + hi);
    }
  }
  return { ...shot, fov: nominalFov(eff, aspect) };
}

/** A key's framing: fixed, or fitted to this viewport (null: placed from a neighbour, see createCamera). */
function framing(s: TimelineShot, portrait: boolean, a: Anchor, view: View) {
  const m = portrait ? s.mobile : undefined;
  const fov = m?.fov ?? s.fov;
  const own = m?.pos || m?.fit || m?.from;
  const fit = m?.fit ?? (own ? undefined : s.fit);
  const from = m?.from ?? (own ? undefined : s.from);
  if (from) return { from, pos: new Vector3(), target: new Vector3(), fov };
  if (fit) return solveFit(fit, fov, a, view, s.anchor.id);
  return { pos: resolve(m?.pos ?? s.pos!, a), target: resolve(m?.target ?? s.target!, a), fov };
}

export function createCamera(t: Timeline, anchors: Map<string, Anchor>, portrait: boolean, view: View) {
  const keys = t.shots.map((s) => ({ u: s.u, clearance: s.clearance, from: undefined as Relative | undefined, ...framing(s, portrait, anchors.get(s.anchor.id)!, view) }));
  // Keys on a neighbour's line of sight: `prev` ones in order, then `next` ones back from the end (so chains resolve).
  const place = (k: (typeof keys)[number], ref: (typeof keys)[number] | undefined) => {
    if (!ref || ref.from) throw new Error(`camera: the key at ${k.u} vh has no resolved ${k.from!.key} key to sit behind`);
    const h = ref.target.clone().sub(ref.pos).setY(0).normalize();
    k.pos.copy(ref.pos).addScaledVector(h, k.from!.along);
    k.target.copy(ref.target).addScaledVector(h, k.from!.along);
    k.from = undefined;
  };
  for (let i = 0; i < keys.length; i++) if (keys[i]!.from?.key === 'prev') place(keys[i]!, keys[i - 1]);
  for (let i = keys.length - 1; i >= 0; i--) if (keys[i]!.from?.key === 'next') place(keys[i]!, keys[i + 1]);
  const pos = new CatmullRomCurve3(keys.map((k) => k.pos), false, 'centripetal');
  const tgt = new CatmullRomCurve3(keys.map((k) => k.target), false, 'centripetal');
  const n = keys.length - 1;
  return {
    keys,
    /** Ground clearance at the last sampled position (the lower of the two keys around it). */
    clearance: keys[0]?.clearance ?? 6,
    /** Camera at journey position u (vh). Returns the field of view. */
    sample(u: number, outPos: Vector3, outTarget: Vector3, groundAt: (x: number, z: number) => number): number {
      if (n < 1) {
        this.clearance = keys[0]!.clearance;
        outPos.copy(keys[0]!.pos);
        outTarget.copy(keys[0]!.target);
        return keys[0]!.fov;
      }
      u = MathUtils.clamp(u, keys[0]!.u, keys[n]!.u);
      let i = 0;
      while (i < n - 1 && u > keys[i + 1]!.u) i++;
      const a = keys[i]!;
      const b = keys[i + 1]!;
      const tt = MathUtils.clamp((u - a.u) / (b.u - a.u), 0, 1);
      const e = MathUtils.lerp(tt, tt * tt * (3 - 2 * tt), 0.65);
      const p = (i + e) / n;
      pos.getPoint(p, outPos);
      tgt.getPoint(p, outTarget);
      // Never inside the hill.
      this.clearance = Math.min(a.clearance, b.clearance);
      const floor = groundAt(outPos.x, outPos.z) + this.clearance;
      if (outPos.y < floor) outPos.y = floor;
      return MathUtils.lerp(a.fov, b.fov, e);
    },
  };
}

/** A panel framing (no `at`), resolved against its anchor (a fit, for this viewport). */
export function resolveShot(s: Framing | FitFraming, a: Anchor, view: View, entryId: string) {
  if ('fit' in s) {
    const { pos, target, fov } = solveFit(s.fit, s.fov, a, view, entryId);
    return { pos, target, fov };
  }
  return { pos: resolve(s.pos, a), target: resolve(s.target, a), fov: s.fov };
}

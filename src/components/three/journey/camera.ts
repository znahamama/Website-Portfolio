import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';
import { toLocal, type Built, type Shot, type Timeline, type Vec3 } from '../../../journey/route';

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

export function createCamera(t: Timeline, anchors: Map<string, Anchor>, portrait: boolean) {
  const keys = t.shots.map((s) => {
    const a = anchors.get(s.anchor.id)!;
    const m = portrait ? s.mobile : undefined;
    return {
      u: s.u,
      pos: resolve(m?.pos ?? s.pos, a),
      target: resolve(m?.target ?? s.target, a),
      fov: m?.fov ?? s.fov,
      clearance: s.clearance,
    };
  });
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

/** A panel framing (no `at`), resolved against its anchor. */
export function resolveShot(s: Omit<Shot, 'at' | 'mobile'>, a: Anchor) {
  return { pos: resolve(s.pos, a), target: resolve(s.target, a), fov: s.fov };
}

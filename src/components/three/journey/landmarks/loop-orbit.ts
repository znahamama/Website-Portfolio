import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';

/**
 * The loop's orbit (J4d step B, route.ts LOOP): one smooth flight round Cabot Tower from the contact view to the
 * opening's first frame. Pure maths (three's vectors and curves only), so it can be checked on its own.
 *
 * The path: a centripetal Catmull-Rom through the start, the waypoints (bearing, distance and height round the tower)
 * and a point `approach` metres back along the opening's own line of travel, then the opening's position; walked by arc
 * length with a cubic Hermite pace from the start's speed to the opening's (so the camera carries straight on through
 * the wrap). The view: towards the tower, leaned towards the way the camera travels by just what keeps the angle between
 * them under `lean` (so every step is forward along the view), eased from the start's exact view over the first stretch
 * and onto the opening's exact view over the last. The lens eases from the start's to the opening's.
 */
export interface OrbitPose {
  pos: Vector3;
  target: Vector3;
  fov: number;
}

export interface OrbitSpec {
  /** [compass bearing from the tower (deg), distance (m), height over the sea (m)]. */
  waypoints: readonly (readonly [number, number, number])[];
  /** Metres of the opening's own line flown straight before its first frame. */
  approach: number;
  /** The most the view may turn away from the travel (deg). */
  lean: number;
  /** The loop's length (vh). */
  length: number;
}

const D2R = Math.PI / 180;
const UP = new Vector3(0, 1, 0);

/** Unit vector a turned towards unit vector b by the fraction k of the angle between them (a slerp). */
function turn(a: Vector3, b: Vector3, k: number, out: Vector3) {
  const d = MathUtils.clamp(a.dot(b), -1, 1);
  const w = Math.acos(d);
  if (w < 1e-6) return out.copy(a);
  const s = Math.sin(w);
  return out.copy(a).multiplyScalar(Math.sin((1 - k) * w) / s).addScaledVector(b, Math.sin(k * w) / s).normalize();
}

/** Signed horizontal angle (rad) from a to b, about +y. */
function yawFrom(a: Vector3, b: Vector3) {
  return Math.atan2(a.z * b.x - a.x * b.z, a.x * b.x + a.z * b.z);
}

/**
 * start: the camera where the loop begins; end: the opening frame; endVel: the opening's velocity (m per vh) as its
 * first move leaves it; startVel: the start's (m per vh); tower: the point the orbit looks round (the tower's top).
 */
export function createLoopOrbit(spec: OrbitSpec, start: OrbitPose, end: OrbitPose, startVel: Vector3, endVel: Vector3, tower: Vector3) {
  // (The approach line level, at the opening's height: the opening's own climb is slight.)
  const endDir = endVel.clone().setY(0).normalize();
  const pts = [
    start.pos.clone(),
    ...spec.waypoints.map(([b, r, y]) => new Vector3(tower.x + r * Math.sin(b * D2R), y, tower.z - r * Math.cos(b * D2R))),
    end.pos.clone().addScaledVector(endDir, -spec.approach),
    end.pos.clone(),
  ];
  const curve = new CatmullRomCurve3(pts, false, 'centripetal');
  curve.arcLengthDivisions = 4000;
  const L = curve.getLength();
  // The pace: metres along the path at t = vh / length, a cubic Hermite with the start's and the opening's speeds.
  const m0 = startVel.length() * spec.length;
  const m1 = endVel.length() * spec.length;
  const along = (t: number) => {
    const t2 = t * t;
    const t3 = t2 * t;
    return (3 * t2 - 2 * t3) * L + (t3 - 2 * t2 + t) * m0 + (t3 - t2) * m1;
  };
  const startView = start.target.clone().sub(start.pos).normalize();
  const endView = end.target.clone().sub(end.pos).normalize();
  const startD = start.target.distanceTo(start.pos);
  const endD = end.target.distanceTo(end.pos);
  const lean = spec.lean * D2R;
  const p = new Vector3();
  const v = new Vector3();
  const c = new Vector3();
  const h = new Vector3();
  const vh = new Vector3();
  const view = new Vector3();
  const tmp = new Vector3();

  /** The pose at t (0..1 through the loop). */
  const at = (t: number, out: OrbitPose) => {
    t = MathUtils.clamp(t, 0, 1);
    const s = MathUtils.clamp(along(t) / L, 0, 1);
    curve.getPointAt(s, p);
    curve.getTangentAt(s, v);
    // Towards the tower, leaned (about +y) towards the travel until the two are at most `lean` apart.
    c.copy(tower).sub(p);
    const dist = c.length();
    c.normalize();
    h.set(c.x, 0, c.z).normalize();
    vh.set(v.x, 0, v.z).normalize();
    const gamma = yawFrom(h, vh);
    // (A smooth max of 0 and |γ| − lean: no corner where the lean begins.)
    const over = Math.abs(gamma) - lean;
    const soft = 0.12;
    const beta = Math.sign(gamma) * (over > 0 ? over + soft * Math.log1p(Math.exp(-over / soft)) : soft * Math.log1p(Math.exp(over / soft)));
    tmp.copy(h).applyAxisAngle(UP, beta);
    const pitch = Math.asin(MathUtils.clamp(c.y, -1, 1));
    view.copy(tmp).multiplyScalar(Math.cos(pitch)).addScaledVector(UP, Math.sin(pitch)).normalize();
    // Onto the start's and the opening's exact views at the ends.
    const ks = 1 - MathUtils.smootherstep(t, 0, 0.12);
    const ke = MathUtils.smootherstep(t, 0.86, 1);
    if (ks > 0) turn(view, startView, ks, view);
    if (ke > 0) turn(view, endView, ke, view);
    const d = MathUtils.lerp(MathUtils.lerp(dist, startD, ks), endD, ke);
    out.pos.copy(p);
    out.target.copy(p).addScaledVector(view, d);
    out.fov = MathUtils.lerp(start.fov, end.fov, MathUtils.smootherstep(t, 0, 0.55));
    if (t >= 1) {
      out.pos.copy(end.pos);
      out.target.copy(end.target);
      out.fov = end.fov;
    }
    return out;
  };
  return { at, length: L, points: pts };
}

import { BufferAttribute, BufferGeometry, Matrix4, ShapeUtils, Vector2, Vector3 } from 'three';

/**
 * A small mesh builder for landmarks, in the lab's tower style
 * (src/components/three/signal/tower.ts): non-indexed triangles with a
 * barycentric attribute for the single-pass wireframe (hidden edges get a
 * component of 1 on both their vertices, so quad diagonals never draw), and a
 * per-vertex `shade` (monochrome tone × shade), with sky occlusion baked at grade.
 */
export class Builder {
  pos: number[] = [];
  bary: number[] = [];
  shade: number[] = [];
  /** Current transform for added vertices. */
  matrix = new Matrix4();
  /** Height of the ground (local y) for the baked occlusion. */
  ground = 0;
  /**
   * Window data (the city layer only): set `walls` to an index to tag what follows with it.
   * Per vertex: `wall` = metres along the wall, metres above its base, the wall's length, its
   * height (0 on roofs and anything that is not a wall), and `building` = the index.
   */
  walls: number | null = null;
  wall: number[] = [];
  /** The `wall` value of faces that are not walls (roofs: zeros; a landmark may tag its own, e.g. trim). */
  wallFill: [number, number, number, number] = [0, 0, 0, 0];
  building: number[] = [];
  private wallUV: [number, number, number, number][] | null = null;

  private p(v: Vector3) {
    return v.clone().applyMatrix4(this.matrix);
  }

  tri(a: Vector3, b: Vector3, c: Vector3, shade: number, eAB = true, eBC = true, eCA = true) {
    const hA = eBC ? 0 : 1;
    const hB = eCA ? 0 : 1;
    const hC = eAB ? 0 : 1;
    const [A, B, C] = [this.p(a), this.p(b), this.p(c)];
    this.pos.push(A.x, A.y, A.z, B.x, B.y, B.z, C.x, C.y, C.z);
    this.bary.push(1, hB, hC, hA, 1, hC, hA, hB, 1);
    for (const v of [A, B, C]) this.shade.push(shade * (1 - 0.22 * Math.exp(-Math.max(0, v.y - this.ground) / 1.2)));
    if (this.walls !== null) {
      for (let k = 0; k < 3; k++) {
        const w = this.wallUV?.[k];
        this.wall.push(...(w ?? this.wallFill));
        this.building.push(this.walls);
      }
    }
  }

  /** Quad a-b-c-d (in order around its edge); the a–c diagonal is hidden. */
  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, shade: number) {
    this.tri(a, b, c, shade, true, true, false);
    this.tri(a, c, d, shade, false, true, true);
  }

  /** Axis-aligned box in the current frame: centre x/z, y from y0 to y1, size sx × sz. */
  box(x: number, z: number, y0: number, y1: number, sx: number, sz: number, shade: number, bottom = false) {
    const hx = sx / 2;
    const hz = sz / 2;
    const v = (dx: number, y: number, dz: number) => new Vector3(x + dx * hx, y, z + dz * hz);
    const s = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    for (let k = 0; k < 4; k++) {
      const [ax, az] = s[k]!;
      const [bx, bz] = s[(k + 1) % 4]!;
      this.quad(v(ax, y0, az), v(bx, y0, bz), v(bx, y1, bz), v(ax, y1, az), shade);
    }
    this.quad(v(-1, y1, -1), v(-1, y1, 1), v(1, y1, 1), v(1, y1, -1), shade);
    if (bottom) this.quad(v(-1, y0, -1), v(1, y0, -1), v(1, y0, 1), v(-1, y0, 1), shade);
  }

  /** A vertical prism from a closed footprint ring (x, z), y0 → y1, with a top cap (fan, inner edges hidden). */
  prism(ring: [number, number][], y0: number, y1: number, shade: number, cap = true) {
    const n = ring.length;
    for (let k = 0; k < n; k++) {
      const [ax, az] = ring[k]!;
      const [bx, bz] = ring[(k + 1) % n]!;
      this.quad(new Vector3(ax, y0, az), new Vector3(bx, y0, bz), new Vector3(bx, y1, bz), new Vector3(ax, y1, az), shade);
    }
    if (cap) {
      const c = ring.reduce((s, [x, z]) => [s[0] + x / n, s[1] + z / n], [0, 0]);
      for (let k = 0; k < n; k++) {
        const [ax, az] = ring[k]!;
        const [bx, bz] = ring[(k + 1) % n]!;
        this.tri(new Vector3(c[0], y1, c[1]), new Vector3(bx, y1, bz), new Vector3(ax, y1, az), shade, false, true, false);
      }
    }
  }

  /**
   * A footprint (any simple ring, x/z in the current frame, either winding) extruded
   * from y0 to y1: one wall quad per edge, and a flat roof triangulated with
   * ShapeUtils (concave outlines are fine; only the outline draws as wire).
   */
  footprint(ring: [number, number][], y0: number, y1: number, shade: number, roof = true, wallBase = y0) {
    const n = ring.length;
    for (let k = 0; k < n; k++) {
      const [ax, az] = ring[k]!;
      const [bx, bz] = ring[(k + 1) % n]!;
      const a = new Vector3(ax, y0, az);
      const b = new Vector3(bx, y0, bz);
      const c = new Vector3(bx, y1, bz);
      const d = new Vector3(ax, y1, az);
      if (this.walls !== null) {
        // Wall coordinates for the windows: along from a, up from the wall's base (the ground).
        const len = Math.hypot(bx - ax, bz - az);
        const h = y1 - wallBase;
        const uv = (u: number, y: number): [number, number, number, number] => [u, y - wallBase, len, h];
        this.wallUV = [uv(0, y0), uv(len, y0), uv(len, y1)];
        this.tri(a, b, c, shade, true, true, false);
        this.wallUV = [uv(0, y0), uv(len, y1), uv(0, y1)];
        this.tri(a, c, d, shade, false, true, true);
        this.wallUV = null;
      } else this.quad(a, b, c, d, shade);
    }
    if (!roof) return;
    const tris = ShapeUtils.triangulateShape(ring.map(([x, z]) => new Vector2(x, z)), []);
    const isEdge = (i: number, j: number) => Math.abs(i - j) === 1 || Math.abs(i - j) === n - 1;
    const v = (i: number) => new Vector3(ring[i]![0], y1, ring[i]![1]);
    for (const [a, b, c] of tris) this.tri(v(a!), v(b!), v(c!), shade, isEdge(a!, b!), isEdge(b!, c!), isEdge(c!, a!));
  }

  /** Quad a-b-c-d with each outer edge drawn or not (the a–c diagonal never draws). */
  quadE(a: Vector3, b: Vector3, c: Vector3, d: Vector3, shade: number, eAB: boolean, eBC: boolean, eCD: boolean, eDA: boolean) {
    this.tri(a, b, c, shade, eAB, eBC, false);
    this.tri(a, c, d, shade, false, eCD, eDA);
  }

  /**
   * A lathe along +x: profile points [x, radius], `seg` sides, closed with fan caps.
   * By default every ring and generatrix draws as wire. `edges` limits the wire to
   * feature rings (by profile index) and every `gen`-th generatrix, so a smooth,
   * finely divided profile reads as crisp edges rather than a dense mesh.
   */
  lathe(profile: [number, number][], seg: number, shade: number, edges?: { ring: (i: number) => boolean; gen: number }) {
    const ring = (x: number, r: number) =>
      Array.from({ length: seg }, (_, k) => {
        const a = (k / seg) * Math.PI * 2;
        return new Vector3(x, Math.sin(a) * r, Math.cos(a) * r);
      });
    const rings = profile.map(([x, r]) => ring(x, r));
    const rOn = (i: number) => (edges ? edges.ring(i) : true);
    const gOn = (k: number) => (edges ? edges.gen > 0 && k % edges.gen === 0 : true);
    for (let i = 0; i < rings.length - 1; i++) {
      const A = rings[i]!;
      const B = rings[i + 1]!;
      for (let k = 0; k < seg; k++) {
        const k1 = (k + 1) % seg;
        this.quadE(A[k]!, B[k]!, B[k1]!, A[k1]!, shade, gOn(k), rOn(i + 1), gOn(k1), rOn(i));
      }
    }
    const cap = (R: Vector3[], x: number, flip: boolean) => {
      const c = new Vector3(x, 0, 0);
      for (let k = 0; k < seg; k++) {
        const k1 = (k + 1) % seg;
        if (flip) this.tri(c, R[k1]!, R[k]!, shade, false, true, false);
        else this.tri(c, R[k]!, R[k1]!, shade, false, true, false);
      }
    };
    cap(rings[0]!, profile[0]![0], false);
    cap(rings[rings.length - 1]!, profile[profile.length - 1]![0], true);
  }

  /** A flat polygon (x, y in the current frame, any simple shape) extruded along z from z0 to z1. */
  extrude(poly: [number, number][], z0: number, z1: number, shade: number) {
    const n = poly.length;
    for (let k = 0; k < n; k++) {
      const [ax, ay] = poly[k]!;
      const [bx, by] = poly[(k + 1) % n]!;
      this.quad(new Vector3(ax, ay, z0), new Vector3(bx, by, z0), new Vector3(bx, by, z1), new Vector3(ax, ay, z1), shade);
    }
    const tris = ShapeUtils.triangulateShape(poly.map(([x, y]) => new Vector2(x, y)), []);
    const isEdge = (i: number, j: number) => Math.abs(i - j) === 1 || Math.abs(i - j) === n - 1;
    for (const [a, b, c] of tris) {
      for (const z of [z0, z1]) {
        const v = (i: number) => new Vector3(poly[i]![0], poly[i]![1], z);
        this.tri(v(a!), v(b!), v(c!), shade, isEdge(a!, b!), isEdge(b!, c!), isEdge(c!, a!));
      }
    }
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('bary', new BufferAttribute(new Float32Array(this.bary), 3));
    g.setAttribute('shade', new BufferAttribute(new Float32Array(this.shade), 1));
    if (this.wall.length) {
      g.setAttribute('wall', new BufferAttribute(new Float32Array(this.wall), 4));
      g.setAttribute('building', new BufferAttribute(new Float32Array(this.building), 1));
    }
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

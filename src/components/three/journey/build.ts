import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';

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
   * A lathe along +x: profile points [x, radius], `seg` sides. Rings and
   * generatrices draw; quad diagonals don't. Closed with fan caps at both ends.
   */
  lathe(profile: [number, number][], seg: number, shade: number) {
    const ring = (x: number, r: number) =>
      Array.from({ length: seg }, (_, k) => {
        const a = (k / seg) * Math.PI * 2;
        return new Vector3(x, Math.sin(a) * r, Math.cos(a) * r);
      });
    const rings = profile.map(([x, r]) => ring(x, r));
    for (let i = 0; i < rings.length - 1; i++) {
      const A = rings[i]!;
      const B = rings[i + 1]!;
      for (let k = 0; k < seg; k++) {
        const k1 = (k + 1) % seg;
        this.quad(A[k]!, B[k]!, B[k1]!, A[k1]!, shade);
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

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('bary', new BufferAttribute(new Float32Array(this.bary), 3));
    g.setAttribute('shade', new BufferAttribute(new Float32Array(this.shade), 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

import { BoxGeometry, BufferAttribute, BufferGeometry, Color, EdgesGeometry, Group, LineSegments, Matrix4, Mesh, Object3D, ShaderMaterial, Vector3 } from 'three';
import type { Shared } from '../../signal/materials';

/**
 * Your hands at the keyboard, first person (Memorial's CAIR desk): low-poly, drawn as "you" is (you.ts: a dark fill,
 * fine edges, a warm rim), lit pale by the laptop's screen in front of them. Each hand is a forearm, a palm, four
 * fingers of two joints and a thumb; the CPU poses them (one matrix per part) and the fingers tap at the keys (time
 * based: ambient; still under reduced motion). Local frame: the keyboard's middle on the desk, +x right, +y up, +z
 * towards the screen (so +x is the left). Two draws: fills, edges.
 */

type Part = { name: string; parent: string | null; size: [number, number, number]; at: [number, number, number]; off: [number, number, number] };

const FINGERS = [
  // x across the palm's front edge, length of the two joints, a phase for its taps.
  { x: -0.03, l: [0.038, 0.03] },
  { x: -0.01, l: [0.044, 0.033] },
  { x: 0.01, l: [0.042, 0.032] },
  { x: 0.03, l: [0.034, 0.026] },
] as const;

function handParts(side: 'L' | 'R'): Part[] {
  // (Facing +z with +y up, +x is the left: the left hand on +x, its thumb towards −x.)
  const s = side === 'L' ? 1 : -1;
  const p = (n: string) => `${n}${side}`;
  const out: Part[] = [
    // The wrist is the hand's pivot; the forearm runs back from it, the palm forward.
    { name: p('wrist'), parent: null, size: [0, 0, 0], at: [0, 0, 0], off: [0, 0, 0] },
    { name: p('fore'), parent: p('wrist'), size: [0.062, 0.05, 0.3], at: [0, 0, 0], off: [0, -0.004, -0.15] },
    { name: p('palm'), parent: p('wrist'), size: [0.075, 0.022, 0.08], at: [0, 0, 0.005], off: [0, 0, 0.04] },
    { name: p('thumb0'), parent: p('palm'), size: [0.02, 0.019, 0.04], at: [-s * 0.04, -0.004, 0.02], off: [0, 0, 0.02] },
    { name: p('thumb1'), parent: p('thumb0'), size: [0.017, 0.016, 0.028], at: [0, 0, 0.04], off: [0, 0, 0.014] },
  ];
  FINGERS.forEach((f, i) => {
    out.push({ name: p(`f${i}a`), parent: p('palm'), size: [0.016, 0.016, f.l[0]], at: [s * f.x * 1.15, 0, 0.08], off: [0, 0, f.l[0] / 2] });
    out.push({ name: p(`f${i}b`), parent: p(`f${i}a`), size: [0.0145, 0.014, f.l[1]], at: [0, 0, f.l[0]], off: [0, 0, f.l[1] / 2] });
  });
  return out;
}
const PARTS: Part[] = [...handParts('L'), ...handParts('R')];
const N = PARTS.length;

function build(lines: boolean) {
  const pos: number[] = [];
  const nrm: number[] = [];
  const part: number[] = [];
  PARTS.forEach((p, i) => {
    if (p.size[0] === 0) return;
    const box = new BoxGeometry(...p.size).translate(...p.off);
    const g = lines ? new EdgesGeometry(box) : box.toNonIndexed();
    const a = g.getAttribute('position');
    const n = lines ? null : g.getAttribute('normal');
    for (let k = 0; k < a.count; k++) {
      pos.push(a.getX(k), a.getY(k), a.getZ(k));
      if (n) nrm.push(n.getX(k), n.getY(k), n.getZ(k));
      part.push(i);
    }
    box.dispose();
    g.dispose();
  });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  if (!lines) geo.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  geo.setAttribute('aPart', new BufferAttribute(new Float32Array(part), 1));
  geo.computeBoundingSphere();
  return geo;
}

const VERT = /* glsl */ `
  attribute float aPart;
  uniform mat4 uParts[${N}];
  varying vec3 vWorld;
  varying vec3 vN;
  void main() {
    mat4 m = uParts[int(aPart + 0.5)];
    vec4 w = modelMatrix * m * vec4(position, 1.0);
    vWorld = w.xyz;
    #ifdef FILL
    vN = mat3(modelMatrix) * mat3(m) * normal;
    #else
    vN = vec3(0.0, 1.0, 0.0);
    #endif
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

export function createHands(shared: Shared, warm: Color) {
  const uParts = { value: Array.from({ length: N }, () => new Matrix4()) };
  const uScreen = { value: new Vector3() };
  const uScreenOn = { value: 0 };
  const uWarm = { value: warm };
  const fillMat = new ShaderMaterial({
    defines: { FILL: '' },
    uniforms: { uParts, uScreen, uScreenOn, uWarm, uInk: shared.uInk, uHaze: shared.uHaze },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk, uHaze, uWarm, uScreen;
      uniform float uScreenOn;
      varying vec3 vWorld;
      varying vec3 vN;
      void main() {
        float nl = dot(vN, vN);
        vec3 N = nl > 1e-12 ? vN * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
        vec3 V = normalize(cameraPosition - vWorld);
        float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.6);
        // Dark fill (you.ts), a warm rim from the hall's light, and the screen's pale light on what faces it.
        vec3 col = uInk * 1.3 + uHaze * 0.03 * max(N.y, 0.0);
        col += uWarm * rim * 0.22;
        vec3 toS = uScreen - vWorld;
        float ds = length(toS);
        float fs = clamp(dot(N, toS / max(ds, 1e-3)), 0.0, 1.0);
        col += vec3(0.62, 0.7, 0.86) * uScreenOn * 0.1 * fs / (1.0 + ds * ds * 20.0);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const edgeMat = new ShaderMaterial({
    uniforms: { uParts, uWire: shared.uWire, uWarm },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uWire, uWarm;
      void main() {
        gl_FragColor = vec4(mix(uWire, uWarm, 0.3) * 0.32, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const fill = new Mesh(build(false), fillMat);
  const edges = new LineSegments(build(true), edgeMat);
  fill.frustumCulled = edges.frustumCulled = false;
  const root = new Group();
  root.add(fill, edges);

  const nodes = new Map<string, Object3D>();
  const top = new Object3D();
  for (const p of PARTS) {
    const o = new Object3D();
    o.position.set(...p.at);
    nodes.set(p.name, o);
    (p.parent ? nodes.get(p.parent)! : top).add(o);
  }
  const n = (k: string) => nodes.get(k)!;
  /** A finger's tap: a quick dip now and then (0..1). */
  const tap = (t: number, w: number, ph: number) => Math.max(0, Math.sin(t * w + ph)) ** 10;

  /**
   * Poses the hands: `t` seconds (scene time), `typing` 0..1 (how much the fingers tap), `screen` the screen's middle
   * (world) and how bright it is.
   */
  const update = (t: number, o: { motion: boolean; typing: number; screen: Vector3; screenOn: number }) => {
    uScreen.value.copy(o.screen);
    uScreenOn.value = o.screenOn;
    const tt = o.motion ? t : 0;
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      const w = n(`wrist${side}`);
      // The wrists just over the palm rest, a little apart; the hands turned in a touch, the forearms back and out.
      const drift = o.motion ? Math.sin(tt * 0.9 + s) * 0.004 : 0;
      w.position.set(s * 0.085 + drift, 0.04, -0.035);
      w.rotation.set(0.12, -s * 0.22, 0);
      n(`palm${side}`).rotation.x = 0.16;
      n(`fore${side}`).rotation.set(-0.08, 0, 0);
      n(`thumb0${side}`).rotation.set(0.5, -s * 0.5, s * 0.3);
      n(`thumb1${side}`).rotation.x = 0.4;
      FINGERS.forEach((_, i) => {
        const k = tap(tt, 9 + i * 1.7 + (s < 0 ? 0.9 : 0), i * 2.1 + (s < 0 ? 1.3 : 0)) * o.typing;
        // (Spread a little, curled only lightly: from the eye the fingers read as fingers, reaching for the keys.)
        n(`f${i}a${side}`).rotation.set(0.28 + 0.35 * k, s * (i - 1.5) * 0.06, 0);
        n(`f${i}b${side}`).rotation.x = 0.32 - 0.1 * k;
      });
    }
    top.updateMatrixWorld(true);
    PARTS.forEach((p, i) => uParts.value[i]!.copy(n(p.name).matrixWorld));
  };

  return {
    root,
    update,
    dispose() {
      fill.geometry.dispose();
      edges.geometry.dispose();
      fillMat.dispose();
      edgeMat.dispose();
    },
  };
}

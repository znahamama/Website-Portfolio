import { BoxGeometry, BufferAttribute, BufferGeometry, Color, EdgesGeometry, Group, LineSegments, Matrix4, Mesh, Object3D, ShaderMaterial, Vector3 } from 'three';
import type { Shared } from '../../signal/materials';

/**
 * "You" (Ziad): one recurring low-poly figure, the same wherever it appears (Memorial's library desk; later the
 * University Centre). Drawn as the walkers are (figures.ts: a dark fill, fine edges), but with more parts (head and
 * hair, neck, upper and lower arms, hands, thighs, shins, feet) and a warm rim from the desk lamp beside it. Seated at
 * a desk facing local +z: it types, now and then reads and turns a page of the open book on its left, and breathes.
 * The page (paper, lit by the lamp) is a part of it, so one draw holds the figure and the page.
 *
 * Every part is a box with a part index; each frame the CPU poses a small hierarchy (hips → chest → neck → head;
 * shoulder → upper arm → forearm → hand) and uploads one matrix per part. Normals are the boxes' own (no screen
 * derivatives: NaN-safe). Two draws: fills, edges.
 */

/** Seat height (m): the chair's seat top. The desk's top is DESK_Y; the keyboard sits KEYS_Z in front of the hips. */
export const SEAT_Y = 0.46;
export const DESK_Y = 0.74;

type Part = { name: string; parent: string | null; size: [number, number, number]; at: [number, number, number]; off: [number, number, number]; kind?: number };

// Each part: its box size, its pivot (relative to its parent's pivot) and its box's centre relative to its own pivot.
// kind: 0 skin/cloth (dark), 1 hair (darker), 2 paper (lit).
const PARTS: Part[] = [
  { name: 'hips', parent: null, size: [0.36, 0.16, 0.32], at: [0, SEAT_Y + 0.08, 0], off: [0, 0, 0] },
  { name: 'chest', parent: 'hips', size: [0.42, 0.52, 0.23], at: [0, 0.06, -0.02], off: [0, 0.27, 0] },
  { name: 'neck', parent: 'chest', size: [0.1, 0.1, 0.1], at: [0, 0.54, 0.01], off: [0, 0.04, 0] },
  { name: 'head', parent: 'neck', size: [0.19, 0.23, 0.21], at: [0, 0.08, 0.01], off: [0, 0.11, 0.01] },
  { name: 'hair', parent: 'head', size: [0.205, 0.07, 0.225], at: [0, 0.2, -0.005], off: [0, 0.0, 0], kind: 1 },
  { name: 'hairBack', parent: 'head', size: [0.205, 0.13, 0.05], at: [0, 0.12, -0.1], off: [0, 0, 0], kind: 1 },
  { name: 'thighL', parent: 'hips', size: [0.15, 0.14, 0.46], at: [-0.1, -0.02, 0.02], off: [0, 0, 0.22] },
  { name: 'thighR', parent: 'hips', size: [0.15, 0.14, 0.46], at: [0.1, -0.02, 0.02], off: [0, 0, 0.22] },
  { name: 'shinL', parent: 'thighL', size: [0.12, 0.46, 0.13], at: [0, 0, 0.44], off: [0, -0.22, 0] },
  { name: 'shinR', parent: 'thighR', size: [0.12, 0.46, 0.13], at: [0, 0, 0.44], off: [0, -0.22, 0] },
  { name: 'footL', parent: 'shinL', size: [0.1, 0.07, 0.25], at: [0, -0.44, 0], off: [0, -0.01, 0.07] },
  { name: 'footR', parent: 'shinR', size: [0.1, 0.07, 0.25], at: [0, -0.44, 0], off: [0, -0.01, 0.07] },
  { name: 'upperL', parent: 'chest', size: [0.095, 0.3, 0.1], at: [-0.255, 0.47, 0], off: [0, -0.14, 0] },
  { name: 'upperR', parent: 'chest', size: [0.095, 0.3, 0.1], at: [0.255, 0.47, 0], off: [0, -0.14, 0] },
  { name: 'foreL', parent: 'upperL', size: [0.08, 0.27, 0.085], at: [0, -0.28, 0], off: [0, -0.13, 0] },
  { name: 'foreR', parent: 'upperR', size: [0.08, 0.27, 0.085], at: [0, -0.28, 0], off: [0, -0.13, 0] },
  { name: 'handL', parent: 'foreL', size: [0.08, 0.1, 0.035], at: [0, -0.27, 0], off: [0, -0.05, 0] },
  { name: 'handR', parent: 'foreR', size: [0.08, 0.1, 0.035], at: [0, -0.27, 0], off: [0, -0.05, 0] },
  // The open book's turning page (the book itself is the desk's): hinged on the spine, which runs along local z.
  { name: 'page', parent: null, size: [0.15, 0.004, 0.21], at: [0, 0, 0], off: [0.075, 0, 0], kind: 2 },
];
const N = PARTS.length;

function build(lines: boolean) {
  const pos: number[] = [];
  const nrm: number[] = [];
  const part: number[] = [];
  const kind: number[] = [];
  PARTS.forEach((p, i) => {
    const box = new BoxGeometry(...p.size).translate(...p.off);
    const g = lines ? new EdgesGeometry(box) : box.toNonIndexed();
    const a = g.getAttribute('position');
    const n = lines ? null : g.getAttribute('normal');
    for (let k = 0; k < a.count; k++) {
      pos.push(a.getX(k), a.getY(k), a.getZ(k));
      if (n) nrm.push(n.getX(k), n.getY(k), n.getZ(k));
      part.push(i);
      kind.push(p.kind ?? 0);
    }
    box.dispose();
    g.dispose();
  });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  if (!lines) geo.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  geo.setAttribute('aPart', new BufferAttribute(new Float32Array(part), 1));
  geo.setAttribute('aKind', new BufferAttribute(new Float32Array(kind), 1));
  geo.computeBoundingSphere();
  return geo;
}

const VERT = /* glsl */ `
  attribute float aPart, aKind;
  uniform mat4 uParts[${N}];
  varying vec3 vWorld;
  varying vec3 vN;
  varying float vKind;
  void main() {
    mat4 m = uParts[int(aPart + 0.5)];
    vec4 w = modelMatrix * m * vec4(position, 1.0);
    vWorld = w.xyz;
    #ifdef FILL
    vN = mat3(modelMatrix) * mat3(m) * normal;
    #else
    vN = vec3(0.0, 1.0, 0.0);
    #endif
    vKind = aKind;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

/**
 * The figure. `warm`: the lamp's colour. update() poses it: `t` seconds (scene time; frozen under reduced motion),
 * `lamp` the lamp's world position and how much it is on (0..1). Without a `book` (the University Centre's lobby) it
 * only types, and the page is not drawn.
 */
export function createYou(shared: Shared, warm: Color) {
  const uParts = { value: Array.from({ length: N }, () => new Matrix4()) };
  const uLamp = { value: new Vector3() };
  const uLampOn = { value: 0 };
  /** The laptop's screen (world) and how bright it is: its pale light on the face and hands turned to it. */
  const uScreen = { value: new Vector3() };
  const uScreenOn = { value: 0 };
  const uWarm = { value: warm };
  /** 0 whole .. 1 gone: a screen-door dissolve (the camera passing into your head at the CAIR desk: no inside shows). */
  const uFade = { value: 0 };
  const fillMat = new ShaderMaterial({
    defines: { FILL: '' },
    uniforms: { uParts, uLamp, uLampOn, uScreen, uScreenOn, uWarm, uFade, uInk: shared.uInk, uHaze: shared.uHaze, uWire: shared.uWire },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk, uHaze, uWire, uWarm, uLamp, uScreen;
      uniform float uLampOn, uScreenOn, uFade;
      varying vec3 vWorld;
      varying vec3 vN;
      varying float vKind;
      void main() {
        // (An ordered 4 × 4 dither: at the screen's pixel density it reads as transparency, not as static.)
        if (uFade > 0.0) {
          vec2 b0 = floor(gl_FragCoord.xy);
          vec2 b1 = floor(b0 * 0.5);
          float bay = fract(dot(b1, vec2(0.5, b1.y * 0.75))) * 0.25 + fract(dot(b0, vec2(0.5, b0.y * 0.75)));
          if (bay + 1.0 / 32.0 < uFade) discard;
        }
        float nl = dot(vN, vN);
        vec3 N = nl > 1e-12 ? vN * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 toL = uLamp - vWorld;
        float dl = length(toL);
        vec3 L = toL / max(dl, 1e-3);
        float fall = 1.0 / (1.0 + dl * dl * 1.6);
        float facing = clamp(dot(N, L), 0.0, 1.0);
        float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.6);
        vec3 col;
        if (vKind > 1.5) {
          // The page: paper, lit by the lamp.
          col = vec3(0.86, 0.82, 0.72) * (0.05 + uWarm * (0.15 + 1.4 * facing * fall * uLampOn));
        } else {
          // Dark fill (the walkers'), the lamp's warm light on the side facing it, and a warm rim on the silhouette.
          vec3 base = uInk * (vKind > 0.5 ? 1.1 : 1.6);
          col = base + uHaze * 0.05 * max(N.y, 0.0);
          col += uWarm * (0.03 + 0.16 * uLampOn) * facing * fall * (vKind > 0.5 ? 0.5 : 1.0);
          col += uWarm * rim * (0.1 + 0.45 * uLampOn * (0.35 + 0.65 * facing));
          // The laptop's glow: a pale, cool light on what faces the screen (the face, the hands), falling off fast.
          vec3 toS = uScreen - vWorld;
          float ds = length(toS);
          float fs = clamp(dot(N, toS / max(ds, 1e-3)), 0.0, 1.0);
          // (Only above the shoulders: on the chest it washed the dark fill out.)
          float face = smoothstep(uScreen.y + 0.2, uScreen.y + 0.3, vWorld.y);
          col += vec3(0.62, 0.7, 0.86) * uScreenOn * 0.7 * fs * face / (1.0 + ds * ds * 5.0);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const edgeMat = new ShaderMaterial({
    uniforms: { uParts, uWire: shared.uWire, uWarm, uLampOn, uFade },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uWire, uWarm;
      uniform float uLampOn, uFade;
      varying float vKind;
      void main() {
        // (An ordered 4 × 4 dither: at the screen's pixel density it reads as transparency, not as static.)
        if (uFade > 0.0) {
          vec2 b0 = floor(gl_FragCoord.xy);
          vec2 b1 = floor(b0 * 0.5);
          float bay = fract(dot(b1, vec2(0.5, b1.y * 0.75))) * 0.25 + fract(dot(b0, vec2(0.5, b0.y * 0.75)));
          if (bay + 1.0 / 32.0 < uFade) discard;
        }
        // Fine edges, a little warmer than the walkers' with the lamp on.
        gl_FragColor = vec4(mix(uWire, uWarm, 0.35 * uLampOn) * (vKind > 1.5 ? 0.22 : 0.3), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const fill = new Mesh(build(false), fillMat);
  const edges = new LineSegments(build(true), edgeMat);
  fill.frustumCulled = edges.frustumCulled = false;
  const root = new Group();
  root.add(fill, edges);

  // The pose hierarchy (CPU only; never drawn).
  const nodes = new Map<string, Object3D>();
  const top = new Object3D();
  for (const p of PARTS) {
    const o = new Object3D();
    o.position.set(...p.at);
    nodes.set(p.name, o);
    (p.parent ? nodes.get(p.parent)! : top).add(o);
  }
  const n = (k: string) => nodes.get(k)!;
  // Seated: thighs level, shins down, feet flat; the chest leans in a little.
  n('thighL').rotation.y = 0.06;
  n('thighR').rotation.y = -0.06;

  /**
   * Poses the figure. `book`: the open book's spine (local to the figure: x, y, z) for the reach and the page.
   * Cycle: typing, then reading (head down-left, the left hand on the book) with a page turned midway. `moment`: a
   * station's moment (0..1) instead: typing, then over to the book and a page turned, then back to the keys.
   */
  const update = (t: number, o: { lamp: Vector3; lampOn: number; book: Vector3 | null; motion: boolean; moment?: number; screen?: Vector3; screenOn?: number; fade?: number }) => {
    uFade.value = o.fade ?? 0;
    fill.visible = edges.visible = uFade.value < 0.999;
    uLamp.value.copy(o.lamp);
    uLampOn.value = o.lampOn;
    if (o.screen) uScreen.value.copy(o.screen);
    uScreenOn.value = o.screenOn ?? 0;
    const CYCLE = 11;
    const c = o.motion ? t % CYCLE : 7.2;
    // 0..1 how much it is reading (0: typing).
    // A page turns at 8.1–9.1 s of the cycle, or in a station's moment: typing to 0.38, the book from 0.5, the page over
    // at 0.55–0.85, back to the keys by the end.
    const m = o.moment;
    const own = m !== undefined;
    const read = !o.book ? 0 : own ? smoothstep(0.38, 0.5, m) * (1 - smoothstep(0.9, 1.0, m)) : smoothstep(6.2, 7.0, c) * (1 - smoothstep(10.2, 10.9, c));
    const turn = own ? smoothstep(0.55, 0.85, m) : smoothstep(8.1, 9.1, c);
    const reach = !o.book ? 0 : Math.sin(Math.PI * Math.min(1, Math.max(0, own ? (m - 0.5) / 0.4 : (c - 7.7) / 1.8)));
    const breathe = o.motion ? Math.sin(t * 1.6) * 0.012 : 0;
    // Chest: leaning in to the desk, down a touch more while reading.
    n('chest').rotation.x = 0.16 + 0.08 * read + breathe;
    n('chest').scale.y = 1 + breathe * 0.5;
    // Head: down at the screen, down-left at the book; a small life of its own.
    const nod = o.motion ? Math.sin(t * 0.7) * 0.03 + Math.sin(t * 2.3) * 0.01 : 0;
    // (Typing, the head only a little down: from the window the face reads, lit by the screen.)
    n('neck').rotation.x = 0.02 + 0.3 * read + nod;
    n('head').rotation.x = 0.06 + 0.14 * read;
    n('head').rotation.y = 0.32 * read + (o.motion ? Math.sin(t * 0.37) * 0.05 * (1 - read) : 0);
    // Arms: forearms forward to the keys. The right hand types throughout the typing; the left reaches to the book.
    const tapR = o.motion ? (Math.sin(t * 17.0) * 0.5 + Math.sin(t * 11.3 + 1.0) * 0.5) * 0.06 * (1 - read) : 0;
    const tapL = o.motion ? (Math.sin(t * 15.1 + 2.0) * 0.5 + Math.sin(t * 9.7) * 0.5) * 0.06 * (1 - read) : 0;
    n('upperR').rotation.set(-0.35, 0, 0.12);
    n('foreR').rotation.set(-1.15 + tapR, 0, -0.18);
    n('handR').rotation.x = 0.15 - tapR * 1.5;
    n('upperL').rotation.set(-0.35 - 0.25 * read - 0.2 * reach, 0, -0.12 - 0.22 * read);
    n('foreL').rotation.set(-1.15 + tapL - 0.1 * reach, 0, 0.18 - 0.5 * read - 0.3 * reach);
    n('handL').rotation.x = 0.15 - tapL * 1.5;
    top.updateMatrixWorld(true);
    PARTS.forEach((p, i) => {
      if (p.name === 'page') return;
      uParts.value[i]!.copy(n(p.name).matrixWorld);
    });
    // The page: hinged on the spine, from lying right (0) over to the left (π).
    const pg = n('page');
    pg.position.copy(o.book ?? new Vector3());
    pg.rotation.set(0, 0, Math.PI * turn);
    // (No book: no page.)
    pg.scale.setScalar(o.book ? 1 : 1e-4);
    pg.updateMatrixWorld(true);
    uParts.value[PARTS.findIndex((p) => p.name === 'page')]!.copy(pg.matrixWorld);
  };

  return {
    root,
    update,
    /** The head's middle (world; after update(), with the root's matrix current). */
    head(out: Vector3) {
      root.updateMatrixWorld(true);
      return out.set(0, 0.11, 0.01).applyMatrix4(n('head').matrixWorld).applyMatrix4(root.matrixWorld);
    },
    dispose() {
      fill.geometry.dispose();
      edges.geometry.dispose();
      fillMat.dispose();
      edgeMat.dispose();
    },
  };
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

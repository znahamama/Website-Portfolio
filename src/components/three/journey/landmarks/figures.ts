import { BoxGeometry, BufferAttribute, EdgesGeometry, InstancedBufferAttribute, InstancedBufferGeometry, LineSegments, Mesh, ShaderMaterial, Vector2, type Vector3 } from 'three';
import type { Shared } from '../../signal/materials';

/**
 * People, as George Street draws them (and Memorial University's campus after it, some with backpacks): low-poly silhouettes (boxes), a
 * dark fill and fine edges, legs and arms swinging as they walk; instanced, one draw for the fills and one for the
 * edges. A walker's limbs swing with the distance walked (its phase), so it never slides; a standing one (dim > 0) is
 * darker, its limbs still, and bobs a little (to George Street's beat). No lights of their own.
 */

/** The figure's height (m), its walking bob (m) and its limbs' swing (radians). */
export const FIG_H = 1.76;
export const BOB = 0.035;
const SWING = { leg: 0.42, arm: 0.3 } as const;
/** One step (m): a walker's limbs complete half a swing per step, so its cadence follows the distance walked. */
export const STEP = 0.74;

// [centre x, y, z, size x, y, z, swing (signed, radians), pivot y, backpack (drawn only on figures that carry one)]
const PARTS: number[][] = [
  [-0.11, 0.44, 0, 0.17, 0.88, 0.19, SWING.leg, 0.88],
  [0.11, 0.44, 0, 0.17, 0.88, 0.19, -SWING.leg, 0.88],
  [0, 1.17, 0, 0.44, 0.62, 0.26, 0, 0],
  [0, 1.62, 0.01, 0.22, 0.26, 0.24, 0, 0],
  [-0.28, 1.14, 0, 0.1, 0.58, 0.11, -SWING.arm, 1.43],
  [0.28, 1.14, 0, 0.1, 0.58, 0.11, SWING.arm, 1.43],
  // A backpack (Memorial University's students): on the back (local −z), shoulders to waist.
  [0, 1.13, -0.22, 0.34, 0.46, 0.18, 0, 0, 1],
];

function figure(lines: boolean) {
  const pos: number[] = [];
  const swing: number[] = [];
  const pivot: number[] = [];
  const pack: number[] = [];
  for (const [cx, cy, cz, sx, sy, sz, sw, pv, bp] of PARTS) {
    const box = new BoxGeometry(sx, sy, sz).translate(cx!, cy!, cz!);
    const part = lines ? new EdgesGeometry(box) : box.toNonIndexed();
    const a = part.getAttribute('position');
    for (let k = 0; k < a.count; k++) {
      pos.push(a.getX(k), a.getY(k), a.getZ(k));
      swing.push(sw!);
      pivot.push(pv!);
      pack.push(bp ?? 0);
    }
    box.dispose();
    part.dispose();
  }
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('aSwing', new BufferAttribute(new Float32Array(swing), 1));
  geo.setAttribute('aPivot', new BufferAttribute(new Float32Array(pivot), 1));
  geo.setAttribute('aPack', new BufferAttribute(new Float32Array(pack), 1));
  return geo;
}

const FIG_VERT = /* glsl */ `
  attribute float aSwing, aPivot, aPack;
  attribute vec3 iPos;
  attribute vec3 iRot;
  attribute float iVis, iDim, iPack;
  uniform vec2 uFade;
  varying vec3 vWorld;
  varying float vDim;
  varying float vKeep;
  void main() {
    vDim = iDim;
    // Near the lens (uFade: from, to; metres, horizontal, from the feet): the figure dissolves rather than popping out.
    vKeep = uFade.y > 0.0 ? smoothstep(uFade.x, uFade.y, length(iPos.xz - cameraPosition.xz)) : 1.0;
    vec3 p = position;
    // No backpack: its box collapses into the torso.
    if (aPack > 0.5 && iPack < 0.5) p = vec3(0.0, 1.17, 0.0);
    // Limbs swing about the hip / shoulder (forward is local +z) for a walker; the body bobs twice a stride
    // (the crowd: once a beat, less).
    float walk = 1.0 - step(0.01, iDim);
    float a = sin(iRot.y) * aSwing * walk;
    float yy = p.y - aPivot;
    if (aSwing != 0.0) p = vec3(p.x, aPivot + yy * cos(a) - p.z * sin(a), yy * sin(a) + p.z * cos(a));
    p.y += abs(cos(iRot.y)) * ${BOB.toFixed(3)} * mix(0.55, 1.0, walk);
    // A lean (back against a wall): about the feet.
    float t = iRot.z;
    p = vec3(p.x, p.y * cos(t) - p.z * sin(t), p.y * sin(t) + p.z * cos(t));
    float c = cos(iRot.x);
    float s = sin(iRot.x);
    vec3 w = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) * iVis + iPos;
    vWorld = w;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;

/**
 * `capacity` figures (fills and edges), all hidden until placed. `edge` and `rim`: how strongly their outlines and the
 * rim against what is behind them show (George Street's at eye level by default; a far camera needs more to see them).
 * `fade` [from, to] (m): a figure nearer the camera than `to` dissolves, gone by `from` (a walk passing people).
 */
export function createFigures(shared: Shared, capacity: number, o: { edge?: number; rim?: number; fade?: readonly [number, number] } = {}) {
  // (Off unless asked for: George Street's figures stand where they are.)
  const fade = { value: new Vector2(...(o.fade ?? [0, 0])) };
  const iPos = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const iRot = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const iVis = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  const iDim = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  const iPack = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  const fillGeo = figure(false);
  const edgeGeo = figure(true);
  for (const geo of [fillGeo, edgeGeo]) {
    geo.setAttribute('iPos', iPos);
    geo.setAttribute('iRot', iRot);
    geo.setAttribute('iVis', iVis);
    geo.setAttribute('iDim', iDim);
    geo.setAttribute('iPack', iPack);
    geo.instanceCount = 0;
  }
  const fillMat = new ShaderMaterial({
    uniforms: { uInk: shared.uInk, uWire: shared.uWire, uHaze: shared.uHaze, uLightDir: shared.uLightDir, uRim: { value: o.rim ?? 0.18 }, uFade: fade },
    vertexShader: FIG_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk, uWire, uHaze, uLightDir;
      uniform float uRim;
      varying vec3 vWorld;
      varying float vDim;
      varying float vKeep;
      // A screen-door dissolve (the city's uNear dither): a figure close to the lens thins out, then is gone.
      void dissolve() { if (vKeep < 1.0 && vKeep <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard; }
      void main() {
        dissolve();
        vec3 nc = cross(dFdx(vWorld), dFdy(vWorld));
        float nl = dot(nc, nc);
        // (Guarded: a zero cross product normalizes to NaN; and |N·V| can round past 1: pow of a negative base. effects.ts nanSafe.)
        vec3 N = nl > 1e-24 ? nc * inversesqrt(nl) : vec3(0.0, 1.0, 0.0);
        vec3 V = normalize(cameraPosition - vWorld);
        if (dot(N, V) < 0.0) N = -N;
        // Dark fill, a little light on the shoulders, a fine rim against the street (the crowd: darker still).
        vec3 col = uInk * 1.5 + uHaze * 0.06 * max(dot(N, uLightDir), 0.0);
        col += mix(uHaze, uWire, 0.5) * uRim * pow(1.0 - min(abs(dot(N, V)), 1.0), 3.0) * (1.0 - 0.6 * vDim);
        col *= 1.0 - 0.35 * vDim;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const edgeMat = new ShaderMaterial({
    uniforms: { uWire: shared.uWire, uEdge: { value: o.edge ?? 0.2 }, uFade: fade },
    vertexShader: FIG_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uWire;
      uniform float uEdge;
      varying float vDim;
      varying float vKeep;
      // A screen-door dissolve (the city's uNear dither): a figure close to the lens thins out, then is gone.
      void dissolve() { if (vKeep < 1.0 && vKeep <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard; }
      void main() {
        dissolve();
        gl_FragColor = vec4(uWire * uEdge * (1.0 - 0.6 * vDim), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const fill = new Mesh(fillGeo, fillMat);
  const edges = new LineSegments(edgeGeo, edgeMat);
  for (const m of [fill, edges]) m.frustumCulled = false;
  return {
    fill,
    edges,
    capacity,
    /** Figure k at p (its feet), facing `yaw`, at its stride's phase (radians), its size, a lean and how dim (0 a walker). */
    place(k: number, p: Vector3, yaw: number, phase: number, scale: number, tilt = 0, dim = 0, pack = 0) {
      iPos.setXYZ(k, p.x, p.y, p.z);
      iRot.setXYZ(k, yaw, phase, tilt);
      iVis.setX(k, scale);
      iDim.setX(k, dim);
      iPack.setX(k, pack);
    },
    /** Figure k out of sight. */
    hide(k: number) {
      iPos.setXYZ(k, 0, -1e4, 0);
      iRot.setXYZ(k, 0, 0, 0);
      iVis.setX(k, 0);
      iDim.setX(k, 0);
    },
    /** How many are drawn (the first n), and this frame's placements uploaded. */
    commit(n: number, visible: boolean) {
      fillGeo.instanceCount = edgeGeo.instanceCount = visible ? n : 0;
      iPos.needsUpdate = iRot.needsUpdate = iVis.needsUpdate = iDim.needsUpdate = iPack.needsUpdate = true;
      fill.visible = edges.visible = visible;
    },
    dispose() {
      fillGeo.dispose();
      edgeGeo.dispose();
      fillMat.dispose();
      edgeMat.dispose();
    },
  };
}

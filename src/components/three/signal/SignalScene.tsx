import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from '@react-three/postprocessing';
import { BlendFunction, ToneMappingMode } from 'postprocessing';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Mesh,
  MathUtils,
  PerspectiveCamera,
  PlaneGeometry,
  QuadraticBezierCurve3,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import {
  applyTokens,
  arcMaterial,
  createShared,
  pointsMaterial,
  ringsMaterial,
  skyMaterial,
  structureMaterial,
  waterMaterial,
  windowMaterial,
  type Shared,
} from './materials';
import { createPath, keys } from './path';
import { startScroll } from './scroll';
import { signal } from './state';
import { buildTerrainGeometry, loadHeightfield, type Heightfield, type TerrainMeta } from './terrain';
import { readTokens } from './tokens';
import { buildTower, TOWER_ROTATION_Y } from './tower';

export interface SignalSceneProps {
  terrainUrl: string;
  meta: TerrainMeta;
  reduced: boolean;
  initialP: number | undefined;
  onLoadProgress: (fraction: number) => void;
  onReady: () => void;
}

/** Progress for the reduced-motion still: tower lit, fog thinned, harbour visible. */
const STILL_P = 0.5;
const DPR: [number, number] = [1, 1.5];

export default function SignalScene(props: SignalSceneProps) {
  const { reduced, initialP } = props;
  const [hf, setHf] = useState<Heightfield | null>(null);
  const { terrainUrl, meta, onLoadProgress } = props;

  useEffect(() => {
    let live = true;
    loadHeightfield(terrainUrl, meta, onLoadProgress).then((h) => live && setHf(h));
    return () => {
      live = false;
    };
    // Load once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll drives the camera; under reduced motion the page still scrolls natively,
  // but the scene holds one composed frame.
  useEffect(() => {
    if (reduced) {
      signal.progress = initialP ?? STILL_P;
      signal.snap = true;
      return;
    }
    return startScroll(initialP);
  }, [reduced, initialP]);

  if (!hf) return null;
  return (
    <Canvas
      dpr={DPR}
      flat
      frameloop={reduced ? 'demand' : 'always'}
      gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
      camera={{ near: 1, far: 20000, fov: 38, position: [-560, 30, 470] }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <World hf={hf} reduced={reduced} onReady={props.onReady} />
      <EffectComposer multisampling={4}>
        <Bloom mipmapBlur luminanceThreshold={1} luminanceSmoothing={0.2} intensity={0.85} radius={0.72} levels={6} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        <Vignette offset={0.28} darkness={0.55} />
        <Noise opacity={0.05} blendFunction={BlendFunction.OVERLAY} />
      </EffectComposer>
    </Canvas>
  );
}

const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
const remap = (a: number, b: number, x: number) => MathUtils.clamp((x - a) / (b - a), 0, 1);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
/** Piecewise-linear lookup over [p, value] stops. */
function track(stops: [number, number][], p: number) {
  if (p <= stops[0]![0]) return stops[0]![1];
  for (let i = 1; i < stops.length; i++) {
    const [p1, v1] = stops[i]!;
    const [p0, v0] = stops[i - 1]!;
    if (p <= p1) return MathUtils.lerp(v0, v1, smooth(p0, p1, p));
  }
  return stops[stops.length - 1]![1];
}
const FOG: [number, number][] = [
  [0, 0.0012],
  [0.12, 0.0013],
  [0.2, 0.0011],
  [0.5, 0.00042],
  [0.8, 0.0005],
  [1, 0.00034],
];

function World({ hf: hfIn, reduced, onReady }: { hf: Heightfield; reduced: boolean; onReady: () => void }) {
  const { gl, size, invalidate } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;

  const scene = useMemo(() => {
    let hf = hfIn;
    const tokens = readTokens();
    const shared = createShared(tokens);
    const tower = buildTower();
    // Floor level: highest ground under the footprint, so the plinth never floats.
    // The summit around the tower is levelled (as it is on site): the terrain is
    // blended to the tower's floor level within ~10 m, then eased back to the data by 26 m.
    const ground = hf.at(0, 0);
    const rawAt = hf.at;
    hf = {
      ...hf,
      at: (x: number, z: number) => {
        const t = MathUtils.smoothstep(Math.hypot(x, z), 10, 26);
        return MathUtils.lerp(ground - 0.4, rawAt(x, z), t);
      },
    };
    const origin = new Vector3(0, ground, 0);
    const { geometry: terrainGeo, points: pointsGeo } = buildTerrainGeometry(hf, 380, 300);

    const terrainMat = structureMaterial(shared, tokens.land, { vertical: false, shade: false });
    terrainMat.uniforms.uOrigin!.value.copy(origin);
    const towerMat = structureMaterial(shared, tokens.stone, { vertical: true, shade: true });
    towerMat.uniforms.uOrigin!.value.set(0, ground - 1, 0);
    const water = waterMaterial(shared, tokens.water);
    water.uniforms.uOrigin!.value.copy(origin);
    const points = pointsMaterial(shared);
    points.uniforms.uOrigin!.value.copy(origin);
    const win = windowMaterial(shared);
    const rings = ringsMaterial(shared);
    rings.uniforms.uOrigin!.value.copy(origin);
    const arc = arcMaterial(shared);

    // Tower transform: real position (origin), real orientation.
    const toWorld = (v: Vector3) => v.clone().applyAxisAngle(new Vector3(0, 1, 0), TOWER_ROTATION_Y).add(origin);
    const mastTop = toWorld(tower.mastTop);
    const winGeo = new PlaneGeometry(tower.window.width, tower.window.height);
    const curve = new QuadraticBezierCurve3(
      mastTop.clone(),
      new Vector3(1500, ground + 140, -180),
      new Vector3(7000, 40, -520),
    );
    const arcGeo = new TubeGeometry(curve, 220, 0.01, 6, false);

    return {
      tokens,
      shared,
      tower,
      ground,
      origin,
      terrainGeo,
      pointsGeo,
      terrainMat,
      towerMat,
      water,
      points,
      win,
      rings,
      arc,
      winGeo,
      arcGeo,
      mastTop,
      sample: createPath(keys(ground), hf.at),
    };
  }, [hfIn]);

  // Token refresh (debug accent buttons).
  useEffect(() => {
    signal.refreshTokens = () => {
      applyTokens(scene.shared, readTokens());
      invalidate();
    };
    signal.invalidate = invalidate;
    return () => {
      signal.refreshTokens = () => {};
      signal.invalidate = () => {};
    };
  }, [scene, invalidate]);

  useEffect(() => {
    gl.info.autoReset = false;
  }, [gl]);

  const st = useRef({
    q: signal.progress,
    t0: -1,
    mouse: { x: 0.5, y: 0.5, hole: 0 },
    par: { x: 0, y: 0 },
    frames: 0,
    acc: 0,
    readyFrames: 0,
    ready: false,
  });
  const desired = useMemo(() => ({ pos: new Vector3(), target: new Vector3(), right: new Vector3(), up: new Vector3() }), []);

  // Before the composer renders: reset stats.
  useFrame(() => gl.info.reset(), -1);

  useFrame((state, dtRaw) => {
    const s = st.current;
    const sh = scene.shared;
    const dt = Math.min(dtRaw, 1 / 20);
    const now = state.clock.elapsedTime;
    if (s.t0 < 0) s.t0 = now;

    // Progress, damped (Lenis already smooths the scroll; this smooths jumps).
    const target = signal.progress;
    if (signal.snap || reduced) {
      s.q = target;
      signal.snap = false;
    } else s.q = MathUtils.damp(s.q, target, 4.5, dt);
    const q = s.q;

    // Camera on the path, plus a small cursor parallax.
    let fov = scene.sample(q, desired.pos, desired.target);
    const pointer = signal.pointer;
    const pk = 1 - Math.exp(-dt * 2.2);
    s.par.x += ((pointer.active ? pointer.x : 0) - s.par.x) * pk;
    s.par.y += ((pointer.active ? pointer.y : 0) - s.par.y) * pk;
    camera.position.copy(desired.pos);
    camera.lookAt(desired.target);
    if (!reduced) {
      const reach = Math.min(desired.pos.distanceTo(scene.mastTop) * 0.035, 22);
      desired.right.setFromMatrixColumn(camera.matrix, 0);
      desired.up.setFromMatrixColumn(camera.matrix, 1);
      camera.position.addScaledVector(desired.right, s.par.x * reach).addScaledVector(desired.up, s.par.y * reach * 0.6);
      camera.lookAt(desired.target);
    }
    // Portrait screens: widen the vertical FOV so the horizontal framing roughly matches
    // a 16:10 desktop (capped, to avoid fisheye at very tall aspects).
    const aspect = size.width / size.height;
    if (aspect < 1.6) {
      const k = 1.6 / Math.max(aspect, 0.78);
      fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(fov) / 2) * k));
    }
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    // Shared uniforms.
    sh.uTime.value = reduced ? 12 : now;
    gl.getDrawingBufferSize(sh.uResolution.value);
    const mk = 1 - Math.exp(-dt * 3);
    const mx = pointer.active ? pointer.x * 0.5 + 0.5 : s.mouse.x;
    const my = pointer.active ? pointer.y * 0.5 + 0.5 : s.mouse.y;
    s.mouse.x += (mx - s.mouse.x) * mk;
    s.mouse.y += (my - s.mouse.y) * mk;
    s.mouse.hole += ((pointer.active && !reduced ? 0.42 : 0) - s.mouse.hole) * (1 - Math.exp(-dt * 1.5));
    sh.uMouse.value.set(s.mouse.x, s.mouse.y);
    sh.uMouseHole.value = s.mouse.hole;
    sh.uDrift.value.set(s.par.x * 0.35, -s.par.y * 0.2);
    sh.uFogDensity.value = track(FOG, q);

    // Draw-in (on load, timed; instant under reduced motion), then the build fronts.
    const intro = reduced ? 1 : easeOut(remap(0.15, 3.4, now - s.t0));
    const drawScroll = smooth(0, 0.12, q);
    const draw = Math.max(intro, drawScroll);
    const u = scene.terrainMat.uniforms;
    u.uDraw!.value = 5600 * draw * draw;
    u.uBuild!.value = 5600 * smooth(0.16, 0.52, q) ** 1.8;
    const tu = scene.towerMat.uniforms;
    tu.uDraw!.value = -1 + 27 * Math.max(easeOut(remap(0, 1.6, now - s.t0)), drawScroll, reduced ? 1 : 0);
    tu.uBuild!.value = -2 + 29 * smooth(0.07, 0.19, q);
    scene.water.uniforms.uDraw!.value = u.uDraw!.value;
    scene.water.uniforms.uBuild!.value = u.uBuild!.value;
    scene.points.uniforms.uDraw!.value = u.uDraw!.value;
    scene.points.uniforms.uBuild!.value = u.uBuild!.value;
    scene.points.uniforms.uPixelRatio!.value = gl.getPixelRatio();
    scene.win.uniforms.uOn!.value = smooth(0.165, 0.21, q);
    scene.rings.uniforms.uT!.value = remap(0.72, 0.97, q);
    scene.arc.uniforms.uHead!.value = easeOut(remap(0.73, 0.96, q));
  });

  // After the composer: stats, and the ready signal once real frames are on screen.
  useFrame((_, dt) => {
    const s = st.current;
    const info = gl.info.render;
    signal.stats.calls = info.calls;
    signal.stats.triangles = info.triangles;
    signal.stats.points = info.points;
    signal.stats.dpr = gl.getPixelRatio();
    s.frames++;
    s.acc += dt;
    if (s.acc >= 0.5) {
      signal.stats.fps = s.frames / s.acc;
      s.frames = 0;
      s.acc = 0;
    }
    if (!s.ready && ++s.readyFrames >= 3) {
      s.ready = true;
      onReady();
    }
    if (reduced && s.readyFrames < 3) invalidate();
  }, 2);

  return (
    <>
      <Sky shared={scene.shared} />
      <mesh geometry={scene.terrainGeo} material={scene.terrainMat} frustumCulled={false} />
      <points geometry={scene.pointsGeo} material={scene.points} frustumCulled={false} />
      <mesh rotation-x={-Math.PI / 2} position-y={0} material={scene.water} renderOrder={1}>
        <planeGeometry args={[40000, 40000, 1, 1]} />
      </mesh>
      <group position={scene.origin} rotation-y={TOWER_ROTATION_Y}>
        <mesh geometry={scene.tower.body} material={scene.towerMat} />
        <mesh
          geometry={scene.winGeo}
          material={scene.win}
          position={scene.tower.window.centre}
          rotation-y={Math.atan2(scene.tower.window.normal.x, scene.tower.window.normal.z)}
        />
      </group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 1.5, 0]} material={scene.rings} renderOrder={2}>
        <planeGeometry args={[12000, 12000, 1, 1]} />
      </mesh>
      <mesh geometry={scene.arcGeo} material={scene.arc} renderOrder={3} frustumCulled={false} />
      <Resize shared={scene.shared} size={size} />
    </>
  );
}

function Sky({ shared }: { shared: Shared }) {
  const ref = useRef<Mesh>(null);
  const geo = useMemo(() => new SphereGeometry(1, 32, 16), []);
  const mat = useMemo(() => skyMaterial(shared), [shared]);
  return <mesh ref={ref} geometry={geo} material={mat} frustumCulled={false} renderOrder={-1} />;
}

/** Keeps uResolution right under demand rendering too. */
function Resize({ shared, size }: { shared: Shared; size: { width: number; height: number } }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.getDrawingBufferSize(shared.uResolution.value);
  }, [gl, shared, size]);
  return null;
}


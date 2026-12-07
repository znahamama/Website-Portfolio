import { createRoot, extend, useFrame, useThree } from '@react-three/fiber';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  RenderPass,
  ToneMappingEffect,
  VignetteEffect,
  BlendFunction,
  ToneMappingMode,
} from 'postprocessing';
import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  CircleGeometry,
  Group,
  HalfFloatType,
  Points,
  Mesh,
  MathUtils,
  PerspectiveCamera,
  PlaneGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import {
  applyTokens,
  SIGNAL_BEARING,
  SIGNAL_HALF_ANGLE,
  waveMaterial,
  createShared,
  pointsMaterial,
  skyMaterial,
  structureMaterial,
  waterMaterial,
  windowMaterial,
  type Shared,
} from './materials';
import { usePrefersReducedMotion } from '../../../lib/motion';
import { HarbourFog } from './fog';
import { createPath, keys } from './path';
import { startScroll } from './scroll';
import { motionForced, signal } from './state';
import { buildTerrainGeometry, loadHeightfield, type Heightfield, type TerrainMeta } from './terrain';
import { readTokens } from './tokens';
import { buildTower, TOWER_ROTATION_Y } from './tower';

export interface SignalSceneProps {
  terrainUrl: string;
  meta: TerrainMeta;
  initialP: number | undefined;
  /** 'lab': the lab's path and fog, scroll owned by the scene. 'home': homepage path; the page owns scroll. */
  variant: 'lab' | 'home';
  onLoadProgress: (fraction: number) => void;
  onReady: () => void;
  onError: (e: unknown) => void;
}

const DPR: [number, number] = [1, 1.5];

class SceneBoundary extends Component<
  { onError: (error: unknown) => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    this.props.onError(error);
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export async function mountSignal(
  canvas: HTMLCanvasElement,
  context: WebGL2RenderingContext,
  props: SignalSceneProps,
) {
  const raw = await loadHeightfield(props.terrainUrl, props.meta, props.onLoadProgress);
  // Build the terrain before React renders, and give the main thread back between the big steps,
  // so input and scrolling stay responsive while the scene starts (one long task becomes several).
  await yieldToMain();
  const prepared = prepareTerrain(raw);
  await yieldToMain();
  extend({ Mesh, Points, Group, PlaneGeometry });
  const root = createRoot(canvas);
  await root.configure({
    flat: true,
    gl: { context, antialias: false, stencil: false },
    dpr: DPR,
    camera: { near: 1, far: 20000, fov: 38, position: [-560, 30, 470] },
    size: { width: canvas.clientWidth, height: canvas.clientHeight, top: 0, left: 0 },
  });
  const store = root.render(
    <SceneBoundary onError={props.onError}>
      <SignalWorld prepared={prepared} {...props} />
    </SceneBoundary>,
  );
  const observer = new ResizeObserver(() => {
    store.getState().setSize(canvas.clientWidth, canvas.clientHeight, 0, 0);
  });
  observer.observe(canvas);
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      observer.disconnect();
      root.unmount();
    }
  });
}

function SignalWorld({ prepared, initialP, variant, onReady }: SignalSceneProps & { prepared: Prepared }) {
  // ?motion=on overrides the OS preference, for review only.
  const forced = useMemo(motionForced, []);
  const prefersReduced = usePrefersReducedMotion();
  const reduced = prefersReduced && !forced;
  const setLoop = useThree((s) => s.setFrameloop);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    signal.stats.reduced = reduced;
    signal.stats.forced = forced && prefersReduced;
    const visibility = () => {
      const mode = document.hidden ? 'never' : reduced ? 'demand' : 'always';
      setLoop(mode);
      signal.stats.frameloop = mode;
      if (!document.hidden) invalidate();
    };
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [reduced, forced, prefersReduced, setLoop, invalidate]);
  useEffect(() => {
    document.documentElement.classList.toggle('js-motion', !reduced);
    if (reduced) signal.pointer.active = false;
    // Scrolling is direct interaction, so it moves the camera under reduced motion
    // too: no smoothing, no damping, one rendered frame per scroll event.
    const stop = variant === 'lab' ? startScroll({ mode: 'lab', initialP, smooth: !reduced }) : undefined;
    signal.snap = true;
    invalidate();
    return stop;
  }, [reduced, initialP, variant, invalidate]);
  return <World prepared={prepared} reduced={reduced} variant={variant} onReady={onReady} />;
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
  [0, 0.0010],
  [0.12, 0.0020],
  [0.2, 0.0026],
  [0.5, 0.00027],
  [0.8, 0.00015],
  [1, 0],
];

/** Next macrotask: lets the browser handle input and paint before the next heavy step. */
const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface Prepared {
  hf: Heightfield;
  ground: number;
  origin: Vector3;
  terrainGeo: ReturnType<typeof buildTerrainGeometry>['geometry'];
  pointsGeo: ReturnType<typeof buildTerrainGeometry>['points'];
}

function prepareTerrain(hfIn: Heightfield): Prepared {
  // Floor level: highest ground under the footprint, so the plinth never floats.
  // The summit around the tower is levelled (as it is on site): the terrain is
  // blended to the tower's floor level within ~10 m, then eased back to the data by 26 m.
  const ground = hfIn.at(0, 0);
  const rawAt = hfIn.at;
  const hf: Heightfield = {
    ...hfIn,
    at: (x: number, z: number) => {
      const t = MathUtils.smoothstep(Math.hypot(x, z), 10, 26);
      return MathUtils.lerp(ground - 0.4, rawAt(x, z), t);
    },
  };
  const { geometry, points } = buildTerrainGeometry(hf, 380, 300);
  return { hf, ground, origin: new Vector3(0, ground, 0), terrainGeo: geometry, pointsGeo: points };
}

function World({
  prepared,
  reduced,
  variant,
  onReady,
}: {
  prepared: Prepared;
  reduced: boolean;
  variant: 'lab' | 'home';
  onReady: () => void;
}) {
  const { gl, size, invalidate } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;

  const scene = useMemo(() => {
    const { hf, ground, origin, terrainGeo, pointsGeo } = prepared;
    const tokens = readTokens();
    const shared = createShared(tokens);
    const tower = buildTower();
    const terrainMat = structureMaterial(shared, tokens.land, { vertical: false, shade: false });
    terrainMat.uniforms.uOrigin!.value.copy(origin);
    const towerMat = structureMaterial(shared, tokens.stone, { vertical: true, shade: true });
    towerMat.uniforms.uOrigin!.value.set(0, ground - 1, 0);
    const water = waterMaterial(shared, tokens.water);
    water.uniforms.uOrigin!.value.copy(origin);
    const points = pointsMaterial(shared);
    points.uniforms.uOrigin!.value.copy(origin);
    const win = windowMaterial(shared);
    const wave = waveMaterial(shared);

    // Tower transform: real position (origin), real orientation.
    const toWorld = (v: Vector3) =>
      v
        .clone()
        .applyAxisAngle(new Vector3(0, 1, 0), TOWER_ROTATION_Y)
        .add(origin);
    const fog = new HarbourFog(
      camera,
      shared,
      toWorld(tower.window.centre),
      toWorld(tower.window.normal).sub(origin),
      win.uniforms.uOn!,
    );
    const mastTop = toWorld(tower.mastTop);
    const winGeo = new PlaneGeometry(tower.window.width, tower.window.height);
    // Flat sector on the sea, under the mast, opening towards Cornwall.
    const sector = new CircleGeometry(1600, 48, SIGNAL_BEARING - SIGNAL_HALF_ANGLE, 2 * SIGNAL_HALF_ANGLE);
    sector.rotateX(-Math.PI / 2);
    wave.uniforms.uCentre!.value.set(mastTop.x, mastTop.z);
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
      wave,
      winGeo,
      sector,
      fog,
      mastTop,
      sample: createPath(keys(ground, variant), hf.at),
    };
  }, [prepared, camera, variant]);

  // Token refresh (debug accent buttons).
  useEffect(() => {
    signal.refreshTokens = () => {
      applyTokens(scene.shared, readTokens());
      invalidate();
    };
    signal.invalidate = invalidate;
    signal.pulse = () => {
      if (reduced) return;
      st.current.pulseAt = st.current.clock;
      invalidate();
    };
    return () => {
      signal.refreshTokens = () => {};
      signal.invalidate = () => {};
      signal.pulse = () => {};
    };
  }, [scene, invalidate, reduced]);

  useEffect(() => {
    gl.info.autoReset = false;
  }, [gl]);

  const waves = useRef<Mesh>(null);
  const st = useRef({
    q: signal.progress,
    t0: -1,
    mouse: { x: 0.5, y: 0.5, hole: 0 },
    par: { x: 0, y: 0 },
    frames: 0,
    acc: 0,
    readyFrames: 0,
    ready: false,
    emissionStart: -1,
    reveal: -1,
    clock: 0,
    pulseAt: -100,
  });
  const desired = useMemo(
    () => ({ pos: new Vector3(), target: new Vector3(), right: new Vector3(), up: new Vector3() }),
    [],
  );

  // Before the composer renders: reset stats.
  useFrame(() => gl.info.reset(), -1);

  useFrame((state, dtRaw) => {
    const s = st.current;
    const sh = scene.shared;
    const dt = Math.min(dtRaw, 1 / 20);
    const now = state.clock.elapsedTime;
    s.clock = now;
    if (s.t0 < 0) s.t0 = now;

    // Damp the camera independently of native scroll.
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
      // The home page's reading view drifts slowly (a few metres, no scroll needed).
      const sway = variant === 'home' ? smooth(0.85, 0.9, q) * (1 - smooth(0.96, 1, q)) : 0;
      camera.position
        .addScaledVector(desired.right, s.par.x * reach + Math.sin(now * 0.07) * 9 * sway)
        .addScaledVector(desired.up, s.par.y * reach * 0.6 + Math.sin(now * 0.05 + 1) * 3 * sway);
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
    s.mouse.hole += ((pointer.active && !reduced ? 0.78 : 0) - s.mouse.hole) * (1 - Math.exp(-dt * 1.5));
    sh.uMouse.value.set(s.mouse.x, s.mouse.y);
    sh.uMouseHole.value = s.mouse.hole;
    sh.uDrift.value.set(s.par.x * 0.35, -s.par.y * 0.2);
    sh.uFogDensity.value = track(FOG, q);

    // Scroll chooses the destination. Limit the phase speed in either direction
    // so a wheel fling still reads as edges, scan, then stone.
    const destination = smooth(0.005, 0.19, q);
    if (reduced || s.reveal < 0) s.reveal = destination;
    else s.reveal += MathUtils.clamp(destination - s.reveal, -dt / 1.45, dt / 1.45);
    const phase = s.reveal;
    const edge = smooth(0, 0.32, phase);
    const scan = smooth(0.31, 0.7, phase);
    const fill = smooth(0.66, 1.0, phase);
    const intro = reduced ? 1 : easeOut(remap(0.15, 2.2, now - s.t0));
    const draw = Math.max(intro, edge);
    const u = scene.terrainMat.uniforms;
    const landBuild = 5500 * smooth(0.2, 0.52, q) ** 1.6;
    u.uDraw!.value = 5600 * draw * draw;
    u.uScan!.value = -60 + 220 * scan + landBuild;
    u.uBuild!.value = -70 + 220 * fill + landBuild * fill;
    const tu = scene.towerMat.uniforms;
    tu.uDraw!.value = -1 + 28 * edge;
    tu.uScan!.value = -3 + 32 * scan;
    tu.uBuild!.value = -3 + 32 * fill;
    scene.water.uniforms.uDraw!.value = u.uDraw!.value;
    scene.water.uniforms.uBuild!.value = u.uBuild!.value;
    scene.points.uniforms.uDraw!.value = u.uDraw!.value;
    scene.points.uniforms.uBuild!.value = u.uBuild!.value;
    scene.points.uniforms.uPixelRatio!.value = gl.getPixelRatio();
    scene.win.uniforms.uOn!.value = smooth(0.72, 1, phase);
    const strength = smooth(0.72, 0.77, q) * (1 - smooth(0.94, 0.99, q));
    if (strength === 0) s.emissionStart = -1;
    else if (s.emissionStart < 0) s.emissionStart = now;
    // One pulse on request (row hover): a single sweep that fades in and out over 2.6 s.
    const pulseT = (now - s.pulseAt) / 2.6;
    const pulse = pulseT >= 0 && pulseT < 1 ? Math.sin(pulseT * Math.PI) : 0;
    const waveStrength = Math.max(strength, pulse);
    scene.wave.uniforms.uStrength!.value = waveStrength;
    scene.wave.uniforms.uPhase!.value = reduced
      ? 1.7
      : strength > 0
        ? (now - s.emissionStart) % 2.56
        : Math.min(pulseT, 1) * 2.56;
    if (waves.current) waves.current.visible = waveStrength > 0;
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
      <mesh
        ref={waves}
        geometry={scene.sector}
        material={scene.wave}
        position={[scene.mastTop.x, 1.5, scene.mastTop.z]}
        frustumCulled={false}
        renderOrder={3}
      />
      <Atmosphere fog={scene.fog} />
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

function Atmosphere({ fog }: { fog: HarbourFog }) {
  const { gl, scene, camera, size } = useThree();
  const ref = useRef<EffectComposer | null>(null);
  useEffect(() => {
    const composer = new EffectComposer(gl, { multisampling: 0, frameBufferType: HalfFloatType });
    const bloom = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 1,
      luminanceSmoothing: 0.2,
      intensity: 0.85,
      radius: 0.72,
      levels: 6,
    });
    const grain = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY });
    grain.blendMode.opacity.value = 0.05;
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new EffectPass(camera, fog));
    composer.addPass(
      new EffectPass(
        camera,
        bloom,
        new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }),
        new VignetteEffect({ offset: 0.28, darkness: 0.7 }),
        grain,
      ),
    );
    ref.current = composer;
    return () => {
      ref.current = null;
      composer.dispose();
    };
  }, [gl, scene, camera, fog]);
  useEffect(() => {
    ref.current?.setSize(size.width, size.height);
  }, [size]);
  useFrame((_, dt) => ref.current?.render(dt), 1);
  return null;
}

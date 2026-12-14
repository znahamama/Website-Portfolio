import { createRoot, extend, useFrame, useThree } from '@react-three/fiber';
import {
  BloomEffect,
  BlendFunction,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BufferAttribute,
  BufferGeometry,
  Frustum,
  Group,
  HalfFloatType,
  MathUtils,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Raycaster,
  Sphere,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { usePrefersReducedMotion } from '../../../lib/motion';
import { CITY_REGIONS, ROUTE, toLocal, type Built, type TimelineEntry } from '../../../journey/route';
import { debugOn, journey, motionForced, type ShotSample, type StopSample } from '../../journey/state';
import { HarbourFog } from '../signal/fog';
import { applyTokens, createShared, pointsMaterial, skyMaterial, structureMaterial, waterMaterial, type Shared } from '../signal/materials';
import { readTokens } from '../signal/tokens';
import { safeArea, teaserRest } from '../../journey/safe-area';
import type { CityData } from './city/city';
import { skylineY } from './skyline';
import { insideSolid, roofAt, solidsOf, type Solid } from './buildings-check';
import { anchorOf, createCamera, resolve, resolveShot, track, type Anchor, type View } from './camera';
import { createLights, nanSafe, withLights } from './effects';
import { FogBank } from './fog-bank';
import { FogBanks } from './fog-banks';
import { LatePass, NanProbe } from './late-pass';
import { regrade } from './sky-grade';
import { ORBIT, OrbitPass } from './orbit-pass';
import { coreBounds, gridOf, levelled, sampler, type JourneyTerrainMeta, type Level } from './heightfield';
import { createCabotTower, loopQ, loopUnbuild, scanFront } from './landmarks/cabot-tower';
import { ballPx, effectiveFov, flight, flightSpan, progress, rangeAt, SPLASH, trajectory } from './landmarks/shot';
import { LANDMARK_REGION, LANDMARKS } from './landmarks/index';
import type { Landmark, LandmarkContext, LandmarkFrame } from './landmarks/types';
import type { FromWorker, MeshArrays, ToWorker } from './terrain.worker';
import { TerrainTiles, type Focus } from './tiles';

export interface JourneySceneProps {
  coreUrl: string;
  outerUrl: string;
  meta: JourneyTerrainMeta;
  onLoadProgress: (fraction: number) => void;
  onReady: () => void;
  onError: (e: unknown) => void;
}

const DPR: [number, number] = [1, 1.5];

class SceneBoundary extends Component<{ onError: (error: unknown) => void; children: ReactNode }, { failed: boolean }> {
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

/** Levelling footprints, in route order (the tower's first: the intro mesh uses only that one). */
function levelsOf(): Level[] {
  const out: Level[] = [];
  for (const e of ROUTE) {
    if (e.status !== 'built' || !e.ground) continue;
    const { x, z } = toLocal(e.place.lat, e.place.lon);
    out.push({ x, z, radius: e.ground.radius, blend: e.ground.blend, offset: e.ground.offset ?? 0 });
  }
  return out;
}

interface Terrain {
  worker: Worker;
  meta: JourneyTerrainMeta;
  intro: MeshArrays;
  /** Raw and levelled height samplers over the main thread's copy of the grid. */
  raw: (x: number, z: number) => number;
  at: (x: number, z: number) => number;
  setHeights(h: Float32Array): void;
  on(l: (m: FromWorker) => void): () => void;
  /** Resolves once the outer heightmap is in (the core, the lab's window, is in from the start). */
  outer: Promise<void>;
  /** World x, z lies within the core (its heights are in from the start). */
  inCore(x: number, z: number): boolean;
}

async function startTerrain(props: JourneySceneProps): Promise<Terrain> {
  const worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
  const listeners = new Set<(m: FromWorker) => void>();
  const grid = gridOf(props.meta);
  const levels = levelsOf();
  let raw = sampler(grid);
  let at = levelled(raw, levels);
  const terrain = {} as Terrain;
  let outerIn = () => {};
  const outer = new Promise<void>((r) => (outerIn = r));
  const core = coreBounds(props.meta, grid);
  const ready = new Promise<MeshArrays>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === 'progress') props.onLoadProgress(m.f);
      else if (m.type === 'core' || m.type === 'outer') terrain.setHeights(m.heights);
      if (m.type === 'outer') outerIn();
      else if (m.type === 'intro') resolve(m.mesh);
      else if (m.type === 'error') reject(new Error(m.message));
      for (const l of listeners) l(m);
    };
    worker.onerror = (e) => reject(e);
  });
  Object.assign(terrain, {
    worker,
    meta: props.meta,
    setHeights(h: Float32Array) {
      grid.heights = h;
      raw = sampler(grid);
      at = levelled(raw, levels);
    },
    raw: (x: number, z: number) => raw(x, z),
    at: (x: number, z: number) => at(x, z),
    outer,
    inCore: (x: number, z: number) => x >= core.x0 && x <= core.x0 + core.sizeX && z >= core.z0 && z <= core.z0 + core.sizeZ,
    on(l: (m: FromWorker) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  });
  const msg: ToWorker = {
    type: 'init',
    coreUrl: props.coreUrl,
    outerUrl: props.outerUrl,
    meta: props.meta,
    levels,
    introLevels: 1,
  };
  worker.postMessage(msg);
  terrain.intro = await ready;
  return terrain;
}

/** ?debug: the city data for fitCheck's skyline test, and the clear gap (CSS px) the teaser keeps above the skyline. */
const debugCity: { loading: boolean; data: CityData | null; solids?: Solid[] } = { loading: false, data: null };

/**
 * Compiles an object's shaders ahead of its first draw, in parallel where the driver allows (compileAsync:
 * KHR_parallel_shader_compile). The scene is drawn into the composer's HDR target, so a program's key has a linear
 * output and no tone mapping; compiled with the screen bound, every key would differ and the real draw would compile
 * again. So a render target is bound while it compiles.
 */
let warmTarget: WebGLRenderTarget | null = null;
function precompile(gl: WebGLRenderer, obj: Object3D, camera: Camera, scene: Scene): Promise<unknown> {
  warmTarget ??= new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: true });
  const prev = gl.getRenderTarget();
  gl.setRenderTarget(warmTarget);
  try {
    return gl.compileAsync(obj, camera, scene).catch(() => undefined);
  } finally {
    gl.setRenderTarget(prev);
  }
}
const SKY_GAP = 24;

export async function mountJourney(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, props: JourneySceneProps) {
  const terrain = await startTerrain(props);
  extend({ Mesh, Points, Group, PlaneGeometry });
  const root = createRoot(canvas);
  await root.configure({
    // (No frames until the first scene's shaders have compiled: World's warm-up, below.)
    frameloop: 'never',
    flat: true,
    gl: { context, antialias: false, stencil: false },
    dpr: DPR,
    camera: { near: 1, far: 20000, fov: 38, position: [-560, 30, 470] },
    size: { width: canvas.clientWidth, height: canvas.clientHeight, top: 0, left: 0 },
  });
  const store = root.render(
    <SceneBoundary onError={props.onError}>
      <JourneyWorld terrain={terrain} canvas={canvas} onReady={props.onReady} />
    </SceneBoundary>,
  );
  const observer = new ResizeObserver(() => store.getState().setSize(canvas.clientWidth, canvas.clientHeight, 0, 0));
  observer.observe(canvas);
  let gone = false;
  /** Tears the scene down (its loop, its React tree and every landmark's dispose, the terrain worker): on leaving the
   * page, and when the WebGL context is lost (JourneyStage mounts it again, at the same journey position, once the
   * context is restored). */
  const unmount = () => {
    if (gone) return;
    gone = true;
    window.removeEventListener('pagehide', onHide);
    store.getState().setFrameloop('never');
    observer.disconnect();
    root.unmount();
    terrain.worker.terminate();
  };
  const onHide = (e: PageTransitionEvent) => {
    if (!e.persisted) unmount();
  };
  window.addEventListener('pagehide', onHide);
  return { unmount };
}

function JourneyWorld({ terrain, canvas, onReady }: { terrain: Terrain; canvas: HTMLCanvasElement; onReady: () => void }) {
  // ?motion=on overrides the OS preference, for review only.
  const forced = useMemo(motionForced, []);
  const prefersReduced = usePrefersReducedMotion();
  const reduced = prefersReduced && !forced;
  const setLoop = useThree((s) => s.setFrameloop);
  const invalidate = useThree((s) => s.invalidate);
  // The first frame waits for the first scene's shaders (World's warm-up): compiled in parallel, not in one long task
  // on that frame (S1).
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    journey.stats.reduced = reduced;
    journey.stats.forced = forced && prefersReduced;
    const visibility = () => {
      const mode = document.hidden || !warm ? 'never' : reduced ? 'demand' : 'always';
      setLoop(mode);
      journey.stats.frameloop = mode;
      if (!document.hidden) invalidate();
    };
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [reduced, forced, prefersReduced, setLoop, invalidate, warm]);
  useEffect(() => {
    if (reduced) journey.pointer.active = false;
    journey.snap = true;
    invalidate();
  }, [reduced, invalidate]);
  return <World terrain={terrain} canvas={canvas} reduced={reduced} onReady={onReady} onWarm={() => setWarm(true)} />;
}

function World({ terrain, canvas, reduced, onReady, onWarm }: { terrain: Terrain; canvas: HTMLCanvasElement; reduced: boolean; onReady: () => void; onWarm: () => void }) {
  const { gl, size, invalidate } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const threeScene = useThree((s) => s.scene);
  // The first scene (the tower, the terrain, the sky) compiles before the loop starts (JourneyWorld's \`warm\`).
  useEffect(() => {
    let live = true;
    void precompile(gl, threeScene, camera, threeScene).then(() => live && onWarm());
    return () => {
      live = false;
    };
    // (Once, on mount.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const t = journey.timeline;

  const scene = useMemo(() => {
    const tokens = readTokens();
    const shared = createShared(tokens);
    const towerEntry = t.entries[0]!;
    const anchors = new Map<string, Anchor>();
    for (const e of t.entries) anchors.set(e.entry.id, anchorOf(e.entry, terrain.raw));
    const ta = anchors.get(towerEntry.entry.id)!;
    const origin = new Vector3(ta.x, ta.ground, ta.z);

    const lights = createLights();
    const land = withLights(nanSafe(structureMaterial(shared, tokens.land, { vertical: false, shade: false })), lights);
    land.uniforms.uOrigin!.value.copy(origin);
    {
      // A wire thinner than a pixel (Memorial's night ground, LAND_WIRE_NIGHT) drew as dashes that crawled with every
      // sub-pixel move of the camera: below 1 px it is drawn 1 px wide at that fraction of its strength instead (the
      // same weight, steady). From 1 px up, unchanged. (On this copy of the lab's source, not the lab's file.)
      const thin = 'float line = 1.0 - smoothstep(0.0, fwidth(m) * uLineWidth, m);';
      if (!land.fragmentShader.includes(thin)) throw new Error('journey: unexpected terrain shader');
      land.fragmentShader = land.fragmentShader.replace(thin, 'float line = (1.0 - smoothstep(0.0, fwidth(m) * max(uLineWidth, 1.0), m)) * min(uLineWidth, 1.0);');
    }
    const water = nanSafe(waterMaterial(shared, tokens.water));
    water.uniforms.uOrigin!.value.copy(origin);
    const points = pointsMaterial(shared);
    points.uniforms.uOrigin!.value.copy(origin);

    // Stop 0's terrain: the lab's warped mesh, built in the worker.
    const m = terrain.intro;
    const introGeo = new BufferGeometry();
    introGeo.setAttribute('position', new BufferAttribute(m.position, 3));
    introGeo.setAttribute('normal', new BufferAttribute(m.normal, 3, true));
    introGeo.setAttribute('bary', new BufferAttribute(m.bary, 3));
    introGeo.boundingSphere = new Sphere(new Vector3(m.sphere[0], m.sphere[1], m.sphere[2]), m.sphere[3]);
    const pointsGeo = new BufferGeometry();
    pointsGeo.setAttribute('position', new BufferAttribute(m.points!, 3));
    pointsGeo.computeBoundingSphere();

    // The camera path, solved for this viewport (route.ts fits frame their subject in the safe area beside or below
    // each teaser): rebuilt on resize and once the fonts are in (see the effect below).
    const view = (): View => ({ width: innerWidth, height: innerHeight, safe: safeArea });
    const paths = { desktop: createCamera(t, anchors, false, view()), portrait: createCamera(t, anchors, true, view()) };
    const rebuildPaths = () => {
      const v = view();
      paths.desktop = createCamera(t, anchors, false, v);
      paths.portrait = createCamera(t, anchors, true, v);
      buildPanels(v);
    };
    /** Shared layers (the city), outside every landmark's root. */
    const stage = new Group();
    const ctxFor = (e: TimelineEntry, previousExit?: Vector3): LandmarkContext => {
      const a = anchors.get(e.entry.id)!;
      return {
        shared,
        tokens,
        anchor: new Vector3(a.x, a.ground, a.z),
        groundAt: terrain.at,
        toWorld: (lat, lon) => {
          const p = toLocal(lat, lon);
          return new Vector3(p.x, terrain.at(p.x, p.z), p.z);
        },
        previousExit,
        emit: (name, detail) => journey.emit(name, { entry: e.entry.id, detail }),
        terrain: { land, water, points },
        lights,
        timeline: t,
        stage,
        shotAt: (u, portrait) => {
          const pos = new Vector3();
          const target = new Vector3();
          const fov = (portrait ? paths.portrait : paths.desktop).sample(u, pos, target, terrain.at);
          return { pos, target, fov };
        },
      };
    };
    const tower = createCabotTower(ctxFor(towerEntry));
    const fog = new HarbourFog(camera, shared, tower.lamp.centre, tower.lamp.outward, tower.lamp.on);
    const fogBank = new FogBank(shared);
    const banks = new FogBanks(camera, shared);

    const coarse = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 700;
    const g = gridOf(terrain.meta);
    const tiles = new TerrainTiles(
      (list) => terrain.worker.postMessage({ type: 'tiles', tiles: list } satisfies ToWorker),
      land,
      { x0: g.x0, z0: g.z0, sizeX: g.sizeX, sizeZ: g.sizeZ },
      coarse,
    );

    // The chapter panel framings (a fit is solved for this viewport, beside the panel or above the sheet).
    const panels = new Map<string, { desktop: ReturnType<typeof resolveShot>; mobile: ReturnType<typeof resolveShot> }>();
    const buildPanels = (v: View) => {
      for (const e of t.entries) {
        const en = e.entry;
        if (en.kind !== 'end' && en.panel) {
          const a = anchors.get(en.id)!;
          panels.set(en.id, { desktop: resolveShot(en.panel.desktop, a, v, en.id), mobile: resolveShot(en.panel.mobile, a, v, en.id) });
        }
      }
    };
    buildPanels(view());
    return {
      tokens,
      shared,
      anchors,
      land,
      water,
      points,
      introGeo,
      pointsGeo,
      tower,
      fog,
      fogBank,
      banks,
      tiles,
      panels,
      ctxFor,
      stage,
      paths,
      rebuildPaths,
    };
  }, [terrain, camera, t]);

  // Landmarks beyond the tower: loaded when the camera comes within one entry of them.
  const loaded = useRef(new Map<string, Landmark | 'loading'>());
  /** Landmarks the loop's un-build hid this frame. */
  const loopHidden = useRef(new Set<string>());
  const group = useRef<Group>(null);
  const loadAround = (index: number) => {
    const near = new Set<number>();
    for (let i = Math.max(0, index - 1); i <= Math.min(t.entries.length - 1, index + 1); i++) near.add(i);
    // (With any landmark of a city region, every landmark of that region: their shared layer state is the same however
    // the reader arrived. landmarks/index.ts LANDMARK_REGION.)
    const regionOf = (i: number) => {
      const en = t.entries[i]!.entry;
      return en.kind !== 'end' && en.landmark ? LANDMARK_REGION[en.landmark as keyof typeof LANDMARK_REGION] : undefined;
    };
    const regions = new Set([...near].map(regionOf).filter(Boolean));
    // (A region shown again under a later entry, route.ts CITY_REGIONS `again`: the end's descent over downtown.)
    for (const [r, w] of Object.entries(CITY_REGIONS)) if (w.again === t.entries[index]!.entry.id) regions.add(r);
    t.entries.forEach((_, i) => regions.has(regionOf(i)) && near.add(i));
    for (const i of [...near].sort((a, b) => Math.abs(a - index) - Math.abs(b - index))) {
      const te = t.entries[i]!;
      const id = te.entry.kind !== 'end' ? te.entry.landmark : undefined;
      if (!id || id === 'cabot-tower' || loaded.current.has(te.entry.id)) continue;
      loaded.current.set(te.entry.id, 'loading');
      const prev = i > 0 ? landmarkOf(t.entries[i - 1]!.entry) : undefined;
      // (A landmark outside the core waits for the outer heightmap: it stands on that ground.)
      const a = scene.anchors.get(te.entry.id)!;
      LANDMARKS[id]()
        .then(async (create) => {
          if (!terrain.inCore(a.x, a.z)) await terrain.outer;
          return create(scene.ctxFor(te, prev?.exit));
        })
        .then(async (lm) => {
          // Its shaders compile in parallel before it is added (KHR_parallel_shader_compile: off the main thread where
          // the driver allows), not on the frame it first comes into view: a stop loads an entry ahead, so they are
          // ready long before (N13: George Street's ~200 ms frame on entering it).
          await precompile(gl, lm.root, camera, threeScene);
          loaded.current.set(te.entry.id, lm);
          group.current?.add(lm.root);
          invalidate();
        })
        .catch((err) => console.warn('[journey] landmark failed to load', id, err));
    }
  };
  const landmarkOf = (e: Built): Landmark | undefined => {
    if (e.id === t.entries[0]!.entry.id) return scene.tower;
    const l = loaded.current.get(e.id);
    return l && l !== 'loading' ? l : undefined;
  };

  // Terrain tiles: once the outer heightmap is in (requested after the first frames).
  const outerIn = useRef(false);
  useEffect(() => {
    const off = terrain.on((m) => {
      if (m.type === 'outer') {
        outerIn.current = true;
        // Anchors outside the core (Memorial University) were sampled before their heights were in: sample them again,
        // and solve the camera paths and panels with them.
        for (const a of scene.anchors.values()) a.ground = terrain.raw(a.x, a.z);
        scene.rebuildPaths();
        lastSelect.current.force = true;
        invalidate();
      } else if (m.type === 'tile') {
        scene.tiles.receive(m.key, m.mesh, m.triangles);
        invalidate();
      }
    });
    return () => {
      off();
    };
  }, [terrain, scene, invalidate]);

  // The fitted framings depend on the viewport and the teasers' layout: solve them again when either changes.
  useEffect(() => {
    scene.rebuildPaths();
    invalidate();
    let live = true;
    void document.fonts?.ready.then(() => {
      if (!live) return;
      scene.rebuildPaths();
      invalidate();
    });
    return () => {
      live = false;
    };
  }, [scene, size.width, size.height, invalidate]);

  // Tokens refresh (debug accent buttons) and the demand-loop hook.
  useEffect(() => {
    journey.refreshTokens = () => {
      applyTokens(scene.shared, readTokens());
      // (The dawn's and the morning's grade over them again: sky-grade.ts.)
      regrade();
      invalidate();
    };
    journey.invalidate = invalidate;
    return () => {
      journey.refreshTokens = () => {};
      journey.invalidate = () => {};
    };
  }, [scene, invalidate]);

  useEffect(() => {
    gl.info.autoReset = false;
  }, [gl]);

  // Picking: hover (cursor + the landmark's accent wire) and click → the stop's chapter.
  const ray = useMemo(() => ({ caster: new Raycaster(), ndc: new Vector2(), hovered: '' as string, dirty: false }), []);
  useEffect(() => {
    const hit = (clientX: number, clientY: number): string => {
      const r = canvas.getBoundingClientRect();
      ray.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      ray.caster.setFromCamera(ray.ndc, camera);
      const te = journey.timeline.entries.find((e) => journey.u >= e.start && journey.u < e.end);
      if (!te || te.entry.kind === 'end' || te.entry.content.kind === 'intro') return '';
      const lm = landmarkOf(te.entry);
      if (!lm || !lm.picks.length || !lm.root.visible) return '';
      return ray.caster.intersectObjects(lm.picks, false).length ? te.entry.id : '';
    };
    const move = () => {
      ray.dirty = true;
      invalidate();
    };
    const click = (e: MouseEvent) => {
      const id = hit(e.clientX, e.clientY);
      if (!id) return;
      const en = journey.timeline.entries.find((x) => x.entry.id === id);
      if (en) landmarkOf(en.entry)?.onPick?.({ time: performance.now() / 1000 - clockOffset.current, reduced: journey.stats.reduced });
      journey.openChapter(id);
    };
    const probe = () => {
      if (!ray.dirty) return;
      ray.dirty = false;
      const id = journey.dialog ? '' : hit(journey.pointer.clientX, journey.pointer.clientY);
      if (id !== ray.hovered) {
        ray.hovered = id;
        canvas.style.cursor = id ? 'pointer' : '';
      }
    };
    window.addEventListener('pointermove', move, { passive: true });
    canvas.addEventListener('click', click);
    (ray as { probe?: () => void }).probe = probe;
    return () => {
      window.removeEventListener('pointermove', move);
      canvas.removeEventListener('click', click);
    };
  }, [canvas, camera, ray, invalidate]);

  const st = useRef({
    u: journey.u,
    /** The loop's wraps seen (journey.laps). */
    laps: journey.laps,
    index: -1,
    mouse: { x: 0.5, y: 0.5, hole: 0 },
    par: { x: 0, y: 0 },
    frames: 0,
    acc: 0,
    readyFrames: 0,
    ready: false,
    panel: 0,
    bank: 0,
    /** A station card's fog (0..1) and its last box (uv). */
    card: 0,
    cardBox: [0, 0, 0, 0] as [number, number, number, number],
    /** The last RANGE emitted (m), or null when hidden. */
    range: null as number | null,
    /** The last panel framing, kept while the camera eases back out of it. */
    lastPanel: undefined as undefined | { desktop: ReturnType<typeof resolveShot>; mobile: ReturnType<typeof resolveShot> },
  });
  const lastSelect = useRef({ x: Infinity, z: Infinity, index: -1, force: false });
  /** performance.now()/1000 minus the render clock, so DOM events can be stamped in scene time. */
  const clockOffset = useRef(0);
  const desired = useMemo(
    () => ({ pos: new Vector3(), target: new Vector3(), right: new Vector3(), up: new Vector3(), focus: new Vector3() }),
    [],
  );
  const debug = useMemo(() => debugOn(), []);
  const introMesh = useRef<Mesh>(null);
  const introPoints = useRef<Points>(null);

  useFrame(() => gl.info.reset(), -1);

  useFrame((state, dtRaw) => {
    const s = st.current;
    const sh = scene.shared;
    const dt = Math.min(dtRaw, 1 / 20);
    const now = state.clock.elapsedTime;
    clockOffset.current = performance.now() / 1000 - now;

    // Damp the camera independently of native scroll.
    const target = journey.u;
    // The loop's wrap (scroll.ts): the scroll went from the route's end back to its start, the same frame; the damped
    // position goes with it, so the camera carries straight on from the opening frame (no sweep back down the route).
    if (journey.laps !== s.laps) {
      s.u -= (journey.laps - s.laps) * t.total;
      s.laps = journey.laps;
    }
    if (journey.snap || reduced) {
      s.u = target;
      journey.snap = false;
    } else s.u = MathUtils.damp(s.u, target, 4.5, dt);
    // (Just after a wrap the eased position may still be behind the start: those frames are the loop's last vh.)
    const u = s.u < 0 && s.laps > 0 ? s.u + t.total : s.u;
    const te = t.entries.find((e) => u < e.end) ?? t.entries[t.entries.length - 1]!;
    if (te.index !== s.index) {
      s.index = te.index;
      loadAround(te.index);
    }

    // Landmark frames (the camera rig and the update share them).
    const settledBase = Math.abs(u - journey.u) < 3 && journey.retune === 0;
    const uLive = u;
    const frame = (e: TimelineEntry, u = uLive): LandmarkFrame => {
      const approach = e.dwellStart > e.start ? MathUtils.clamp((u - e.start) / (e.dwellStart - e.start), 0, 1) : 1;
      const dwell = MathUtils.clamp((u - e.dwellStart) / Math.max(1, e.end - e.dwellStart), 0, 1);
      const active = u >= e.start && u < e.end;
      return {
        u,
        entry: e,
        approach,
        dwell: u < e.dwellStart ? 0 : u >= e.end ? 1 : Math.min(dwell, 0.9999),
        active,
        settled: active && settledBase && u >= e.dwellStart + 10 && u <= e.end - 30,
        time: now,
        dt,
        reduced,
        hovered: ray.hovered === e.entry.id,
        camera,
        pixelRatio: gl.getPixelRatio(),
        live: u === uLive,
      };
    };

    // Camera on the path (portrait framing on tall screens), the landmark's rig, a small cursor parallax.
    const aspect = size.width / size.height;
    const path = aspect < 0.9 ? scene.paths.portrait : scene.paths.desktop;
    /** The camera the route and the active landmark's rig give at journey position uu (no panel, no parallax). */
    // (The near plane the rig asks for at the pose just sampled: a desk at arm's length, Memorial's CAIR.)
    let poseNear = 1;
    let poseStill = 0;
    const poseAt = (uu: number, pos: Vector3, target: Vector3) => {
      let f = path.sample(uu, pos, target, terrain.at);
      const en = t.entries.find((e) => uu < e.end) ?? t.entries[t.entries.length - 1]!;
      const rig = landmarkOf(en.entry);
      poseNear = 1;
      poseStill = 0;
      if (rig?.camera) {
        const shot = { pos, target, fov: f, near: 1, still: 0 };
        rig.camera(frame(en, uu), shot);
        f = shot.fov;
        poseNear = shot.near;
        poseStill = shot.still;
        const floor = terrain.at(pos.x, pos.z) + path.clearance;
        if (pos.y < floor) pos.y = floor;
      }
      return f;
    };
    let fov = poseAt(u, desired.pos, desired.target);
    const near = poseNear;
    const still = poseStill;
    if (debug) {
      // ?debug: the current stop's fitted subject (route.ts `fit`) as the live camera sees it, in CSS px: its bounds,
      // the safe area it was solved for, the teaser's text now, and whether the subject is cropped or under the teaser.
      // The city's data for the skyline check (the same cached load the city stops use).
      if (!debugCity.loading) {
        debugCity.loading = true;
        // (Every region's buildings: downtown and the campus.)
        void import('./city/city')
          .then((m) => Promise.all(['downtown', 'campus'].map((r) => m.loadCity(r))))
          .then(([d, c]) => (debugCity.data = { ...d!, buildings: [...d!.buildings, ...c!.buildings], tanks: [...d!.tanks, ...c!.tanks], piers: [...d!.piers, ...c!.piers] }));
      }
      (journey as unknown as { fitCheck: () => unknown }).fitCheck = () => {
        const shot = t.shots.find((x) => x.anchor.id === te.entry.id && (aspect < 0.9 ? (x.mobile?.fit ?? (x.mobile?.pos ? undefined : x.fit)) : x.fit));
        const fit = shot && (aspect < 0.9 ? (shot.mobile?.fit ?? shot.fit) : shot.fit);
        if (!fit) return null;
        const a = scene.anchors.get(te.entry.id)!;
        camera.updateMatrixWorld();
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (const v of fit.subject) {
          const p = resolve(v, a).project(camera);
          const x = ((p.x + 1) / 2) * size.width;
          const y = ((1 - p.y) / 2) * size.height;
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
        const r = (q: { x0: number; y0: number; x1: number; y1: number } | null) => q && [q.x0, q.y0, q.x1, q.y1].map((n) => Math.round(n));
        const av = journey.avoid;
        // The skyline under the teaser at rest (buildings, tanks, terrain): its highest point over the teaser's columns,
        // and the clear gap between the teaser's last line and it (route.ts `teaser: 'top'` stops want SKY_GAP).
        const rest = teaserRest(te.entry.id);
        const sky = rest ? skylineY(camera as PerspectiveCamera, size, rest.x0, rest.x1, terrain.at, debugCity.data) : Infinity;
        const skyline = rest
          ? { y: Number.isFinite(sky) ? Math.round(sky) : null, teaserBottom: Math.round(rest.y1), gap: Number.isFinite(sky) ? Math.round(sky - rest.y1) : null, ok: sky - rest.y1 >= SKY_GAP, city: !!debugCity.data }
          : null;
        // A landmark's own framing check (the port: its action centred once the teaser has gone).
        const action = (journey as unknown as { __action?: () => { x: number; y: number; required: boolean; ok: boolean } | null }).__action?.() ?? null;
        const cropped = x0 < 0 || y0 < 0 || x1 > size.width || y1 > size.height;
        const underTeaser = !!av && x0 < av.x1 && av.x0 < x1 && y0 < av.y1 && av.y0 < y1;
        (journey as unknown as { __scene: unknown }).__scene = threeScene;
        (journey as unknown as { __cam: unknown }).__cam = camera;
        return {
          entry: te.entry.id,
          /** Every hard check together: the arrival fit's subject (cropped, under the teaser) or the landmark's, the skyline. */
          // (Within a landmark's dwell its own check replaces the arrival fit's: the camera has moved on from it.)
          ok: (action ? action.ok : !cropped && !underTeaser) && (te.entry.kind === 'end' || te.entry.teaser !== 'top' || (skyline?.ok ?? true)),
          action,
          subject: r({ x0, y0, x1, y1 }),
          safe: r(safeArea(te.entry.id, fit.region)),
          teaser: r(av),
          cropped,
          underTeaser,
          /** The camera relative to the anchor (x, height above the sea, z), metres. */
          camera: [desired.pos.x - a.x, desired.pos.y, desired.pos.z - a.z].map((n) => Math.round(n * 10) / 10),
          fov: Math.round(camera.fov * 10) / 10,
          skyline,
        };
      };
      // ?debug: the shot's transition, sampled through the same path and rigs from before the firing to
      // the arrival, at this viewport: the camera's distance to the splash, the ball on screen, the
      // camera's ground clearance, its glide after the splash and where the radar's centre lies.
      // ?debug: the sampled camera pose at journey position u (as traceShot samples it: the scroll's, every beat caught
      // up), for comparing the walk between versions.
      // ?debug: the ground as drawn (metres over the sea) at x, z metres from an entry's anchor (default: the tower).
      (journey as unknown as { __groundAt: (x: number, z: number, id?: string) => number }).__groundAt = (x, z, id = 'cabot-tower') => {
        const a = scene.anchors.get(id)!;
        return terrain.at(a.x + x, a.z + z);
      };
      // ?debug: the building (OSM id, kind, metres below its roof) the live camera stands in, or null (the jump checks).
      (journey as unknown as { __inside: () => unknown }).__inside = () => {
        if (debugCity.data && !debugCity.solids) debugCity.solids = solidsOf(debugCity.data, terrain.at);
        const p = camera.position;
        return debugCity.solids ? insideSolid(debugCity.solids, p.x, p.y, p.z) : 'no-city';
      };
      (journey as unknown as { __anchor: (id: string) => unknown }).__anchor = (id) => scene.anchors.get(id);
      // ?debug: the world's scroll-driven state (the loop's check, scripts/journey-reentry.mjs --phase=loop: the frame
      // before the wrap and the frame after it hold the same): the shared sky and fog, the light, the terrain's fronts and
      // wire, which terrain mesh, and which landmarks and city layers are drawn.
      (journey as unknown as { __worldState: () => unknown }).__worldState = () => {
        const r = (v: number) => +v.toFixed(5);
        const lu = scene.land.uniforms;
        const shown: string[] = [];
        // (Drawn: a visible mesh, points or line under a visible root, with a visible material (not a click target) and
        // its bounds in the camera's view (not parked out of sight).)
        const fr = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const sp = new Sphere();
        for (const [id, lm] of loaded.current) {
          if (lm === 'loading' || !lm.root.visible) continue;
          let drawn = false;
          lm.root.traverseVisible((o) => {
            const k = o as unknown as { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isInstancedMesh?: boolean; geometry?: BufferGeometry; material?: { visible: boolean } | { visible: boolean }[] };
            const mats = Array.isArray(k.material) ? k.material : k.material ? [k.material] : [];
            if (!(k.isMesh || k.isPoints || k.isLine) || !mats.some((m) => m.visible) || !k.geometry) return;
            const g = k.geometry as unknown as { instanceCount?: number; drawRange: { count: number } };
            if (g.instanceCount === 0 || g.drawRange.count === 0 || (k.isInstancedMesh && (o as unknown as { count: number }).count === 0)) return;
            // (Instanced or shader-placed geometry: no CPU bounds to go by, counted as drawn.)
            if (k.isInstancedMesh || (k.geometry as unknown as { isInstancedBufferGeometry?: boolean }).isInstancedBufferGeometry || o.frustumCulled === false) {
              drawn = true;
              return;
            }
            if (!k.geometry.boundingSphere) k.geometry.computeBoundingSphere();
            sp.copy(k.geometry.boundingSphere!).applyMatrix4(o.matrixWorld);
            if (fr.intersectsSphere(sp)) drawn = true;
          });
          if (drawn) shown.push(id);
        }
        return {
          fog: r(sh.uFogDensity.value),
          haze: sh.uHaze.value.toArray().map(r),
          fogColour: sh.uFog.value.toArray().map(r),
          ink: sh.uInk.value.toArray().map(r),
          wire: sh.uWire.value.toArray().map(r),
          light: sh.uLightDir.value.toArray().map(r),
          land: ['uDraw', 'uScan', 'uBuild', 'uLineWidth'].map((k) => r(lu[k]!.value as number)),
          tiles: scene.tiles.group.visible,
          landmarks: shown.sort(),
          city: scene.stage.children.filter((c) => c.visible).length,
          orbit: ORBIT.on,
        };
      };
      (journey as unknown as { __poseAt: (u: number) => number[] }).__poseAt = (u: number) => {
        const p = new Vector3();
        const q = new Vector3();
        const fov = poseAt(u, p, q);
        return [p.x, p.y, p.z, q.x, q.y, q.z, fov];
      };
      journey.traceShot = (n = 240, stop?: string) => {
        // A stop's approach and dwell (J3+): the camera's distance to its anchor must never increase.
        if (stop) {
          // 'loop' (J4d step B, route.ts LOOP): the orbit from the contact card back to the opening frame, which only
          // ever steps forward along its own view (no distance rule: it circles the tower); 'contact' stops where it begins.
          const lp = t.loop;
          const isLoop = stop === 'loop';
          if (isLoop && !lp) throw new Error('traceShot: the route has no loop');
          const te = t.entries.find((e) => e.entry.id === (isLoop ? 'contact' : stop));
          if (!te) throw new Error(`traceShot: no built entry '${stop}'`);
          const from = isLoop ? lp!.start : te.start;
          const to = isLoop ? lp!.end : lp && te.entry.id === 'contact' ? lp.start : te.end;
          const a = scene.anchors.get(te.entry.id)!;
          const p = new Vector3();
          const q = new Vector3();
          const prev = new Vector3();
          const samples: StopSample[] = [];
          let worst = 0;
          let at: number | null = null;
          let minClear = Infinity;
          // A tracking dwell (route.ts \`track\`): the distance rule covers the approach; in the dwell the camera's
          // position along the track must never fall.
          const track = te.entry.kind === 'stop' ? te.entry.track : undefined;
          const axis = track && new Vector3(track[0], 0, track[1]).normalize();
          // A walked dwell (route.ts \`walk\`): the camera's position along the path (its nearest point, searched on
          // from the last) must never fall.
          const walk = te.entry.kind === 'stop' ? te.entry.walk?.map(([x, z]) => [a.x + x, a.z + z] as const) : undefined;
          let walkS = 0;
          let walkK = 0;
          // Approved stretches that back away against the view (route.ts \`walkBack\`: Memorial's pull-back from the study,
          // the lean back at the CAIR desk): left out of both walk checks; the position along the path is taken up again
          // from where each ends.
          const wbs = (te.entry.kind === 'stop' ? te.entry.walkBack : undefined) ?? [];
          const spans = wbs.map(([a0, b0]) => {
            const A = te.cues[a0];
            const B = te.cues[b0];
            if (A === undefined || B === undefined) throw new Error(`traceShot: ${te.entry.id}'s walkBack names a missing cue`);
            return [A, B] as const;
          });
          const exempt = (u0: number) => spans.some(([A, B]) => u0 > A && u0 <= B);
          // Approved stretches of the approach that move away from the anchor (route.ts \`awayOk\`: Queen's Battery's
          // swing round Cabot Tower): the distance rule is left out over each and for the first step after it.
          const aways = ((te.entry.kind === 'stop' ? te.entry.awayOk : undefined) ?? []).map(([a0, b0]) => {
            const A = te.cues[a0];
            const B = te.cues[b0];
            if (A === undefined || B === undefined) throw new Error(`traceShot: ${te.entry.id}'s awayOk names a missing cue`);
            return [A, B] as const;
          });
          const away = (u0: number, u1: number) => aways.some(([A, B]) => (u1 > A && u1 <= B) || (u0 >= A && u0 <= B));
          const walkAlong = (x: number, z: number, wide = false) => {
            if (!walk) return 0;
            let best = Infinity;
            let at = walkS;
            let cum = 0;
            for (let k = 0; k + 1 < walk.length; k++) {
              const [ax, az] = walk[k]!;
              const [bx, bz] = walk[k + 1]!;
              const L = Math.hypot(bx - ax, bz - az);
              if (k >= walkK - 1 && (wide || k <= walkK + 3)) {
                const tt = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (L * L)));
                const d = Math.hypot(x - ax - (bx - ax) * tt, z - az - (bz - az) * tt);
                if (d < best) {
                  best = d;
                  at = cum + tt * L;
                  walkK = k;
                }
              }
              cum += L;
            }
            return at;
          };
          let back = 0;
          let backAt: number | null = null;
          // Never inside a building below its roof (the city's buildings and tanks, both regions), checked at four
          // sub-steps per sample so a fast pass through a narrow one is still caught.
          if (debugCity.data && !debugCity.solids) debugCity.solids = solidsOf(debugCity.data, terrain.at);
          const solids = debugCity.solids;
          const inBuilding: { u: number; id: number; kind: string; below: number }[] = [];
          // An approved interior (route.ts \`interior\`: Memorial's University Centre hall and light well): inside it the
          // camera is in that building by design.
          const interior = te.entry.interior;
          const inInterior = (id: number, x: number, z: number) =>
            !!interior && id === interior.building && interior.rings.some((r) => {
              let c = false;
              for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
                const [xi, zi] = r[i]!;
                const [xj, zj] = r[j]!;
                if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
              }
              return c;
            });
          /** The least height over a roof the camera passes above (m; Infinity when it never crosses one). */
          const roofClear = { m: Infinity, u: null as number | null, id: null as number | null };
          const sub = new Vector3();
          const subT = new Vector3();
          for (let i = 0; i <= n; i++) {
            const uu = from + ((to - from) * i) / n;
            if (solids)
              for (let j = i ? 3 : 0; j >= 0; j--) {
                const us = uu - ((to - from) * j) / (n * 4);
                poseAt(us, sub, subT);
                const hit = insideSolid(solids, sub.x, sub.y, sub.z);
                if (hit && !inInterior(hit.id, sub.x - a.x, sub.z - a.z)) inBuilding.push({ u: +us.toFixed(2), ...hit });
                const roof = roofAt(solids, sub.x, sub.z);
                if (roof && sub.y - roof.y < roofClear.m) Object.assign(roofClear, { m: +(sub.y - roof.y).toFixed(2), u: +us.toFixed(2), id: roof.id });
              }
            poseAt(uu, p, q);
            const dist = Math.hypot(p.x - a.x, p.z - a.z);
            const along = axis ? (p.x - a.x) * axis.x + (p.z - a.z) * axis.z : 0;
            const view = q.clone().sub(p).normalize();
            const clear = p.y - terrain.at(p.x, p.z);
            minClear = Math.min(minClear, clear);
            const last = samples[i - 1];
            const ex = exempt(uu);
            // (Over the exempt stretch the nearest point is searched on along the whole rest of the path: backing away
            // past where it came in, the next few segments are not where it is.)
            const onWalk = walk && uu >= te.dwellStart ? walkAlong(p.x, p.z, ex) : 0;
            if (walk && !ex && uu >= te.dwellStart && last && last.u >= te.dwellStart && !exempt(last.u) && walkS - onWalk > back) {
              back = walkS - onWalk;
              backAt = uu;
            }
            if (walk && uu >= te.dwellStart) walkS = ex ? onWalk : Math.max(walkS, onWalk);
            if (last && !isLoop && (!(axis || walk) || uu <= te.dwellStart) && !away(last.u, uu) && dist - last.dist > worst) {
              worst = dist - last.dist;
              at = uu;
            }
            if (last && axis && last.u >= te.dwellStart && uu <= (te.cues.done ?? te.end) && last.along! - along > back) {
              back = last.along! - along;
              backAt = uu;
            }
            samples.push({ u: uu, dist, dist3: Math.hypot(p.x - a.x, p.y - a.ground, p.z - a.z), y: p.y, clear, forward: i > 0 && !ex ? p.clone().sub(prev).dot(view) : 0, along });
            prev.copy(p);
          }
          const lane = axis || walk ? { worstBack: back, at: backAt } : undefined;
          // A walk also never steps backwards against the view (the most negative step along it, m).
          const backStep = walk || isLoop ? Math.min(0, ...samples.filter((x) => isLoop || x.u > te.dwellStart).map((x) => x.forward)) : 0;
          return {
            stop,
            from,
            to,
            samples,
            worstIncrease: worst,
            at,
            lane,
            backStep,
            minClear,
            // (null: the city's data has not loaded yet; call again.)
            inBuilding: solids ? inBuilding : null,
            roofClear,
            // (The loop's orbit is Cabot Tower's rig: unloaded (traced from far off), the samples are the bare route spline.)
            ...(isLoop ? { rig: !!landmarkOf(te.entry) } : {}),
            pass: worst <= 0.01 && back <= 0.01 && backStep >= -0.01 && !!solids && inBuilding.length === 0 && (!isLoop || !!landmarkOf(te.entry)),
          };
        }
        const span = flightSpan(t);
        const arrive = t.entries.find((e) => e.entry.id === 'harbour')!.dwellStart;
        const muzzle = flight.muzzle ?? SPLASH;
        const p = new Vector3();
        const q = new Vector3();
        const b = new Vector3();
        const prev = new Vector3();
        const probe = new PerspectiveCamera(50, aspect, 0.5, 20000);
        const out: ShotSample[] = [];
        for (let i = 0; i <= n; i++) {
          const uu = span.fire - 10 + ((arrive + 10 - (span.fire - 10)) * i) / n;
          const f = effectiveFov(poseAt(uu, p, q), aspect);
          probe.fov = f;
          probe.position.copy(p);
          probe.lookAt(q);
          probe.updateProjectionMatrix();
          probe.updateMatrixWorld();
          const sb = progress(span, uu);
          let ball: ShotSample['ball'] = null;
          if (uu >= span.fire && sb > 0 && sb < 1) {
            trajectory(muzzle, sb, b);
            const dist = b.distanceTo(p);
            const front = b.clone().applyMatrix4(probe.matrixWorldInverse).z < 0;
            b.project(probe);
            ball = { x: b.x, y: b.y, px: ballPx(dist, f, size.height, size.width), inFrame: front && Math.abs(b.x) <= 1 && Math.abs(b.y) <= 1 };
          }
          const view = q.clone().sub(p).normalize();
          const step = i > 0 ? p.clone().sub(prev) : new Vector3();
          out.push({
            u: uu,
            dist: p.distanceTo(SPLASH),
            s: sb,
            ball,
            y: p.y,
            clear: p.y - terrain.at(p.x, p.z),
            forward: step.dot(view),
            rise: step.y,
            radarZ: SPLASH.clone().applyMatrix4(probe.matrixWorldInverse).z,
          });
          prev.copy(p);
        }
        return out;
      };
    }
    // The chapter panel's framing: the landmark moves into the clear part of the frame.
    const open = journey.dialog?.kind === 'chapter' ? scene.panels.get(journey.dialog.entry ?? '') : undefined;
    const k = reduced ? (open ? 1 : 0) : s.panel + ((open ? 1 : 0) - s.panel) * (1 - Math.exp(-dt * 2.4));
    s.panel = k;
    if (k > 0.001 && (open || s.lastPanel)) {
      const p = open ?? s.lastPanel!;
      const shot = aspect < 0.9 ? p.mobile : p.desktop;
      if (open) s.lastPanel = open;
      const e = k * k * (3 - 2 * k);
      desired.pos.lerp(shot.pos, e);
      desired.target.lerp(shot.target, e);
      fov = MathUtils.lerp(fov, shot.fov, e);
    }
    // ?debug: a fixed review pose (reference-photo comparisons): journey.__pose = { entry, pos, target, fov }, x and z in
    // metres from that entry's anchor, y in the scene's (metres above the sea).
    const pose = debug ? (journey as unknown as { __pose?: { entry: string; pos: number[]; target: number[]; fov: number } }).__pose : undefined;
    const pa = pose && scene.anchors.get(pose.entry);
    if (pose && pa) {
      desired.pos.set(pa.x + pose.pos[0]!, pose.pos[1]!, pa.z + pose.pos[2]!);
      desired.target.set(pa.x + pose.target[0]!, pose.target[1]!, pa.z + pose.target[2]!);
      fov = pose.fov;
    }
    const pointer = journey.pointer;
    const pk = 1 - Math.exp(-dt * 2.2);
    s.par.x += ((pointer.active && !reduced ? pointer.x : 0) - s.par.x) * pk;
    s.par.y += ((pointer.active && !reduced ? pointer.y : 0) - s.par.y) * pk;
    camera.position.copy(desired.pos);
    camera.lookAt(desired.target);
    if (!reduced) {
      const a = scene.anchors.get(te.entry.id)!;
      desired.focus.set(a.x, a.ground + 20, a.z);
      // Past the intro, close shots keep the parallax to their own scale.
      const near = te.index > 0 ? desired.pos.distanceTo(desired.target) : Infinity;
      // A long lens magnifies the sway: keep its on-screen size that of a 46° lens.
      const lens = Math.min(1, Math.tan(MathUtils.degToRad(fov) / 2) / Math.tan(MathUtils.degToRad(23)));
      const reach = Math.min(Math.min(desired.pos.distanceTo(desired.focus), near) * 0.035, 22) * lens * (1 - still);
      desired.right.setFromMatrixColumn(camera.matrix, 0);
      desired.up.setFromMatrixColumn(camera.matrix, 1);
      camera.position.addScaledVector(desired.right, s.par.x * reach).addScaledVector(desired.up, s.par.y * reach * 0.6);
      camera.lookAt(desired.target);
    }
    // Portrait screens: widen the vertical FOV so the horizontal framing roughly matches
    // a 16:10 desktop (capped, to avoid fisheye at very tall aspects). The lab's rule.
    if (aspect < 1.6) {
      const kk = 1.6 / Math.max(aspect, 0.78);
      fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(fov) / 2) * kk));
    }
    if (Math.abs(camera.fov - fov) > 0.01 || camera.near !== near) {
      camera.fov = fov;
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    camera.userData.height = size.height;
    if (debug) Object.assign(journey, { __camera: camera.position, __u: u, __s: progress(flightSpan(t), u), __gl: gl, __scene: threeScene, __cam: camera });
    // The HUD's RANGE during the shot (the ball's horizontal distance to the splash), emitted when it changes.
    {
      const span = flightSpan(t);
      const sb = progress(span, u);
      const on = flight.muzzle !== null && (u >= span.fire || flight.lead > 0) && u < span.splash && sb < 1;
      const m = on ? Math.round(rangeAt(flight.muzzle!, sb) / 10) * 10 : null;
      if (m !== s.range) {
        s.range = m;
        journey.emit('range', m);
      }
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
    sh.uFogDensity.value = track(t.fog, u);
    scene.banks.amount = track(t.banks, u);

    // The fog bank behind an open HUD dialog; the full-screen retune during a jump.
    const bankTo = journey.dialog ? 1 : 0;
    s.bank = reduced ? bankTo : s.bank + (bankTo - s.bank) * (1 - Math.exp(-dt * 3.2));
    const side = size.width <= 640 || aspect < 0.9 ? 1 : 0;
    scene.fogBank.set(s.bank, journey.retune, side, aspect);
    // Behind an open station card (Memorial's): the fog in its box (a phone's bottom sheet: the side bank above).
    const card = journey.card;
    s.card = reduced ? (card ? 1 : 0) : s.card + ((card ? 1 : 0) - s.card) * (1 - Math.exp(-dt * 5));
    if (card) s.cardBox = [card.x0 / size.width, 1 - card.y1 / size.height, card.x1 / size.width, 1 - card.y0 / size.height];
    scene.fogBank.setRect(s.card, ...s.cardBox);

    // Hover probe (after the camera moved).
    (ray as { probe?: () => void }).probe?.();

    // Landmarks. (Those the loop's un-build hid last frame are shown again first: each decides for itself, then the
    // un-build below.)
    for (const id of loopHidden.current) {
      const lm = loaded.current.get(id);
      if (lm && lm !== 'loading') lm.root.visible = true;
    }
    loopHidden.current.clear();
    scene.tower.update(frame(t.entries[0]!));
    for (const [id, lm] of loaded.current) {
      if (lm === 'loading') continue;
      const e = t.entries.find((x) => x.entry.id === id);
      if (e) lm.update(frame(e));
    }
    // The loop's un-build (route.ts LOOP): every landmark but the towers' and the sky's goes as the terrain's scan front
    // retreats past its anchor (the ground under it turning back to wire), so the opening frame holds none of them.
    {
      const lp = t.loop;
      const back = lp ? loopUnbuild(lp, u) : 0;
      const front = back > 0 ? scanFront(loopQ(back)) : Infinity;
      const o = scene.anchors.get(t.entries[0]!.entry.id)!;
      for (const [id, lm] of loaded.current) {
        if (lm === 'loading' || id === 'contact' || id === 'night-sky') continue;
        const a = scene.anchors.get(id);
        if (!a) continue;
        const gone = Math.hypot(a.x - o.x, a.z - o.z) > front;
        if (gone) {
          lm.root.visible = false;
          loopHidden.current.add(id);
        }
      }
    }
    // Above the cloud layer the night sky's orbit scene stands in for the world (orbit-pass.ts): none of it is drawn.
    threeScene.visible = !ORBIT.on;

    // Terrain: the lab's mesh through the intro; the LOD tiles after it, once ready.
    if (outerIn.current) {
      const ls = lastSelect.current;
      const moved = Math.hypot(camera.position.x - ls.x, camera.position.z - ls.z) > 60;
      if (ls.force || ls.index !== te.index || moved) {
        ls.force = false;
        ls.index = te.index;
        ls.x = camera.position.x;
        ls.z = camera.position.z;
        const foci: Focus[] = [];
        for (let i = Math.max(0, te.index - 1); i <= Math.min(t.entries.length - 1, te.index + 1); i++) {
          const en = t.entries[i]!.entry;
          const a = scene.anchors.get(en.id)!;
          const detail = en.kind !== 'end' ? en.detail : undefined;
          const spacing = detail === 'close' ? 1 : detail === 'fine' ? 2 : 4;
          foci.push({ x: a.x, z: a.z, spacing });
          // A walked stop (route.ts `walk`): its detail along the whole walk, not only round the anchor, so the ground
          // under the eye is as fine at the far end, and the tiles don't change as the camera walks (the LOD swaps
          // sank and lifted the paths and banks drawn just above it).
          if (en.kind === 'stop' && en.walk) for (const [x, z] of en.walk) foci.push({ x: a.x + x, z: a.z + z, spacing });
        }
        const lift = Math.max(0, camera.position.y - terrain.at(camera.position.x, camera.position.z) - 40);
        foci.push({ x: camera.position.x, z: camera.position.z, spacing: 8, lift });
        scene.tiles.select(foci);
      }
    }
    // (The lab's mesh again from the loop's un-build on: the opening frame is drawn on it.)
    const useTiles = scene.tiles.ready && u >= t.entries[0]!.end && !(t.loop && u >= t.loop.unbuild[0]);
    scene.tiles.group.visible = useTiles;
    if (introMesh.current) introMesh.current.visible = !useTiles;
    if (introPoints.current) introPoints.current.visible = !useTiles;
    journey.stats.tiles = useTiles ? scene.tiles.group.children.length : 0;
  });

  // After the composer: stats, and the ready signal once real frames are on screen.
  useFrame((_, dt) => {
    const s = st.current;
    const info = gl.info.render;
    journey.stats.calls = info.calls;
    journey.stats.triangles = info.triangles;
    journey.stats.points = info.points;
    journey.stats.dpr = gl.getPixelRatio();
    s.frames++;
    s.acc += dt;
    if (s.acc >= 0.5) {
      journey.stats.fps = s.frames / s.acc;
      s.frames = 0;
      s.acc = 0;
    }
    if (!s.ready && ++s.readyFrames >= 3) {
      s.ready = true;
      onReady();
      // The rest of the city's terrain, now that the first screen is up.
      const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 200));
      idle(() => terrain.worker.postMessage({ type: 'outer' } satisfies ToWorker));
    }
    if (reduced && s.readyFrames < 3) invalidate();
  }, 2);

  return (
    <>
      <Sky shared={scene.shared} />
      <mesh ref={introMesh} geometry={scene.introGeo} material={scene.land} frustumCulled={false} />
      <points ref={introPoints} geometry={scene.pointsGeo} material={scene.points} frustumCulled={false} />
      <primitive object={scene.tiles.group} />
      <mesh rotation-x={-Math.PI / 2} position-y={0} material={scene.water} renderOrder={1}>
        <planeGeometry args={[40000, 40000, 1, 1]} />
      </mesh>
      <primitive object={scene.tower.root} />
      <primitive object={scene.stage} />
      <group ref={group} />
      <Atmosphere fog={scene.fog} banks={scene.banks} bank={scene.fogBank} />
      <Resize shared={scene.shared} size={size} />
    </>
  );
}

function Sky({ shared }: { shared: Shared }) {
  const geo = useMemo(() => new SphereGeometry(1, 32, 16), []);
  const mat = useMemo(() => skyMaterial(shared), [shared]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={-1} />;
}

/** Keeps uResolution right under demand rendering too. */
function Resize({ shared, size }: { shared: Shared; size: { width: number; height: number } }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.getDrawingBufferSize(shared.uResolution.value);
  }, [gl, shared, size]);
  return null;
}

/** The lab's post stack: harbour fog and the banks on the water, the late layer (smoke, spray, tags), the fog bank, then bloom and grading. */
function Atmosphere({ fog, banks, bank }: { fog: HarbourFog; banks: FogBanks; bank: FogBank }) {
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
    composer.addPass(new EffectPass(camera, fog, banks));
    // Smoke and spray after the depth-based fog (see late-pass.ts), under the fog bank.
    composer.addPass(new LatePass(composer, scene, camera));
    // The night sky: the cloud layer, and the orbit scene in place of the world above it (orbit-pass.ts).
    composer.addPass(new OrbitPass());
    // ?debug: journey.nanCheck() counts non-finite pixels here (late-pass.ts NanProbe).
    if (debugOn()) {
      const probe = new NanProbe();
      composer.addPass(probe);
      (journey as unknown as { nanCheck: () => Promise<unknown> }).nanCheck = () =>
        new Promise((res) => {
          probe.request = res;
          journey.invalidate();
        });
    }
    composer.addPass(new EffectPass(camera, bank));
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
  }, [gl, scene, camera, fog, banks, bank]);
  useEffect(() => {
    ref.current?.setSize(size.width, size.height);
  }, [size]);
  useFrame((_, dt) => ref.current?.render(dt), 1);
  return null;
}

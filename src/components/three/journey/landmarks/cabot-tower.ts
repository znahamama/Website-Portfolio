import { CircleGeometry, Group, MathUtils, Mesh, PlaneGeometry, Vector3 } from 'three';
import { introQ } from '../../../../journey/route';
import {
  SIGNAL_BEARING,
  SIGNAL_HALF_ANGLE,
  structureMaterial,
  waveMaterial,
  windowMaterial,
} from '../../signal/materials';
import { buildTower, TOWER_ROTATION_Y } from '../../signal/tower';
import { nanSafe } from '../effects';
import { GRADE } from '../sky-grade';
import type { Landmark, LandmarkContext } from './types';

/**
 * Stop 0: Cabot Tower and the intro, exactly as the lab (/lab/signal/ at 3a9dfb4)
 * plays them. The reveal timing below is copied from the lab's SignalScene.tsx and
 * measured in lab progress (q = route.ts introQ(vh into the stop): the lab's keys on the journey's shorter intro), so the
 * first screens match the lab's frames in the same order. The lab's own files stay untouched.
 *
 * The intro owns the terrain's build: edges, scan, then stone, spreading out from
 * the tower. Past the intro everything stays built.
 */
const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
const remap = (a: number, b: number, x: number) => MathUtils.clamp((x - a) / (b - a), 0, 1);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/**
 * The loop's un-build (route.ts LOOP.unbuild): 0 before it, 1 at its end and on to the loop's end, where the intro's
 * progress is back at 0 (the opening's state). Shared by the city, the landmarks and the terrain's mesh (JourneyScene).
 */
export function loopUnbuild(lp: { start: number; end: number; unbuild: readonly [number, number] }, u: number) {
  if (u < lp.start || u > lp.end) return 0;
  return MathUtils.clamp((u - lp.unbuild[0]) / (lp.unbuild[1] - lp.unbuild[0]), 0, 1);
}

/**
 * The intro's progress at the un-build's `back` (0..1), paced so each part of the reveal gets its share: the far build
 * front comes in from the grid's corners (q 1 → 0.9), the stone retreats across the city to the tower (0.9 → 0.2), then
 * the tower's own stone, scan and edges go (0.2 → 0).
 */
export function loopQ(back: number) {
  if (back <= 0.15) return 1 - (0.1 * back) / 0.15;
  if (back <= 0.6) return 0.9 - (0.7 * (back - 0.15)) / 0.45;
  return Math.max(0, 0.2 - (0.2 * (back - 0.6)) / 0.4);
}

/** The terrain's scan front (metres from the tower's foot) at the intro's progress q, as update() sets it below with the
 * reveal settled: what the city and the landmarks retreat with during the loop's un-build. */
export function scanFront(q: number) {
  return loopFronts(q).scan;
}

/** The terrain's scan and solid fronts (metres from the tower's foot) at the intro's progress q, the reveal settled. */
export function loopFronts(q: number) {
  const phase = smooth(0.005, 0.19, q);
  const landBuild = 5500 * smooth(0.2, 0.52, q) ** 1.6;
  const beyond = 9000 * smooth(0.9, 1.0, q);
  const fill = smooth(0.66, 1.0, phase);
  return {
    scan: -60 + 220 * smooth(0.31, 0.7, phase) + landBuild + beyond,
    build: -70 + 220 * fill + landBuild * fill + beyond,
  };
}

export interface TowerLandmark extends Landmark {
  /** The lit window, for the harbour fog's light shaft. */
  lamp: { centre: Vector3; outward: Vector3; on: { value: number } };
}

export function createCabotTower(ctx: LandmarkContext): TowerLandmark {
  const { shared, tokens, anchor } = ctx;
  const ground = anchor.y;
  const tower = buildTower();
  const origin = new Vector3(anchor.x, ground, anchor.z);
  const towerMat = nanSafe(structureMaterial(shared, tokens.stone, { vertical: true, shade: true }));
  towerMat.uniforms.uOrigin!.value.set(origin.x, ground - 1, origin.z);
  const win = windowMaterial(shared);
  const wave = waveMaterial(shared);

  const toWorld = (v: Vector3) => v.clone().applyAxisAngle(new Vector3(0, 1, 0), TOWER_ROTATION_Y).add(origin);
  const lampCentre = toWorld(tower.window.centre);
  const lampOut = toWorld(tower.window.normal).sub(origin);
  const mastTop = toWorld(tower.mastTop);

  const root = new Group();
  const body = new Group();
  body.position.copy(origin);
  body.rotation.y = TOWER_ROTATION_Y;
  body.add(new Mesh(tower.body, towerMat));
  const winGeo = new PlaneGeometry(tower.window.width, tower.window.height);
  const winMesh = new Mesh(winGeo, win);
  winMesh.position.copy(tower.window.centre);
  winMesh.rotation.y = Math.atan2(tower.window.normal.x, tower.window.normal.z);
  body.add(winMesh);
  root.add(body);

  // Flat sector on the sea, under the mast, opening towards Cornwall.
  const sector = new CircleGeometry(1600, 48, SIGNAL_BEARING - SIGNAL_HALF_ANGLE, 2 * SIGNAL_HALF_ANGLE);
  sector.rotateX(-Math.PI / 2);
  wave.uniforms.uCentre!.value.set(mastTop.x, mastTop.z);
  const waves = new Mesh(sector, wave);
  waves.position.set(mastTop.x, 1.5, mastTop.z);
  waves.frustumCulled = false;
  waves.renderOrder = 3;
  root.add(waves);

  const s = { t0: -1, reveal: -1, emissionStart: -1 };
  const land = ctx.terrain.land.uniforms;
  const water = ctx.terrain.water.uniforms;
  const points = ctx.terrain.points.uniforms;

  return {
    root,
    picks: [],
    exit: lampCentre,
    lamp: { centre: lampCentre, outward: lampOut, on: win.uniforms.uOn! },
    update(f) {
      const now = f.time;
      if (s.t0 < 0) s.t0 = now;
      // Lab progress through the intro. In the loop's un-build (route.ts LOOP) it runs back from 1 to 0, so the world
      // returns to the opening's state (edges only) as the loop reaches the opening frame: the reveal reversed.
      const lp = ctx.timeline.loop;
      const back = lp ? loopUnbuild(lp, f.u) : 0;
      const q = back > 0 ? loopQ(back) : introQ(f.u - f.entry.start);
      // Scroll chooses the destination. Limit the phase speed in either direction
      // so a wheel fling still reads as edges, scan, then stone.
      const destination = smooth(0.005, 0.19, q);
      if (f.reduced || s.reveal < 0) s.reveal = destination;
      else s.reveal += MathUtils.clamp(destination - s.reveal, -f.dt / 1.45, f.dt / 1.45);
      const phase = s.reveal;
      const edge = smooth(0, 0.32, phase);
      const scan = smooth(0.31, 0.7, phase);
      const fill = smooth(0.66, 1.0, phase);
      const intro = f.reduced ? 1 : easeOut(remap(0.15, 2.2, now - s.t0));
      const draw = Math.max(intro, edge);
      const landBuild = 5500 * smooth(0.2, 0.52, q) ** 1.6;
      // Past the intro the build front runs past the far corners of the wider journey grid.
      const beyond = 9000 * smooth(0.9, 1.0, q);
      land.uDraw!.value = 5600 * draw * draw + beyond;
      land.uScan!.value = -60 + 220 * scan + landBuild + beyond;
      land.uBuild!.value = -70 + 220 * fill + landBuild * fill + beyond;
      const tu = towerMat.uniforms;
      tu.uDraw!.value = -1 + 28 * edge;
      tu.uScan!.value = -3 + 32 * scan;
      tu.uBuild!.value = -3 + 32 * fill;
      water.uDraw!.value = land.uDraw!.value;
      water.uBuild!.value = land.uBuild!.value;
      points.uDraw!.value = land.uDraw!.value;
      points.uBuild!.value = land.uBuild!.value;
      points.uPixelRatio!.value = f.pixelRatio;
      // (Out in Cabot Tower's morning: sky-grade.ts.)
      win.uniforms.uOn!.value = smooth(0.72, 1, phase) * (1 - GRADE.day);
      const strength = back > 0 ? 0 : smooth(0.72, 0.77, q) * (1 - smooth(0.94, 0.99, q));
      if (strength === 0) s.emissionStart = -1;
      else if (s.emissionStart < 0) s.emissionStart = now;
      wave.uniforms.uStrength!.value = strength;
      wave.uniforms.uPhase!.value = f.reduced ? 1.7 : (now - s.emissionStart) % 2.56;
      waves.visible = strength > 0;
    },
    dispose() {
      tower.body.dispose();
      winGeo.dispose();
      sector.dispose();
      towerMat.dispose();
      win.dispose();
      wave.dispose();
    },
  };
}

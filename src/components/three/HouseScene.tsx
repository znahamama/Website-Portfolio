import { Canvas, useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { ExtrudeGeometry, Shape, type Group } from 'three';
import { palette } from '../../lib/palette';

// From the site palette (src/lib/palette.ts).
const COLORS = {
  body: palette.red,
  roof: palette.line,
  trim: palette.fog,
  window: palette.mustard,
  door: palette.teal,
} as const;

// Body dimensions (x = width at the gable end, z = depth).
const W = 1.2;
const H = 1.1;
const D = 1.6;
const ROOF_H = 0.7;
const OVERHANG = 0.1;

function useRoofGeometry() {
  return useMemo(() => {
    const half = W / 2 + OVERHANG;
    const shape = new Shape();
    shape.moveTo(-half, 0);
    shape.lineTo(half, 0);
    shape.lineTo(0, ROOF_H);
    shape.closePath();
    const geo = new ExtrudeGeometry(shape, { depth: D + OVERHANG * 2, bevelEnabled: false });
    geo.translate(0, H, -(D / 2 + OVERHANG));
    return geo;
  }, []);
}

function House({ rotate }: { rotate: boolean }) {
  const group = useRef<Group>(null);
  const roof = useRoofGeometry();

  useFrame((_, delta) => {
    if (rotate && group.current) group.current.rotation.y += delta * 0.35;
  });

  const front = D / 2 + 0.021;
  const windows: [number, number][] = [
    [-0.3, 0.8],
    [0.3, 0.8],
    [0.3, 0.35],
  ];

  return (
    // Starting angle: a three-quarter view of the front, which is also the
    // resting view under reduced motion.
    <group ref={group} position={[0, -0.9, 0]} rotation={[0, 0.15, 0]}>
      <mesh position={[0, H / 2, 0]}>
        <boxGeometry args={[W, H, D]} />
        <meshStandardMaterial color={COLORS.body} flatShading />
      </mesh>
      <mesh geometry={roof}>
        <meshStandardMaterial color={COLORS.roof} flatShading />
      </mesh>
      {windows.map(([x, y]) => (
        <group key={`${x},${y}`} position={[x, y, front]}>
          <mesh>
            <boxGeometry args={[0.3, 0.34, 0.04]} />
            <meshStandardMaterial color={COLORS.trim} flatShading />
          </mesh>
          <mesh position={[0, 0, 0.012]}>
            <boxGeometry args={[0.22, 0.26, 0.03]} />
            <meshStandardMaterial color={COLORS.window} flatShading />
          </mesh>
        </group>
      ))}
      <mesh position={[-0.3, 0.25, front]}>
        <boxGeometry args={[0.26, 0.5, 0.04]} />
        <meshStandardMaterial color={COLORS.door} flatShading />
      </mesh>
    </group>
  );
}

export interface HouseSceneProps {
  /** prefers-reduced-motion: no automatic motion, render on demand only. */
  reducedMotion: boolean;
  /** False while the canvas is off-screen: stops the render loop entirely. */
  active: boolean;
  onReady: () => void;
}

export default function HouseScene({ reducedMotion, active, onReady }: HouseSceneProps) {
  const frameloop = !active ? 'never' : reducedMotion ? 'demand' : 'always';

  return (
    <Canvas
      flat
      dpr={[1, 1.5]}
      frameloop={frameloop}
      camera={{ position: [2.4, 1.6, 3.6], fov: 35 }}
      gl={{ antialias: true, powerPreference: 'low-power' }}
      onCreated={onReady}
    >
      <ambientLight intensity={0.9} />
      <directionalLight position={[3, 5, 4]} intensity={2} />
      <House rotate={!reducedMotion} />
    </Canvas>
  );
}

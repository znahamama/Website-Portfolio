import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '../../lib/motion';

// three + R3F live in this separate chunk. It is only downloaded when WebGL is available.
const HouseScene = lazy(() => import('./HouseScene'));

type Mode = 'fallback' | 'scene';

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Any error while loading or running the scene drops back to the static image. */
class SceneBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface HouseIslandProps {
  /** Accessible description of the scene (shared by the 3D view and the image). */
  label: string;
  /** Static stand-in, already base-prefixed (use withBase). */
  fallbackSrc: string;
}

/**
 * Smoke-test island. Server-rendered as the static image, so it works without
 * JS. On the client it upgrades to the 3D scene when WebGL is available, and
 * falls back to the image if WebGL is missing or the scene fails to load.
 */
export default function HouseIsland({ label, fallbackSrc }: HouseIslandProps) {
  const [mode, setMode] = useState<Mode>('fallback');
  const [ready, setReady] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const reducedMotion = usePrefersReducedMotion();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (hasWebGL()) setMode('scene');
  }, []);

  // Pause rendering while the scene is scrolled out of view.
  useEffect(() => {
    const el = root.current;
    if (!el || mode !== 'scene') return;
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry?.isIntersecting ?? true));
    io.observe(el);
    return () => io.disconnect();
  }, [mode]);

  const showImage = mode === 'fallback' || !ready;

  return (
    <div ref={root} role="img" aria-label={label} className="relative h-full w-full">
      <img
        src={fallbackSrc}
        alt=""
        width={800}
        height={600}
        decoding="async"
        className={`absolute inset-0 h-full w-full object-contain ${
          reducedMotion ? '' : 'transition-opacity duration-500'
        } ${showImage ? 'opacity-100' : 'opacity-0'}`}
      />
      {mode === 'scene' && (
        <div className="absolute inset-0">
          <SceneBoundary onError={() => setMode('fallback')}>
            <Suspense fallback={null}>
              <HouseScene reducedMotion={reducedMotion} active={onScreen} onReady={() => setReady(true)} />
            </Suspense>
          </SceneBoundary>
        </div>
      )}
    </div>
  );
}

import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '../../../lib/motion';
import { BEATS, initialProgressFromUrl, signal } from './state';
import type { TerrainMeta } from './terrain';

// three, R3F, postprocessing, Lenis and GSAP all live in this lazy chunk.
// It is only downloaded when WebGL is available.
const loadScene = () => import('./SignalScene');
const SignalScene = lazy(loadScene);

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

class SceneBoundary extends Component<{ onError: (e: unknown) => void; children: ReactNode }, { failed: boolean }> {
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

export interface SignalIslandProps {
  terrainUrl: string;
  terrainMeta: TerrainMeta;
  /** Still frame shown without WebGL or if the scene fails. Already base-prefixed. */
  stillSrc: string;
  label: string;
}

type Mode = 'still' | 'scene';

export default function SignalIsland({ terrainUrl, terrainMeta, stillSrc, label }: SignalIslandProps) {
  const reduced = usePrefersReducedMotion();
  const [mode, setMode] = useState<Mode>('still');
  const [load, setLoad] = useState(0);
  const [done, setDone] = useState(false);
  const [debug, setDebug] = useState(false);
  const [initialP, setInitialP] = useState<number | undefined>(undefined);
  const [motionKnown, setMotionKnown] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setDebug(params.has('debug'));
    setInitialP(initialProgressFromUrl());
    setMotionKnown(true);
    if (!hasWebGL()) {
      setDone(true);
      return;
    }
    setLoad(0.04);
    loadScene().then(
      () => setLoad((l) => Math.max(l, 0.25)),
      () => {
        setMode('still');
        setDone(true);
      },
    );
    setMode('scene');
  }, []);

  // Pointer: fine pointers only (no parallax from touch).
  useEffect(() => {
    if (reduced) {
      signal.pointer.active = false;
      return;
    }
    const fine = window.matchMedia('(pointer: fine)');
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !fine.matches) return;
      signal.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      signal.pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
      signal.pointer.active = true;
    };
    const onLeave = () => (signal.pointer.active = false);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [reduced]);

  const fail = (e: unknown) => {
    console.error('[signal] scene failed, showing the still image', e);
    setMode('still');
    setDone(true);
  };

  return (
    <>
      <div className="stage" role="img" aria-label={label}>
        {(mode === 'still' || !done) && <img src={stillSrc} alt="" decoding="async" />}
        {mode === 'scene' && motionKnown && (
          <div style={{ position: 'absolute', inset: 0 }}>
            <SceneBoundary onError={fail}>
              <Suspense fallback={null}>
                <SignalScene
                  terrainUrl={terrainUrl}
                  meta={terrainMeta}
                  reduced={reduced}
                  initialP={initialP}
                  onLoadProgress={(f) => setLoad((l) => Math.max(l, 0.25 + 0.65 * f))}
                  onReady={() => {
                    setLoad(1);
                    setDone(true);
                  }}
                />
              </Suspense>
            </SceneBoundary>
          </div>
        )}
      </div>
      <Loader progress={load} done={done} />
      {debug && mode === 'scene' && <DebugPanel />}
    </>
  );
}

function Loader({ progress, done }: { progress: number; done: boolean }) {
  const pct = String(Math.round(progress * 100)).padStart(3, '0');
  return (
    <div className="loader" data-done={done} aria-hidden={done} role="status" aria-live="polite">
      <div>
        <p className="mono" style={{ margin: 0 }}>
          <span className="accent">●</span> Receiving… <span style={{ color: 'var(--signal-paper)' }}>{pct}%</span>
        </p>
        <div className="loader-line">
          <span style={{ transform: `scaleX(${progress})` }} />
        </div>
      </div>
    </div>
  );
}

const ACCENTS = ['amber', 'lime', 'cyan'] as const;

function DebugPanel() {
  const [p, setP] = useState(signal.progress);
  const statsRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const s = signal.stats;
      if (statsRef.current)
        statsRef.current.textContent =
          `fps   ${s.fps.toFixed(0).padStart(4)}\ncalls ${String(s.calls).padStart(4)}\ntris  ${s.triangles.toLocaleString('en')}\n` +
          `pts   ${s.points.toLocaleString('en')}\ndpr   ${s.dpr.toFixed(2)}\np     ${signal.progress.toFixed(3)}`;
      setP((prev) => (Math.abs(prev - signal.progress) > 0.001 ? signal.progress : prev));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const go = (v: number) => {
    signal.scrollTo(v, true);
    signal.snap = true;
    signal.invalidate();
  };
  const accent = (name: string) => {
    document.documentElement.style.setProperty('--signal-accent', `var(--signal-accent-${name})`);
    const url = new URL(window.location.href);
    url.searchParams.set('accent', name);
    history.replaceState(null, '', url);
    signal.refreshTokens();
  };

  return (
    <div className="debug mono">
      <label>
        progress <span style={{ color: 'var(--signal-paper)' }}>{p.toFixed(2)}</span>
        <input type="range" min={0} max={1} step={0.005} value={p} onChange={(e) => go(Number(e.target.value))} />
      </label>
      <div>
        {BEATS.map((b) => (
          <button key={b} type="button" onClick={() => go(b)}>
            {b.toFixed(1)}
          </button>
        ))}
      </div>
      <div>
        {ACCENTS.map((a) => (
          <button key={a} type="button" onClick={() => accent(a)}>
            {a}
          </button>
        ))}
      </div>
      <pre ref={statsRef} style={{ margin: '0.5rem 0 0', font: 'inherit', textTransform: 'none' }} />
    </div>
  );
}

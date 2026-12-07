import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { signal } from './state';

/**
 * Scroll drives the story: the window scrolls natively (keyboard, scrollbar and
 * assistive tech keep working) and every scroll position maps to signal.progress.
 * With full motion, Lenis smooths wheel input so the text and HUD glide too; the
 * camera has its own damping in World. Under reduced motion there is no
 * smoothing, and each scroll event asks the demand frameloop for one frame.
 *
 * Two mappings from scroll position to progress:
 *  - 'lab':  scrollY / maxScroll over the whole page (the lab's fixed 500vh story).
 *  - 'home': piecewise linear between anchors measured from the DOM, so each
 *    section owns a span of progress and long content cannot stretch the intro.
 */
export type ScrollMode = 'lab' | 'home';

interface Anchor {
  y: number;
  p: number;
}

export interface ScrollOptions {
  mode: ScrollMode;
  initialP?: number;
  smooth: boolean;
}

/** Home anchors: scroll offsets (px) where progress is known. Strictly ascending in y. */
function homeAnchors(max: number): Anchor[] {
  const vh = innerHeight;
  const top = (id: string) => document.getElementById(id)!.getBoundingClientRect().top + scrollY;
  const beats = Array.from(document.querySelectorAll<HTMLElement>('#intro [data-beat]'));
  const last = beats[beats.length - 1]!;
  const raw: Anchor[] = [
    { y: 0, p: 0 },
    // The last intro beat (0.8) is centred in the viewport.
    { y: last.getBoundingClientRect().top + scrollY, p: Number(last.dataset.beat) },
    // The camera settles into the calm wide view as the first section arrives.
    { y: top('work') - vh * 0.45, p: 0.9 },
    // It barely moves while content is read...
    { y: top('end') - vh * 0.6, p: 0.93 },
    // ...then pulls back and up for the end.
    { y: max, p: 1 },
  ];
  const out: Anchor[] = [];
  for (const a of raw) {
    const prev = out[out.length - 1];
    if (!prev || a.y > prev.y + 1) out.push({ y: Math.min(a.y, max), p: a.p });
  }
  return out;
}

export function progressAt(anchors: Anchor[], y: number): number {
  if (y <= anchors[0]!.y) return anchors[0]!.p;
  for (let i = 1; i < anchors.length; i++) {
    const b = anchors[i]!;
    if (y <= b.y) {
      const a = anchors[i - 1]!;
      return a.p + ((y - a.y) / (b.y - a.y)) * (b.p - a.p);
    }
  }
  return anchors[anchors.length - 1]!.p;
}

export function scrollAt(anchors: Anchor[], p: number): number {
  if (p <= anchors[0]!.p) return anchors[0]!.y;
  for (let i = 1; i < anchors.length; i++) {
    const b = anchors[i]!;
    if (p <= b.p) {
      const a = anchors[i - 1]!;
      return a.y + ((p - a.p) / (b.p - a.p)) * (b.y - a.y);
    }
  }
  return anchors[anchors.length - 1]!.y;
}

export function startScroll({ mode, initialP, smooth }: ScrollOptions) {
  const beats = Array.from(document.querySelectorAll<HTMLElement>('[data-beat]'), (beat) => ({
    p: Number(beat.dataset.beat),
    hold: Number(beat.dataset.hold ?? 0.032),
    inner: beat.querySelector<HTMLElement>('.beat-inner')!,
  }));
  const text = document.querySelector<HTMLElement>('[data-progress-text]');
  const max = () => Math.max(1, document.documentElement.scrollHeight - innerHeight);
  let anchors: Anchor[] = [];
  const measure = () => {
    anchors = mode === 'home' ? homeAnchors(max()) : [];
  };
  const toProgress = () =>
    mode === 'home' ? progressAt(anchors, scrollY) : Math.min(1, Math.max(0, scrollY / max()));
  const toScroll = (p: number) => (mode === 'home' ? scrollAt(anchors, p) : p * max());

  const report = () => {
    const progress = toProgress();
    signal.progress = progress;
    const overall = Math.min(1, Math.max(0, scrollY / max()));
    const root = document.documentElement.style;
    root.setProperty('--progress', overall.toFixed(4));
    if (text) text.textContent = String(Math.round(overall * 100)).padStart(3, '0');
    if (smooth) {
      for (const { p, hold, inner } of beats) {
        const offset = (p - progress) * 5;
        const fade = Math.min(1, Math.max(0, (Math.abs(offset) - hold * 5) / 0.68));
        inner.style.opacity = String(1 - fade * fade);
        inner.style.transform = 'translateY(' + Math.sign(offset) * fade * 28 + 'px)';
      }
    }
    signal.invalidate();
  };

  const lenis = smooth ? new Lenis({ autoRaf: true, lerp: 0.085, wheelMultiplier: 0.9, anchors: mode === 'home' }) : null;
  signal.scrollTo = (p, immediate) => {
    const top = Math.round(toScroll(p));
    if (lenis) lenis.scrollTo(top, { immediate, force: true });
    else window.scrollTo({ top, behavior: immediate || !smooth ? 'instant' : 'smooth' });
    report();
  };
  const remeasure = () => {
    measure();
    report();
  };
  measure();
  if (initialP !== undefined) {
    history.scrollRestoration = 'manual';
    signal.scrollTo(initialP, true);
    signal.snap = true;
  }
  report();
  // Fonts and images change the layout after first paint, which moves the anchors.
  const resize = new ResizeObserver(remeasure);
  resize.observe(document.body);
  window.addEventListener('scroll', report, { passive: true });
  window.addEventListener('resize', remeasure);
  return () => {
    resize.disconnect();
    window.removeEventListener('scroll', report);
    window.removeEventListener('resize', remeasure);
    lenis?.destroy();
    for (const { inner } of beats) {
      inner.style.removeProperty('opacity');
      inner.style.removeProperty('transform');
    }
    signal.scrollTo = () => {};
  };
}

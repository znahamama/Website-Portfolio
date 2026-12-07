import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { entryAt, type TimelineEntry } from '../../journey/route';
import { journey } from './state';

/**
 * Scroll drives the journey: the window scrolls natively (keyboard, scrollbar and
 * assistive tech keep working) and every scroll position maps to a journey position
 * u in vh of the route (src/journey/route.ts). With full motion, Lenis smooths wheel
 * input so the text and HUD glide too; the camera has its own damping in the scene.
 * Under reduced motion there is no smoothing, and each scroll event asks the
 * demand frameloop for one frame.
 *
 * Started by the page, not the scene: the text never waits for WebGL.
 */
export function startScroll(smooth: boolean, onEntry: (e: TimelineEntry) => void) {
  const total = journey.timeline.total;
  const marks = Array.from(document.querySelectorAll<HTMLElement>('[data-at]'), (el) => ({
    at: Number(el.dataset.at),
    hold: Number(el.dataset.hold ?? 16),
    inner: el.querySelector<HTMLElement>('.beat-inner')!,
  }));
  const texts = document.querySelectorAll<HTMLElement>('[data-progress-text]');
  const root = document.documentElement;
  const max = () => Math.max(1, root.scrollHeight - innerHeight);
  let current: TimelineEntry | undefined;

  const report = () => {
    const u = Math.min(total, Math.max(0, (scrollY / max()) * total));
    journey.u = u;
    journey.progress = u / total;
    root.style.setProperty('--progress', journey.progress.toFixed(4));
    root.classList.toggle('scrolled', scrollY > 8);
    const pct = String(Math.round(journey.progress * 100)).padStart(3, '0');
    for (const t of texts) t.textContent = pct;
    if (smooth) {
      // The lab's fade, in vh: fully visible within ±hold, gone 68 vh further out.
      for (const { at, hold, inner } of marks) {
        const offset = at - u;
        const fade = Math.min(1, Math.max(0, (Math.abs(offset) - hold) / 68));
        inner.style.opacity = String(1 - fade * fade);
        inner.style.transform = 'translateY(' + Math.sign(offset) * fade * 28 + 'px)';
      }
    }
    const e = entryAt(journey.timeline, u);
    if (e !== current) {
      current = e;
      onEntry(e);
    }
    journey.invalidate();
  };

  const lenis = smooth ? new Lenis({ autoRaf: true, lerp: 0.085, wheelMultiplier: 0.9 }) : null;
  const toTop = (u: number) => Math.round((u / total) * max());
  journey.scrollTo = (u, immediate) => {
    const top = toTop(u);
    if (lenis) lenis.scrollTo(top, { immediate, force: true });
    else window.scrollTo({ top, behavior: immediate || !smooth ? 'instant' : 'smooth' });
    report();
  };

  // A jump (map, Follow the signal, #hash) is covered by a quick fog retune:
  // fog rises (250 ms), the camera cuts, fog clears (400 ms). Instant under reduced motion.
  let raf = 0;
  journey.jumpTo = (u) => {
    cancelAnimationFrame(raf);
    if (!smooth) {
      journey.scrollTo(u, true);
      journey.snap = true;
      return;
    }
    const t0 = performance.now();
    const from = journey.retune;
    const rise = (now: number) => {
      const k = Math.min(1, (now - t0) / 250);
      journey.retune = from + (1 - from) * k * k;
      if (k < 1) raf = requestAnimationFrame(rise);
      else {
        journey.scrollTo(u, true);
        journey.snap = true;
        const t1 = performance.now();
        const clear = (n: number) => {
          const c = Math.min(1, (n - t1) / 400);
          journey.retune = 1 - (1 - (1 - c) ** 3);
          if (c < 1) raf = requestAnimationFrame(clear);
          else journey.retune = 0;
        };
        raf = requestAnimationFrame(clear);
      }
    };
    raf = requestAnimationFrame(rise);
  };

  report();
  window.addEventListener('scroll', report, { passive: true });
  window.addEventListener('resize', report);
  return {
    lenis,
    stop() {
      cancelAnimationFrame(raf);
      journey.retune = 0;
      window.removeEventListener('scroll', report);
      window.removeEventListener('resize', report);
      lenis?.destroy();
      for (const { inner } of marks) {
        inner.style.removeProperty('opacity');
        inner.style.removeProperty('transform');
      }
      journey.scrollTo = () => {};
      journey.jumpTo = () => {};
    },
  };
}

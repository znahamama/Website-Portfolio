import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { signal } from './state';

/**
 * Scroll drives the story: the window scrolls natively (keyboard, scrollbar and
 * assistive tech keep working) and every scroll position maps to signal.progress.
 * With full motion, Lenis smooths wheel input so the text and HUD glide too; the
 * camera has its own damping in World. Under reduced motion there is no
 * smoothing, and each scroll event asks the demand frameloop for one frame.
 */
export function startScroll(initialP: number | undefined, smooth: boolean) {
  const beats = Array.from(document.querySelectorAll<HTMLElement>('[data-beat]'), (beat) => ({
    p: Number(beat.dataset.beat),
    inner: beat.querySelector<HTMLElement>('.beat-inner')!,
  }));
  const text = document.querySelector<HTMLElement>('[data-progress-text]');
  const max = () => Math.max(1, document.documentElement.scrollHeight - innerHeight);
  const report = () => {
    const progress = Math.min(1, Math.max(0, scrollY / max()));
    signal.progress = progress;
    document.documentElement.style.setProperty('--progress', progress.toFixed(4));
    if (text) text.textContent = String(Math.round(progress * 100)).padStart(3, '0');
    if (smooth) {
      for (const { p, inner } of beats) {
        const offset = (p - progress) * 5;
        const fade = Math.min(1, Math.max(0, (Math.abs(offset) - 0.16) / 0.68));
        inner.style.opacity = String(1 - fade * fade);
        inner.style.transform = 'translateY(' + Math.sign(offset) * fade * 28 + 'px)';
      }
    }
    signal.invalidate();
  };

  const lenis = smooth ? new Lenis({ autoRaf: true, lerp: 0.085, wheelMultiplier: 0.9 }) : null;
  signal.scrollTo = (p, immediate) => {
    const top = Math.round(p * max());
    if (lenis) lenis.scrollTo(top, { immediate, force: true });
    else window.scrollTo({ top, behavior: immediate || !smooth ? 'instant' : 'smooth' });
    report();
  };
  if (initialP !== undefined) {
    history.scrollRestoration = 'manual';
    signal.scrollTo(initialP, true);
    signal.snap = true;
  }
  report();
  window.addEventListener('scroll', report, { passive: true });
  window.addEventListener('resize', report);
  return () => {
    window.removeEventListener('scroll', report);
    window.removeEventListener('resize', report);
    lenis?.destroy();
    for (const { inner } of beats) {
      inner.style.removeProperty('opacity');
      inner.style.removeProperty('transform');
    }
    signal.scrollTo = () => {};
  };
}

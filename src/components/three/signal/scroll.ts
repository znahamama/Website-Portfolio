import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { signal } from './state';

/**
 * Smooth scrolling (Lenis) driven by GSAP's ticker, and one ScrollTrigger over
 * the story that turns scroll into signal.progress (0..1). The page scrolls
 * natively, so keyboard, scrollbar and assistive tech keep working.
 * Not used under reduced motion.
 */
export function startScroll(initialP: number | undefined): () => void {
  gsap.registerPlugin(ScrollTrigger);
  const lenis = new Lenis({ autoRaf: false, lerp: 0.085, wheelMultiplier: 0.9 });
  lenis.on('scroll', ScrollTrigger.update);
  const tick = (time: number) => lenis.raf(time * 1000);
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);

  const story = document.getElementById('story');
  if (!story) throw new Error('#story missing');
  const text = document.querySelector<HTMLElement>('[data-progress-text]');
  const root = document.documentElement;

  const report = (p: number) => {
    signal.progress = p;
    root.style.setProperty('--progress', p.toFixed(4));
    if (text) text.textContent = String(Math.round(p * 100)).padStart(3, '0');
  };
  const st = ScrollTrigger.create({
    trigger: story,
    start: 'top top',
    end: 'bottom bottom',
    onUpdate: (self) => report(self.progress),
    onRefresh: (self) => report(self.progress),
  });

  // Each beat's text fades in as it reaches the middle of the viewport and out as it leaves.
  const tweens = Array.from(document.querySelectorAll<HTMLElement>('[data-beat]')).map((beat) => {
    const inner = beat.querySelector<HTMLElement>('.beat-inner');
    const tl = gsap.timeline({
      scrollTrigger: { trigger: beat, start: 'top bottom', end: 'bottom top', scrub: true },
    });
    if (inner) {
      tl.fromTo(inner, { opacity: 0, y: 28 }, { opacity: 1, y: 0, ease: 'power2.out', duration: 0.3 }, 0.12)
        .to(inner, { opacity: 0, y: -28, ease: 'power2.in', duration: 0.3 }, 0.58);
    }
    return tl;
  });

  const maxScroll = () => document.documentElement.scrollHeight - window.innerHeight;
  signal.scrollTo = (p, immediate = false) => {
    lenis.scrollTo(Math.round(p * maxScroll()), { immediate, force: true });
    if (immediate) ScrollTrigger.update();
  };

  if (initialP !== undefined) {
    window.history.scrollRestoration = 'manual';
    signal.scrollTo(initialP, true);
    signal.snap = true;
  }
  ScrollTrigger.refresh();
  report(st.progress);

  return () => {
    tweens.forEach((t) => t.scrollTrigger?.kill());
    tweens.forEach((t) => t.kill());
    st.kill();
    gsap.ticker.remove(tick);
    lenis.destroy();
    signal.scrollTo = () => {};
  };
}

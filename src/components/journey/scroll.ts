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
  // The loop (route.ts LOOP): the page scrolls `tail` vh past the route's end, so a wheel's momentum carries through the
  // wrap back to the top.
  const lp = journey.timeline.loop;
  const span = total + (lp?.tail ?? 0);
  const marks = Array.from(document.querySelectorAll<HTMLElement>('[data-at]'), (el) => ({
    at: Number(el.dataset.at),
    hold: Number(el.dataset.hold ?? 16),
    inner: el.querySelector<HTMLElement>('.beat-inner')!,
    teaser: el.dataset.teaser !== undefined,
  }));
  const texts = document.querySelectorAll<HTMLElement>('[data-progress-text]');
  // The chapter dots (ProgressDots.astro): passed, current, ahead.
  const dots = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-dot]'), (el) => ({
    el,
    start: el.dataset.start === undefined ? Infinity : Number(el.dataset.start),
    end: el.dataset.end === undefined ? Infinity : Number(el.dataset.end),
  }));
  const dotsNum = document.querySelector<HTMLElement>('[data-dots-num]');
  const setDots = (u: number) => {
    // (From the loop's `open` on, the opening's: none passed, none current.)
    if (lp && u >= lp.open) u = 0;
    let num = '';
    for (const d of dots) {
      const passed = u >= d.end;
      const here = !passed && u >= d.start;
      d.el.classList.toggle('passed', passed);
      d.el.classList.toggle('here', here);
      if (here) num = d.el.dataset.num ?? '';
    }
    if (dotsNum) dotsNum.textContent = num;
  };
  for (const d of dots) d.el.addEventListener('click', () => d.el.dataset.jump && journey.jumpTo(Number(d.el.dataset.jump)));
  const root = document.documentElement;
  const range = document.createRange();
  const max = () => Math.max(1, root.scrollHeight - innerHeight);
  // The HUD band: story text fades out, line by line, before it rises under the top bar.
  const topbar = document.querySelector<HTMLElement>('.topbar');
  // The bottom HUD line (place, coordinates, altitude): text rising from below fades in only as it clears it.
  const hudBl = document.querySelector<HTMLElement>('.hud--bl');
  // (And the chapter dots, which sit above it on phones.)
  const dotsEl = document.querySelector<HTMLElement>('.dots');
  const HUD_GAP = 20;
  const HUD_RAMP = 72;
  let current: TimelineEntry | undefined;
  let opened = false;
  // A keyboard reader (arrows, page keys, space, Home/End scroll the page natively): the loop holds at its end instead
  // of wrapping, and offers "Back to the start". A wheel, a touch or a pointer press hands it back.
  let keyboard = false;
  const KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ', 'Spacebar']);
  window.addEventListener('keydown', (e) => {
    if (KEYS.has(e.key) && !(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')) keyboard = true;
  });
  for (const ev of ['wheel', 'touchstart', 'pointerdown'] as const) window.addEventListener(ev, () => (keyboard = false), { passive: true });

  /**
   * The wrap: the scroll moves up by the route's length (the end's opening frame → the start's, the same picture), and
   * Lenis's own state with it (its eased position, its target and a running ease), so it carries on at the speed it had.
   */
  const wrap = () => {
    const d = (total / span) * max();
    const l = lenis as unknown as {
      animatedScroll: number;
      targetScroll: number;
      animate: { isRunning: boolean; value: number; from: number; to: number };
    } | null;
    if (l) {
      l.animatedScroll -= d;
      l.targetScroll = Math.max(0, l.targetScroll - d);
      if (l.animate.isRunning) {
        l.animate.value -= d;
        l.animate.from -= d;
        l.animate.to = Math.max(0, l.animate.to - d);
      }
    }
    window.scrollTo({ top: Math.max(0, scrollY - d), behavior: 'instant' });
    journey.laps++;
  };

  /**
   * Resize and rotation: the page's height is in vh, so a new viewport moves every journey position to a different
   * pixel offset, and the browser keeps the old offset (a phone turned at Memorial landed at the opening). When the
   * layout changes (the page's height or the width: not a phone's URL bar showing or hiding, which leaves both), the
   * scroll goes back to the journey position it had, so the reader stays at the same stop, as far into it.
   */
  let lastU = journey.u;
  let lastW = innerWidth;
  let lastSH = root.scrollHeight;
  const relayout = () => {
    const sh = root.scrollHeight;
    if (sh === lastSH && innerWidth === lastW) return;
    lastSH = sh;
    lastW = innerWidth;
    lenis?.resize();
    const top = toTop(lastU);
    window.scrollTo({ top, behavior: 'instant' });
    if (lenis) lenis.scrollTo(top, { immediate: true, force: true });
  };

  const report = () => {
    relayout();
    let raw = Math.max(0, (scrollY / max()) * span);
    const hold = !smooth || keyboard;
    journey.loopHold = !!lp && hold;
    if (lp && raw >= total) {
      if (!hold) {
        wrap();
        raw = Math.max(0, raw - total);
      } else if (raw > total + 0.5) {
        // (Held: never into the tail.)
        window.scrollTo({ top: toTop(total), behavior: 'instant' });
        if (lenis) lenis.scrollTo(toTop(total), { immediate: true, force: true });
      }
    }
    const u = Math.min(total, raw);
    journey.u = u;
    lastU = u;
    journey.progress = u / total;
    // (The bar empties over the loop's last stretch, from the opening's state coming back (route.ts LOOP open) to the
    // wrap, so it already reads as at vh 0; the number counts on.)
    const drain = lp ? Math.min(1, Math.max(0, (u - lp.open) / (total - lp.open))) : 0;
    const dk = drain * drain * (3 - 2 * drain);
    root.style.setProperty('--progress', (journey.progress * (1 - dk)).toFixed(4));
    // (After a wrap the first screen's cue stays gone: the reader knows to scroll.)
    root.classList.toggle('scrolled', scrollY > 8 || journey.laps > 0);
    root.classList.toggle('loop-hold', journey.loopHold && u >= lp!.open - 20);
    // TRANSMISSION counts on through the loop (100 a lap) instead of starting again.
    // Three digits: after 999 it wraps to 000 and counts on (N12).
    const pct = String((Math.round(journey.progress * 100) + 100 * journey.laps) % 1000).padStart(3, '0');
    for (const t of texts) t.textContent = pct;
    // The visible teaser's text block, for the scene's tags to keep clear of (journey.avoid).
    let avoid: typeof journey.avoid = null;
    const band = (topbar?.getBoundingClientRect().bottom ?? 56) + HUD_GAP;
    // (The bottom HUD's top, or the dots' if higher: the phone's TRANSMISSION readout is part of the HUD.)
    const floor = Math.min(hudBl?.getBoundingClientRect().top ?? innerHeight, dotsEl?.getBoundingClientRect().top ?? innerHeight) - HUD_GAP;
    for (const { at, hold, inner, teaser } of marks) {
      // The lab's fade, in vh: fully visible within ±hold, gone 68 vh further out.
      const offset = at - u;
      const fade = Math.min(1, Math.max(0, (Math.abs(offset) - hold) / 68));
      if (smooth) {
        inner.style.opacity = String(1 - fade * fade);
        inner.style.transform = 'translateY(' + Math.sign(offset) * fade * 28 + 'px)';
      }
      // Each block (label, title, line, OPEN) fades as its top nears the HUD band, so nothing passes under
      // the top bar (a long hold carries a beat's text up the screen); faded out, it is hidden from clicks too.
      // A teaser fades as one block, from its first line: its OPEN never outlives its title.
      // The phone scrim (::before) follows the last block.
      if (fade < 1) {
        let last = 1;
        const kids = Array.from(inner.children) as HTMLElement[];
        const kOf = (c: HTMLElement) => Math.min(1, Math.max(0, (c.getBoundingClientRect().top - band) / HUD_RAMP));
        const kBlock = teaser && kids[0] ? kOf(kids[0]) : -1;
        // And as its bottom nears the bottom HUD line, so no line of it ever sits on the place and coordinates
        // (each block on its own: rising from below, the title shows before its OPEN does).
        const kLow = (c: HTMLElement) => Math.min(1, Math.max(0, (floor - c.getBoundingClientRect().bottom) / HUD_RAMP));
        for (const c of kids) {
          const k = Math.min(kBlock >= 0 ? kBlock : kOf(c), kLow(c));
          // A filter, not opacity: it multiplies with whatever opacity the block's own CSS gives it (the cue's).
          c.style.filter = k < 1 ? `opacity(${k.toFixed(3)})` : '';
          c.style.visibility = k <= 0 ? 'hidden' : '';
          last = k;
        }
        inner.style.setProperty('--hud-k', last.toFixed(3));
      }
      if (teaser && !avoid && fade < 0.98) {
        // Label, title, line and OPEN: the union of their text (block elements run the column's full width).
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (const c of Array.from(inner.children) as HTMLElement[]) {
          if (c.style.visibility === 'hidden') continue;
          range.selectNodeContents(c);
          const r = range.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          x0 = Math.min(x0, r.left);
          y0 = Math.min(y0, r.top);
          x1 = Math.max(x1, r.right);
          y1 = Math.max(y1, r.bottom);
        }
        if (x1 > x0 && y1 > 0 && y0 < innerHeight) avoid = { x0, y0, x1, y1 };
      }
    }
    journey.avoid = avoid;
    const e = entryAt(journey.timeline, u);
    const open = !!lp && u >= lp.open;
    if (e !== current || open !== opened) {
      if (e !== current) onEntry(e);
      current = e;
      opened = open;
      setDots(u);
    }
    journey.invalidate();
  };

  const lenis = smooth ? new Lenis({ autoRaf: true, lerp: 0.085, wheelMultiplier: 0.9 }) : null;
  // Phones (touch): the wrap moves the scroll under the finger, and iOS Safari and Android Chrome cancel a native
  // momentum fling on any programmatic scroll, so it would stop dead at the jump. From just before the loop a swipe is
  // Lenis's (syncTouch: the drag and its inertia are Lenis's own animation, which wrap() shifts with the page, so the
  // fling carries on through it); everywhere else touch stays native. Decided at each touchstart (before Lenis's own
  // listener: capture), never mid-gesture.
  if (lenis && lp) {
    const from = lp.start - 20;
    const sync = () => {
      lenis.options.syncTouch = journey.u >= from && journey.u < total;
    };
    window.addEventListener('touchstart', sync, { capture: true, passive: true });
  }
  function toTop(u: number) {
    return Math.round((u / span) * max());
  }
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
  setDots(journey.u);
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

/**
 * Keyboard order for the journey. The page's focusable things live in many places: the intro's actions, each teaser's
 * [ Open ↵ ], Memorial's station buttons, the night sky's filters, the contact card's links. Most of them are hidden
 * or faded until the scroll reaches them, and the DOM order isn't the journey's order. Tab and Shift+Tab therefore walk
 * them as groups ordered by where they stand on the route (vh). A group off screen is scrolled to first (smoothly
 * under full motion, at once under reduced motion), and focus lands on the element once it shows. With nothing focused,
 * or with focus on something the reader has since scrolled far away from, Tab starts from where the reader is: never
 * back at the intro.
 *
 * Left to the browser: dialogs (the chapter panel and the map are modal), the inside of an open station card except at
 * its ends, and the top bar except at its last link.
 */
import { NIGHT_SKY } from '../../journey/route';
import { journey } from './state';

interface Group {
  /** Where the group stands (vh): the journey scrolls here to show it. */
  at: number;
  /** The window (vh) in which it is on screen. */
  lo: number;
  hi: number;
  /** Its root: hidden while off stage is fine (the scroll brings it in); anything hidden inside it is not reachable. */
  root: HTMLElement;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** How far (vh) the reader may have scrolled from a focused item before Tab starts from the scroll instead. */
const FAR = 60;
/** How long (ms) to wait for an item to show once the scroll has reached it (the scene's stations, the sky panel). */
const WAIT_MS = 2500;

export function startKeyboard(lenis: { scrollTo: (top: number, o: object) => void } | null) {
  const root = document.documentElement;
  const t = journey.timeline;

  const groups = (): Group[] => {
    const out: Group[] = [];
    // The intro's beats and the teasers: each section's mark.
    for (const s of document.querySelectorAll<HTMLElement>('main.story [data-at]')) {
      const at = Number(s.dataset.at);
      const hold = Number(s.dataset.hold ?? 16);
      out.push({ at, lo: at - hold, hi: at + hold, root: s });
    }
    // Memorial's stations: on screen from the moment's first cue; scrolled to at its last (the moment complete).
    for (const b of document.querySelectorAll<HTMLElement>('[data-station][data-tab-at]')) {
      out.push({ at: Number(b.dataset.tabAt), lo: Number(b.dataset.tabLo), hi: Number(b.dataset.tabAt), root: b });
    }
    // The night sky's filters: while the years run.
    const sky = t.entries.find((e) => e.entry.id === 'night-sky');
    const panel = document.querySelector<HTMLElement>('[data-sky]');
    if (sky && panel) {
      const lo = sky.start + 40 + NIGHT_SKY.rise;
      out.push({ at: lo + 6, lo, hi: sky.start + NIGHT_SKY.down.out, root: panel });
    }
    // The contact card: from its cue to the loop.
    const card = document.querySelector<HTMLElement>('[data-contact-card]');
    if (card) {
      const from = Number(card.dataset.from);
      const outAt = card.dataset.out ? (JSON.parse(card.dataset.out) as [number, number])[0] : t.total;
      out.push({ at: from + 8, lo: from, hi: outAt, root: card });
    }
    return out.sort((a, b) => a.at - b.at);
  };

  /** A group's reachable items: those not hidden inside it (its own root may be: the scroll reveals it). */
  const itemsOf = (g: Group) =>
    [...g.root.querySelectorAll<HTMLElement>(FOCUSABLE)].concat(g.root.matches(FOCUSABLE) ? [g.root] : []).filter((el) => {
      const h = el.closest('[hidden]');
      if (h && h !== g.root) return false;
      // (Hidden with its group: the scroll shows it. Otherwise display: none by its own CSS, as "Back to the start"
      // outside a held loop, is out.)
      if (h === g.root) return true;
      return getComputedStyle(el).display !== 'none' && !el.closest('[inert]');
    });

  const visible = (el: HTMLElement) => {
    if (el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) return false;
    for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) return false;
    }
    return true;
  };

  // A focus waiting on the scroll: Tab again goes on from it.
  let pending: { el: HTMLElement; g: Group; raf: number } | null = null;
  const cancel = () => {
    if (pending) cancelAnimationFrame(pending.raf);
    pending = null;
  };

  const go = (el: HTMLElement, g: Group) => {
    cancel();
    const here = journey.u >= g.lo && journey.u <= g.hi;
    if (here && visible(el)) {
      el.focus({ preventScroll: true });
      return;
    }
    if (!here) {
      const top = Math.round((g.at / (t.total + (t.loop?.tail ?? 0))) * Math.max(1, root.scrollHeight - innerHeight));
      if (lenis && !journey.stats.reduced) {
        // Smoothly, in a time that grows with the distance (0.6 s within a stop, 1.8 s across the whole journey).
        const d = Math.abs(g.at - journey.u) / t.total;
        const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
        lenis.scrollTo(top, { lerp: 0, duration: 0.6 + 1.2 * Math.min(1, d * 3), easing: ease, force: true });
      } else {
        window.scrollTo({ top, behavior: 'instant' });
      }
    }
    // Then focus it once it shows (the scroll's arrival, the scene putting a station's button over it).
    const t0 = performance.now();
    const wait = () => {
      if (!pending) return;
      const settled = Math.abs(journey.u - g.at) < 1.5 || (journey.u >= g.lo && journey.u <= g.hi && performance.now() - t0 > 2200);
      if (settled && visible(el)) {
        pending = null;
        el.focus({ preventScroll: true });
        return;
      }
      if (performance.now() - t0 > WAIT_MS + 2200) {
        pending = null;
        return;
      }
      pending.raf = requestAnimationFrame(wait);
    };
    pending = { el, g, raf: requestAnimationFrame(wait) };
  };

  /** Where Tab stands: the focused (or pending) item's group and index, unless the reader has scrolled far from it. */
  const locate = (gs: Group[], el: Element | null, near = false) => {
    if (!el || el === document.body) return null;
    for (let gi = 0; gi < gs.length; gi++) {
      const g = gs[gi]!;
      if (!g.root.contains(el)) continue;
      // (A focus still waiting on its scroll is where Tab stands, however far the scroll has yet to go.)
      const far = !near && (journey.u < g.lo - FAR || journey.u > g.hi + FAR);
      if (far) return null;
      const items = itemsOf(g);
      return { gi, i: items.indexOf(el as HTMLElement), items };
    }
    return null;
  };

  const step = (back: boolean, from?: Element): boolean => {
    const gs = groups();
    const at = pending ? locate(gs, pending.el, true) : locate(gs, from ?? document.activeElement, !!from);
    const u = journey.u;
    const tryGroup = (gi: number, from: number | null): boolean => {
      const g = gs[gi]!;
      const items = itemsOf(g);
      if (!items.length) return false;
      const k = from === null ? (back ? items.length - 1 : 0) : from + (back ? -1 : 1);
      if (k < 0 || k >= items.length) return false;
      go(items[k]!, g);
      return true;
    };
    if (at) {
      if (at.i >= 0 && tryGroup(at.gi, at.i)) return true;
      for (let gi = at.gi + (back ? -1 : 1); gi >= 0 && gi < gs.length; gi += back ? -1 : 1) if (tryGroup(gi, null)) return true;
      return false;
    }
    // From the scroll: the first group still on screen or ahead (Tab), the last on screen or behind (Shift+Tab).
    if (!back) {
      for (let gi = 0; gi < gs.length; gi++) if (gs[gi]!.hi >= u && tryGroup(gi, null)) return true;
    } else {
      for (let gi = gs.length - 1; gi >= 0; gi--) if (gs[gi]!.lo <= u && tryGroup(gi, null)) return true;
    }
    return false;
  };

  const topbarItems = () => [...(document.querySelector('.topbar')?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.getClientRects().length > 0);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || journey.dialog) return;
    const back = e.shiftKey;
    const focus = document.activeElement as HTMLElement | null;
    // Inside an open station card: the browser's, but at its ends back to its button or on past it.
    // (And the night sky's country card, opened from the panel: its way back is the panel's country list.)
    const card = focus?.closest<HTMLElement>('[data-card], [data-sky-card]');
    if (card && !card.hidden) {
      const items = [...card.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden]'));
      const button =
        card.dataset.card !== undefined
          ? document.querySelector<HTMLElement>(`[data-station="${CSS.escape(card.dataset.card)}"]`)
          : document.querySelector<HTMLElement>('[data-sky-list]');
      if (back && (focus === card || focus === items[0])) {
        e.preventDefault();
        button?.focus({ preventScroll: true });
      } else if (!back && (focus === items.at(-1) || !items.length) && button) {
        e.preventDefault();
        cancel();
        if (!step(false, button)) button.focus({ preventScroll: true });
      }
      return;
    }
    // A station's button with its card open: Tab goes into the card (it follows the button in reading order).
    if (!back && focus?.matches('[data-station][aria-expanded="true"]')) {
      const open = document.querySelector<HTMLElement>(`[data-card="${CSS.escape(focus.dataset.station!)}"]`);
      const first = open && !open.hidden ? [...open.querySelectorAll<HTMLElement>(FOCUSABLE)].find((el) => !el.closest('[hidden]')) : null;
      if (first) {
        e.preventDefault();
        cancel();
        first.focus({ preventScroll: true });
        return;
      }
    }
    // The top bar (and the skip link before it): the browser's, except going on from its last link into the journey.
    const tb = topbarItems();
    const inTop = !!focus && (focus.closest('.topbar') !== null || focus.matches('.skip'));
    if (inTop) {
      if (back || focus !== tb.at(-1)) return;
      if (step(false)) e.preventDefault();
      return;
    }
    // Nothing focused yet on the opening screen (before the first beat with actions): the browser's, so Tab reaches the
    // skip link and the top bar first.
    if (!pending && (!focus || focus === document.body)) {
      const first = groups().find((g) => itemsOf(g).length > 0);
      if (first && journey.u < first.lo) return;
    }
    e.preventDefault();
    if (!step(back)) {
      // Before the first item: back to the top bar's last link. After the last: the top bar's first (the page wraps).
      const to = back ? tb.at(-1) : tb[0];
      cancel();
      to?.focus({ preventScroll: true });
    }
  });

  // A pointer press or a wheel takes the scroll back: a focus still waiting is dropped.
  for (const ev of ['wheel', 'pointerdown', 'touchstart'] as const) window.addEventListener(ev, cancel, { passive: true });

  // Anything that still gets focus some other way (a screen reader's cursor, a script) and lies off screen: bring the
  // journey to it.
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement;
    if (pending || journey.dialog || el.closest('.topbar, dialog, [data-card], [data-sky-card]')) return;
    const g = groups().find((x) => x.root.contains(el));
    if (g && (journey.u < g.lo || journey.u > g.hi)) go(el, g);
  });
}

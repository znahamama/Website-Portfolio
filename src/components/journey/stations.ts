/**
 * The stations' page side (StationCards.astro): every frame each station's button goes over the station's box from the
 * scene (journey.stations), shown while the station can be clicked; a click (or Enter on it) opens its card beside it
 * (desktop: on the side away from the station; phones: a bottom sheet). Non-modal: scroll carries on (the card closes
 * once the reader has left the stop); Esc or the close button closes it; focus goes into the card and back to the
 * button. While a card is open, journey.card holds its box for the fog behind it.
 *
 * A station's sequence (journey.pops: the library's course boxes) shows one entry at a time, each in its own share of
 * the scroll, fading in and out (a neighbour's fades may overlap; the last stays until the sequence goes: `out`), each
 * box at its own spot round the station (P.spots), moved out of what it must not cover (P.avoid: you, the laptop) by
 * the least move that keeps it in the frame. Hidden while the station's card is open; then a station with live toasts
 * (CAIR's: StationCards.astro `data-live`) keeps a couple popping beside the card, one after another (time-based: the
 * scroll is still; reduced motion: two, still). A card's stats (`data-count-to`) count up from `data-count-from` as it
 * opens (reduced motion: the final numbers at once).
 */
import { journey } from './state';

export function startStations() {
  const root = document.querySelector<HTMLElement>('[data-stations]');
  if (!root) return;
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-station]')];
  const cardOf = (id: string) => root.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)!;
  let open: { id: string; card: HTMLElement; button: HTMLButtonElement; at: number } | null = null;
  const phone = () => innerWidth <= 640 || innerWidth / innerHeight < 0.9;

  const place = () => {
    if (!open) return;
    const { card } = open;
    const box = journey.stations[open.id];
    card.classList.toggle('station-card--sheet', phone());
    // (The HUD's foot steps back under a sheet, as under the chapter panel's.)
    document.documentElement.classList.toggle('sheet-open', phone());
    if (phone()) {
      card.style.left = card.style.top = card.style.right = '';
    } else {
      // Beside the station, on the side away from it; level with it, kept inside the frame under the top bar.
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      const margin = Math.max(20, innerWidth * 0.06);
      const cx = box ? (box.x0 + box.x1) / 2 : innerWidth / 2;
      const cy = box ? (box.y0 + box.y1) / 2 : innerHeight / 2;
      const left = cx < innerWidth / 2 ? Math.max(box ? box.x1 + 48 : 0, innerWidth - margin - w) : margin;
      const top = Math.min(Math.max(68, cy - h / 2), innerHeight - 20 - h);
      card.style.left = `${Math.min(left, innerWidth - 20 - w)}px`;
      card.style.top = `${top}px`;
      card.style.right = 'auto';
    }
    const r = card.getBoundingClientRect();
    journey.card = { id: open.id, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
  };

  const close = (refocus = true) => {
    if (!open) return;
    const { card, button } = open;
    card.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    open = null;
    journey.card = null;
    document.documentElement.classList.remove('sheet-open');
    journey.invalidate();
    if (refocus && !button.hidden) button.focus({ preventScroll: true });
  };

  /** The card's stats count up as it opens (ease-out over COUNT_MS); reduced motion: the final numbers. */
  const COUNT_MS = 1800;
  const countUp = (card: HTMLElement) => {
    const els = [...card.querySelectorAll<HTMLElement>('[data-count-to]')];
    if (!els.length) return;
    const t0 = performance.now();
    const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
    const step = () => {
      const k = journey.stats.reduced || open?.card !== card ? 1 : Math.min(1, (performance.now() - t0) / COUNT_MS);
      const e = 1 - (1 - k) ** 3;
      for (const el of els) {
        const a = Number(el.dataset.countFrom ?? 0);
        const b = Number(el.dataset.countTo);
        el.textContent = fmt(a + (b - a) * e);
      }
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  };

  const show = (id: string, button: HTMLButtonElement) => {
    if (open?.id === id) return close();
    close(false);
    const card = cardOf(id);
    card.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    open = { id, card, button, at: performance.now() };
    place();
    countUp(card);
    card.focus({ preventScroll: true });
    journey.invalidate();
  };

  for (const b of buttons) b.addEventListener('click', () => show(b.dataset.station!, b));
  root.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-close]')) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open && !journey.dialog) {
      e.preventDefault();
      close();
    }
  });

  const seqs = [...root.querySelectorAll<HTMLElement>('[data-seq]')].map((el) => ({ id: el.dataset.seq!, el, items: [...el.querySelectorAll<HTMLElement>('.seq-item')] }));
  /** An entry's opacity: in over `fade` from its share's start, out over `fade` by its end, each reaching `overlap`
   * into the neighbours' shares (the last fades out only with `out`). */
  const alphaOf = (P: { at: number; share: number; fade: number; overlap?: number; out: number }, k: number, n: number) => {
    const a = P.at - k * P.share;
    const ov = P.overlap ?? 0;
    const fin = Math.min(1, Math.max(0, (a + ov) / P.fade));
    const fout = k === n - 1 ? 1 : Math.min(1, Math.max(0, (P.share + ov - a) / P.fade));
    return fin * fout * (1 - P.out);
  };
  const layPops = () => {
    for (const { id, el, items } of seqs) {
      const P = journey.pops[id];
      const on = !!P?.on && !journey.dialog && open?.id !== id && P.out < 1;
      el.hidden = !on;
      if (!on || !P) continue;
      const n = items.length;
      const ph = phone();
      const margin = ph ? 12 : Math.max(24, innerWidth * 0.03);
      const top = 72;
      const bottom = innerHeight - (ph ? 72 : 64);
      const A = P.avoid;
      const pad = 14;
      items.forEach((it, k) => {
        const q = alphaOf(P, k, n);
        it.style.visibility = q <= 0 ? 'hidden' : '';
        it.style.opacity = `${q}`;
        if (q <= 0) return;
        // Round its spot (centred on it), then out of what it must not cover (you, the laptop) by the least move that
        // keeps it in the frame; then kept in the frame.
        const w = it.offsetWidth;
        const h = it.offsetHeight;
        const sp = P.spots?.[k] ?? { x: (P.x0 + P.x1) / 2, y: (P.y0 + P.y1) / 2 };
        const clampX = (x: number) => Math.min(Math.max(margin, x), innerWidth - margin - w);
        const clampY = (y: number) => Math.min(Math.max(top, y), bottom - h);
        let x = clampX(sp.x - w / 2);
        let y = clampY(sp.y - h / 2);
        const hits = (bx: number, by: number) => (A ?? []).some((r) => bx < r.x1 + pad && bx + w > r.x0 - pad && by < r.y1 + pad && by + h > r.y0 - pad);
        if (hits(x, y)) {
          const inFrame = (m: { x: number; y: number }) => m.x >= margin && m.x + w <= innerWidth - margin && m.y >= top && m.y + h <= bottom;
          const moves = (A ?? [])
            .flatMap((r) => [
              { x: r.x0 - pad - w, y },
              { x: r.x1 + pad, y },
              { x, y: r.y0 - pad - h },
              { x, y: r.y1 + pad },
            ])
            .filter((m) => inFrame(m) && !hits(m.x, m.y))
            .sort((m1, m2) => Math.hypot(m1.x - x, m1.y - y) - Math.hypot(m2.x - x, m2.y - y));
          if (moves[0]) ({ x, y } = moves[0]);
        }
        it.style.transform = `translate(${Math.round(x)}px, ${Math.round(y) + (1 - q) * 6}px)`;
      });
    }
  };

  // Live toasts beside an open card (CAIR's): its events (the station's toasts), two slots (one on phones, above the
  // sheet), a new one every LIVE_S s in turn, each up for as long as the slots take to come round.
  const LIVE_S = 2.2;
  const lives = [...root.querySelectorAll<HTMLElement>('[data-live]')].map((el) => ({
    id: el.dataset.live!,
    el,
    slots: [...el.querySelectorAll<HTMLElement>('.seq-live')],
    events: JSON.parse(el.dataset.events ?? '[]') as string[],
  }));
  const layLive = () => {
    for (const L of lives) {
      // (Phones: none. The sheet covers the scene and a toast over its top edge competed with the card's text.)
      const on = !!open && open.id === L.id && !journey.dialog && L.events.length > 0 && !phone();
      L.el.hidden = !on;
      if (!on || !open) continue;
      const ph = phone();
      const reduced = journey.stats.reduced;
      const n = ph ? 1 : 2;
      const r = open.card.getBoundingClientRect();
      const b = journey.stations[L.id];
      const A = journey.pops[L.id]?.avoid ?? [];
      const w = L.slots[0]!.offsetWidth;
      const h = L.slots[0]!.offsetHeight;
      const margin = ph ? 12 : Math.max(16, innerWidth * 0.02);
      const pad = 12;
      const free = (x: number, y: number) =>
        x >= margin &&
        x + w <= innerWidth - margin &&
        y >= 68 &&
        y + h <= innerHeight - 56 &&
        ![...A, { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }].some((q) => x < q.x1 + pad && x + w > q.x0 - pad && y < q.y1 + pad && y + h > q.y0 - pad);
      // Where: phones above the sheet; desktop beside the card (the side towards the station first), else above or under it.
      let spots: { x: number; y: number }[];
      if (ph) spots = [{ x: margin, y: r.top - h - 12 }];
      else {
        const toward = b && (b.x0 + b.x1) / 2 < (r.left + r.right) / 2 ? -1 : 1;
        const xs = [toward, -toward].map((sd) => (sd < 0 ? r.left - 16 - w : r.right + 16));
        const ys = [r.top + 8, r.top + 20 + h, r.bottom - h - 8, r.bottom - 2 * h - 20];
        const cands = [...xs.flatMap((x) => ys.map((y) => ({ x, y }))), { x: r.left, y: r.top - h - 14 }, { x: r.right - w, y: r.top - h - 14 }, { x: r.left, y: r.bottom + 14 }, { x: r.right - w, y: r.bottom + 14 }];
        spots = [];
        for (const c of cands) {
          if (spots.length >= n) break;
          if (free(c.x, c.y) && spots.every((q) => Math.abs(q.x - c.x) >= w + 8 || Math.abs(q.y - c.y) >= h + 8)) spots.push(c);
        }
      }
      const t = (performance.now() - open.at) / 1000 - 0.6;
      L.slots.forEach((el, j) => {
        const sp = spots[j];
        let q = 0;
        let k = -1;
        if (sp && reduced) {
          q = 1;
          k = 2 + j;
        } else if (sp && t > 0) {
          // The newest toast in this slot: toasts go to the slots in turn.
          const kNow = Math.floor(t / LIVE_S);
          k = kNow - ((((kNow - j) % n) + n) % n);
          const age = t - k * LIVE_S;
          const life = n * LIVE_S;
          q = k < 0 ? 0 : Math.min(1, age / 0.35) * Math.min(1, Math.max(0, (life - age) / 0.45));
        }
        el.style.visibility = q <= 0 || !sp ? 'hidden' : '';
        if (q <= 0 || !sp) return;
        const title = L.events[k % L.events.length]!;
        const tEl = el.querySelector<HTMLElement>('[data-live-title]')!;
        if (tEl.textContent !== title) tEl.textContent = title;
        el.style.opacity = `${q}`;
        el.style.transform = `translate(${Math.round(sp.x)}px, ${Math.round(sp.y + (1 - q) * 6)}px)`;
      });
    }
  };

  const frame = () => {
    layPops();
    layLive();
    for (const b of buttons) {
      const s = journey.stations[b.dataset.station!];
      const on = !!s?.on && !journey.dialog;
      // (A focused button stays while its station is on screen at all, so keyboard focus is never dropped mid-walk.)
      if (b.hidden === on) b.hidden = !on && document.activeElement !== b;
      if (s && (on || !b.hidden)) {
        b.style.transform = `translate(${s.x0}px, ${s.y0}px)`;
        b.classList.toggle('station-btn--hint', !!s.hint);
        b.style.width = `${Math.max(0, s.x1 - s.x0)}px`;
        b.style.height = `${Math.max(0, s.y1 - s.y0)}px`;
      }
    }
    if (open) {
      // The chapter panel takes over; leaving the stop closes the card.
      const te = journey.timeline.entries.find((x) => x.entry.id === open!.button.dataset.stop);
      if (journey.dialog || (te && (journey.u < te.start || journey.u > te.end))) close(false);
      else place();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/**
 * The stations' page side (StationCards.astro): every frame each station's button goes over the station's box from the
 * scene (journey.stations), shown while the station can be clicked; a click (or Enter on it) opens its card beside it
 * (desktop: on the side away from the station; phones: a bottom sheet). Non-modal: scroll carries on (the card closes
 * once the reader has left the stop); Esc or the close button closes it; focus goes into the card and back to the
 * button. While a card is open, journey.card holds its box for the fog behind it.
 *
 * A station's sequence (journey.pops: the library's course box, the tower's dates) goes beside its box every frame
 * (right of it if there is room, else left, else under or over it), one entry at a time: each in its own share of
 * the scroll, fading in and out (the last stays until the sequence goes: `out`). Hidden while the station's card is open.
 */
import { journey } from './state';

export function startStations() {
  const root = document.querySelector<HTMLElement>('[data-stations]');
  if (!root) return;
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-station]')];
  const cardOf = (id: string) => root.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)!;
  let open: { id: string; card: HTMLElement; button: HTMLButtonElement } | null = null;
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

  const show = (id: string, button: HTMLButtonElement) => {
    if (open?.id === id) return close();
    close(false);
    const card = cardOf(id);
    card.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    open = { id, card, button };
    place();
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

  const seqs = [...root.querySelectorAll<HTMLElement>('[data-seq]')].map((el) => ({ id: el.dataset.seq!, box: el.dataset.kind === 'box', el, items: [...el.querySelectorAll<HTMLElement>('.seq-item')] }));
  /** An entry's opacity: in over `fade` from its share's start, out over `fade` before its end (the last: with `out`). */
  const alphaOf = (P: { at: number; share: number; fade: number; out: number }, k: number, n: number) => {
    const a = P.at - k * P.share;
    const fin = Math.min(1, Math.max(0, a / P.fade));
    const fout = k === n - 1 ? 1 : Math.min(1, Math.max(0, (P.share - a) / P.fade));
    return fin * fout * (1 - P.out);
  };
  const layPops = () => {
    for (const { id, box, el, items } of seqs) {
      const P = journey.pops[id];
      const on = !!P?.on && !journey.dialog && open?.id !== id && P.out < 1 && P.at >= 0;
      el.hidden = !on;
      if (!on || !P) continue;
      const n = items.length;
      const ph = phone();
      const margin = ph ? 16 : Math.max(24, innerWidth * 0.04);
      const top = 72;
      const bottom = innerHeight - (ph ? 72 : 64);
      items.forEach((it, k) => {
        const q = alphaOf(P, k, n);
        it.style.visibility = q <= 0 ? 'hidden' : '';
        it.style.opacity = `${q}`;
        it.style.transform = box ? '' : `translateY(${(1 - q) * 4}px)`;
      });
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const cy = (P.y0 + P.y1) / 2;
      const gap = box ? 28 : 16;
      let x: number;
      let y: number;
      if (P.x1 + gap + w <= innerWidth - margin) {
        // Beside it on the right, level with its middle.
        x = P.x1 + gap;
        y = cy - h / 2;
      } else if (P.x0 - gap - w >= margin) {
        x = P.x0 - gap - w;
        y = cy - h / 2;
      } else {
        // No room beside it (phones): under it, or over it.
        x = (P.x0 + P.x1) / 2 - w / 2;
        y = P.y1 + gap + h <= bottom ? P.y1 + gap : P.y0 - gap - h;
      }
      x = Math.min(Math.max(margin, x), innerWidth - margin - w);
      y = Math.min(Math.max(top, y), bottom - h);
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      // The box's frame: with the first entry, gone with the sequence.
      if (box) el.style.opacity = `${Math.min(1, Math.max(0, P.at / P.fade)) * (1 - P.out)}`;
    }
  };

  const frame = () => {
    layPops();
    for (const b of buttons) {
      const s = journey.stations[b.dataset.station!];
      const on = !!s?.on && !journey.dialog;
      // (A focused button stays while its station is on screen at all, so keyboard focus is never dropped mid-walk.)
      if (b.hidden === on) b.hidden = !on && document.activeElement !== b;
      if (s && (on || !b.hidden)) {
        b.style.transform = `translate(${s.x0}px, ${s.y0}px)`;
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

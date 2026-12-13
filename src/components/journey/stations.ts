/**
 * The stations' page side (StationCards.astro): every frame each station's button goes over the station's box from the
 * scene (journey.stations), shown while the station can be clicked; a click (or Enter on it) opens its card beside it
 * (desktop: on the side away from the station; phones: a bottom sheet). Non-modal: scroll carries on (the card closes
 * once the reader has left the stop); Esc or the close button closes it; focus goes into the card and back to the
 * button. While a card is open, journey.card holds its box for the fog behind it.
 *
 * A station's pop-ups (the library's courses, journey.pops) are laid out round its box every frame: desktop, two
 * columns either side of it (the first half left, top down, then the right); phones, one column under it (over it when
 * there is no room below). Each shows as the scroll reaches it (its own `pop` vh, evenly over `span`), and they go
 * together over the pull-back (`out`). Hidden while the station's card is open.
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

  const pops = [...root.querySelectorAll<HTMLElement>('[data-pops]')].map((el) => ({ id: el.dataset.pops!, el, items: [...el.querySelectorAll<HTMLElement>('.course-pop')] }));
  const GAP = 14;
  const layPops = () => {
    for (const { id, el, items } of pops) {
      const P = journey.pops[id];
      const on = !!P?.on && !journey.dialog && open?.id !== id && P.out < 1;
      el.hidden = !on;
      if (!on || !P) continue;
      const n = items.length;
      const ph = phone();
      const margin = ph ? 20 : Math.max(24, innerWidth * 0.04);
      const top = 72;
      const bottom = innerHeight - (ph ? 72 : 64);
      // Desktop: columns beside the box, as wide as the room there allows.
      const half = Math.ceil(n / 2);
      const wL = Math.min(320, P.x0 - 32 - margin);
      const wR = Math.min(320, innerWidth - margin - P.x1 - 32);
      const stack = (list: HTMLElement[], x: number, w: number, align: 'left' | 'right', y0: number) => {
        let y = y0;
        for (const it of list) {
          it.style.width = `${w}px`;
          it.style.textAlign = align;
          it.style.left = `${x}px`;
          it.style.top = `${y}px`;
          y += it.offsetHeight + GAP;
        }
        return y;
      };
      items.forEach((it, k) => {
        const at = n > 1 ? (P.span * k) / (n - 1) : 0;
        const q = Math.min(1, Math.max(0, (P.at - at) / P.pop)) * (1 - P.out);
        it.style.visibility = q <= 0 ? 'hidden' : '';
        it.style.opacity = `${q}`;
        it.style.transform = `translateY(${(1 - q) * 8}px)`;
      });
      if (!ph && wL > 140 && wR > 140) {
        // (Laid out with every item counted, shown or not, so none moves when the next one appears.)
        const yL = Math.max(top, P.y0);
        stack(items.slice(0, half), P.x0 - 32 - wL, wL, 'right', yL);
        stack(items.slice(half), P.x1 + 32, wR, 'left', yL);
      } else {
        const w = Math.min(innerWidth - 2 * margin, 420);
        const x = Math.min(Math.max(margin, (P.x0 + P.x1) / 2 - w / 2), innerWidth - margin - w);
        // Its height first (laid out once off where it will go), then under the box or over it.
        const h = stack(items, x, w, 'left', 0) - GAP;
        const y = P.y1 + 24 + h <= bottom ? P.y1 + 24 : Math.max(top, P.y0 - 24 - h);
        stack(items, x, w, 'left', y);
      }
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

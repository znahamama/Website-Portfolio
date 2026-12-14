/**
 * The night sky's panel and country card (SkyPanel.astro). The filters set journey.sky (type, orbit) for the scene. A
 * country's card shows journey.sky.info(id): on desktop it follows the pointer over the globe (hover; nothing to
 * close), on phones a tap opens it as a bottom sheet; from the country list or the International button it opens beside
 * the panel (desktop) or as the sheet (phones), with focus in it. Esc or its close button closes it; it closes once the
 * years stop (the reader has left the pass). Its numbers follow the date while it is open. While it is shown the fog
 * thickens behind it (journey.card), as behind a station's card.
 */
import { journey, type SkyInfo } from './state';

export function startSkyPanel() {
  const panel = document.querySelector<HTMLElement>('[data-sky]');
  const card = document.querySelector<HTMLElement>('[data-sky-card]');
  if (!panel || !card) return;
  const root = document.documentElement;
  const typeBtns = [...panel.querySelectorAll<HTMLButtonElement>('[data-sky-type]')];
  const orbitBtns = [...panel.querySelectorAll<HTMLButtonElement>('[data-sky-orbit]')];
  const select = panel.querySelector<HTMLSelectElement>('[data-sky-list]')!;
  const q = <T extends HTMLElement>(s: string) => card.querySelector<T>(s)!;
  const nameEl = q('[data-sky-name]');
  const toEl = q('[data-sky-to]');
  const inclEl = q('[data-sky-incl]');
  const firstEl = q('[data-sky-first]');
  const nums = [...card.querySelectorAll<HTMLElement>('[data-sky-n]')];
  const closeBtn = q<HTMLButtonElement>('[data-sky-close]');
  const hoverDevice = matchMedia('(hover: hover) and (pointer: fine)');
  const sheet = () => innerWidth <= 640 || innerWidth / innerHeight < 0.9;

  /** The card's state: hidden, following the pointer (hover), or pinned (opened from the list, the button or a tap). */
  let mode: 'none' | 'hover' | 'pinned' = 'none';
  let shown = -1;
  let opener: HTMLElement | null = null;
  const pointer = { x: 0, y: 0 };

  const setPressed = (btns: HTMLButtonElement[], i: number) => btns.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  // The count line: the objects under the filter to the date ("8,412 objects · Debris & parts · LEO"), from the scene.
  const countEl = panel.querySelector<HTMLElement>('[data-sky-count]')!;
  const count = { n: -1 };
  const showCount = () => {
    if (count.n < 0) return;
    const t = journey.sky.type ? typeBtns[journey.sky.type]!.textContent!.trim() : 'All types';
    const o = journey.sky.orbit ? orbitBtns[journey.sky.orbit]!.textContent!.trim() : 'All orbits';
    countEl.textContent = `${count.n.toLocaleString('en-US')} objects · ${t} · ${o}`;
    // Before the first object (1957, before Sputnik) "0 objects" read as a data failure: the line holds its place,
    // empty, until there is one (N9). Under a filter, 0 is an answer, so it shows.
    countEl.style.visibility = count.n === 0 && !journey.sky.type && !journey.sky.orbit ? 'hidden' : '';
  };
  typeBtns.forEach((b, i) =>
    b.addEventListener('click', () => {
      journey.sky.type = i;
      setPressed(typeBtns, i);
      showCount();
      journey.invalidate();
    }),
  );
  orbitBtns.forEach((b, i) =>
    b.addEventListener('click', () => {
      journey.sky.orbit = i;
      setPressed(orbitBtns, i);
      showCount();
      journey.invalidate();
    }),
  );

  const fmt = (n: number) => n.toLocaleString('en-US');
  const fill = (x: SkyInfo) => {
    if (nameEl.textContent !== x.name) nameEl.textContent = x.name;
    toEl.textContent = `To ${x.to} · objects owned`;
    const incl = x.incl.map((s) => `${s.name} ${s.from}–${s.to}`).join(', ');
    inclEl.hidden = !incl && !x.note;
    inclEl.textContent = incl ? `incl. ${incl}` : (x.note ?? '');
    x.counts.forEach((n, i) => (nums[i]!.textContent = fmt(n)));
    firstEl.textContent = `First in orbit: ${x.first}`;
  };

  const place = () => {
    const isSheet = mode === 'pinned' && sheet();
    card.classList.toggle('station-card--sheet', isSheet);
    card.classList.toggle('sky-card--hover', mode === 'hover');
    root.classList.toggle('sheet-open', isSheet);
    if (isSheet) card.style.left = card.style.top = card.style.right = '';
    else {
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      let left: number;
      let top: number;
      // Beside the globe, never over it (a plain card: no fog behind it): on the side with room, level with the pointer
      // (hover) or the globe's middle; with no room either side, beside the pointer.
      const d = journey.sky.disc;
      const y = mode === 'hover' ? pointer.y : d ? (d.y0 + d.y1) / 2 : innerHeight / 2;
      if (d && d.x0 - 32 - w >= 20) left = d.x0 - 32 - w;
      else if (d && d.x1 + 32 + w <= innerWidth - 20) left = d.x1 + 32;
      else left = pointer.x > innerWidth / 2 ? pointer.x - 28 - w : pointer.x + 28;
      top = y - h / 2;
      card.style.left = `${Math.max(20, Math.min(left, innerWidth - 20 - w))}px`;
      card.style.top = `${Math.max(68, Math.min(top, innerHeight - 20 - h))}px`;
      card.style.right = 'auto';
    }
    // (Phones' sheet: the fog thickens behind it, as behind a station's sheet. Desktop: none.)
    if (isSheet) {
      const r = card.getBoundingClientRect();
      journey.card = { id: 'sky', x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
    } else if (journey.card?.id === 'sky') journey.card = null;
  };

  const show = (id: number, how: 'hover' | 'pinned') => {
    const x = journey.sky.info?.(id);
    if (!x) return hide();
    mode = how;
    shown = id;
    journey.sky.hover = id;
    card.hidden = false;
    closeBtn.hidden = how === 'hover';
    fill(x);
    place();
    journey.invalidate();
  };
  const hide = (refocus = false) => {
    if (mode === 'none') return;
    mode = 'none';
    shown = -1;
    journey.sky.hover = -1;
    card.hidden = true;
    if (journey.card?.id === 'sky') journey.card = null;
    root.classList.remove('sheet-open');
    select.value = '';
    journey.invalidate();
    if (refocus && opener) opener.focus({ preventScroll: true });
    opener = null;
  };
  const pin = (id: number, from: HTMLElement | null) => {
    opener = from;
    show(id, 'pinned');
    if (mode === 'pinned') card.focus({ preventScroll: true });
  };

  panel.querySelector<HTMLButtonElement>('[data-sky-show]')!.addEventListener('click', (e) => {
    const id = Number((e.currentTarget as HTMLElement).dataset.skyShow);
    if (mode === 'pinned' && shown === id) hide(true);
    else pin(id, e.currentTarget as HTMLElement);
  });
  select.addEventListener('change', () => {
    if (select.value === '') return hide();
    const v = select.value;
    pin(Number(v), select);
    select.value = v;
  });
  closeBtn.addEventListener('click', () => hide(true));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mode === 'pinned' && !journey.dialog) {
      e.preventDefault();
      hide(true);
    }
  });

  /** A point over the globe, not over the page's own controls or text. */
  const overScene = (t: EventTarget | null) => !(t instanceof Element && t.closest('a, button, select, label, input, [data-sky], [data-sky-card], .topbar, .hud-dialog, .station-card, .beat-inner'));

  // Desktop: hover.
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!journey.sky.on || e.pointerType !== 'mouse' || !hoverDevice.matches || mode === 'pinned') return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      const id = overScene(e.target) ? (journey.sky.pick?.(e.clientX, e.clientY) ?? -1) : -1;
      if (id < 0) hide();
      else if (id !== shown || mode !== 'hover') show(id, 'hover');
      else place();
    },
    { passive: true },
  );
  // Phones (and any touch): a tap on a country opens its sheet; a tap elsewhere on the globe closes it.
  window.addEventListener('click', (e) => {
    if (!journey.sky.on || hoverDevice.matches || !overScene(e.target)) return;
    const id = journey.sky.pick?.(e.clientX, e.clientY) ?? -1;
    if (id >= 0) {
      opener = null;
      show(id, 'pinned');
    } else if (mode === 'pinned') hide();
  });

  let outTimer: ReturnType<typeof setTimeout> | undefined;
  journey.on((name, detail) => {
    if (name === 'sky') {
      const on = detail === true;
      // (Off: the reader has gone on into the descent, or back into the rise: an open card closes at once, the panel
      // fades out, then leaves the layout.)
      clearTimeout(outTimer);
      if (on) {
        panel.hidden = false;
        panel.classList.remove('sky-panel--out');
      } else if (!panel.hidden) {
        panel.classList.add('sky-panel--out');
        outTimer = setTimeout(() => (panel.hidden = true), 520);
      }
      root.classList.toggle('sky-on', on);
      if (!on) hide();
    }
    // (The date moved: the card's numbers follow it.)
    if ((name === 'year' || name === 'skyDate') && mode !== 'none') {
      const x = journey.sky.info?.(shown);
      if (x) fill(x);
    }
    if (name === 'finding') panel.classList.toggle('sky-panel--finding', detail === true);
    if (name === 'skyCount') {
      count.n = detail as number;
      showCount();
    }
  });
  window.addEventListener('resize', () => mode !== 'none' && place());
}

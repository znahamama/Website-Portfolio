/**
 * The page side of the journey (no three.js): the chapter panel, the route map,
 * the teaser and Enter, jumps (map, Follow the signal, #hash), the HUD place
 * readout, and the scene's 'fired' event. Works with or without the scene.
 */
import type { TimelineEntry } from '../../journey/route';
import { hashTarget, journey } from './state';

export function startChapters() {
  const t = journey.timeline;
  const chapter = document.querySelector<HTMLDialogElement>('#chapter');
  const map = document.querySelector<HTMLDialogElement>('#route-map');
  let opener: HTMLElement | null = null;
  let openedAt = 0;
  let active: TimelineEntry | undefined;

  const opened = (d: HTMLDialogElement | null) => Boolean(d?.open);
  const setDialog = () => {
    journey.dialog = opened(chapter)
      ? { kind: 'chapter', entry: chapter!.dataset.entry }
      : opened(map)
        ? { kind: 'map' }
        : null;
    // The teaser steps back while its chapter (or the map) is open: the panel carries the title.
    document.documentElement.classList.toggle('dialog-open', journey.dialog !== null);
    journey.invalidate();
  };

  const close = (d: HTMLDialogElement | null) => {
    if (d?.open) d.close();
  };
  for (const d of [chapter, map]) {
    if (!d) continue;
    d.addEventListener('close', () => {
      setDialog();
      const back = opener;
      opener = null;
      for (const v of d.querySelectorAll<HTMLVideoElement>('video')) v.pause();
      // Focus goes back to whatever opened the dialog (showModal restores it too, but not after a jump).
      if (back?.isConnected && document.activeElement !== back) back.focus({ preventScroll: true });
    });
    d.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      // A click on the dialog itself is a click on its (transparent) backdrop.
      if (target === d || target.closest('[data-close]')) close(d);
    });
  }

  const openChapter = (id: string, from?: HTMLElement | null) => {
    if (!chapter) return;
    const article = chapter.querySelector<HTMLElement>(`[data-chapter="${CSS.escape(id)}"]`);
    if (!article) return;
    close(map);
    for (const a of chapter.querySelectorAll<HTMLElement>('[data-chapter]')) a.hidden = a !== article;
    const label = article.querySelector('.dialog-head .mono');
    if (label) {
      chapter.querySelector('#chapter-label')?.removeAttribute('id');
      label.id = 'chapter-label';
    }
    chapter.dataset.entry = id;
    opener = from ?? (document.activeElement as HTMLElement | null);
    openedAt = scrollY;
    chapter.showModal();
    chapter.querySelector('.dialog-body')!.scrollTop = 0;
    const scroller = article.querySelector<HTMLElement>('.chapter-scroll');
    if (scroller) scroller.scrollTop = 0;
    for (const v of article.querySelectorAll<HTMLVideoElement>('[data-chapter-video]')) {
      // (Its poster loads only now: the home page fetches nothing for a closed panel, N5.)
      if (v.dataset.poster && !v.poster) v.poster = v.dataset.poster;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) void v.play().catch(() => {});
    }
    setDialog();
  };
  journey.openChapter = (id) => openChapter(id);

  const openMap = (from?: HTMLElement | null) => {
    if (!map) return;
    close(chapter);
    opener = from ?? (document.activeElement as HTMLElement | null);
    for (const li of map.querySelectorAll<HTMLElement>('[data-route-item]')) {
      li.classList.toggle('current', li.dataset.routeItem === active?.entry.id);
    }
    map.showModal();
    setDialog();
  };

  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-open-chapter], [data-open-map], [data-follow], [data-jump], [data-to-top]');
    if (!el) return;
    if (el.dataset.openChapter) {
      e.preventDefault();
      openChapter(el.dataset.openChapter, el);
    } else if (el.hasAttribute('data-open-map')) {
      e.preventDefault();
      openMap(el);
    } else if (el.hasAttribute('data-follow')) {
      const u = hashTarget((el as HTMLAnchorElement).hash);
      if (u === undefined) return;
      e.preventDefault();
      journey.jumpTo(u);
    } else if (el.hasAttribute('data-to-top')) {
      e.preventDefault();
      journey.jumpTo(0);
    } else if (el.dataset.jump !== undefined && map?.contains(el)) {
      if (el.getAttribute('aria-disabled') === 'true') return;
      const u = Number(el.dataset.jump);
      opener = null;
      close(map);
      journey.jumpTo(u);
    }
  });

  // Enter opens the active chapter (a stop or a moment with a project, or an experience stop) while its teaser is up and focus isn't on a control.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || journey.dialog) return;
    const focus = document.activeElement;
    if (focus && focus !== document.body && focus.matches('a, button, input, select, textarea, [tabindex], summary')) return;
    const e0 = active?.entry;
    if (!active || !e0 || e0.kind === 'end' || (e0.content.kind !== 'project' && e0.content.kind !== 'experience')) return;
    const teaser = active.marks.teaser;
    if (!teaser || Math.abs(journey.u - teaser.at) > teaser.hold + 40) return;
    e.preventDefault();
    openChapter(e0.id, document.querySelector<HTMLElement>(`[data-open-chapter="${CSS.escape(e0.id)}"]`));
  });

  // Scrolling the page with the panel open closes it, and the journey carries on.
  window.addEventListener(
    'scroll',
    () => {
      if (chapter?.open && Math.abs(scrollY - openedAt) > 48) {
        opener = null;
        close(chapter);
      }
    },
    { passive: true },
  );

  // The cannon's shot lights the teaser's rule in the fire tone.
  journey.on((name, detail) => {
    if (name !== 'fired') return;
    const id = (detail as { entry?: string } | undefined)?.entry;
    if (!id) return;
    const teaser = document.querySelector<HTMLElement>(`[data-teaser="${CSS.escape(id)}"]`);
    if (!teaser) return;
    teaser.classList.add('is-fired');
    setTimeout(() => teaser.classList.remove('is-fired'), 60);
  });

  // HUD place readout.
  const hud = document.querySelector<HTMLElement>('[data-places]');
  const places = new Map<string, { name: string; coord: string }>(
    (JSON.parse(hud?.dataset.places ?? '[]') as { id: string; name: string; coord: string }[]).map((p) => [p.id, p]),
  );
  const name = hud?.querySelector('[data-place-name]');
  const coord = hud?.querySelector('[data-place-coord]');

  // In-page links to a stop (#queens-battery) and to the map (#map).
  const fromHash = () => {
    if (location.hash === '#map') {
      openMap();
      return;
    }
    const u = hashTarget();
    if (u !== undefined) journey.jumpTo(u);
  };
  window.addEventListener('hashchange', fromHash);

  return {
    /** Called by the scroll controller when the active entry changes. */
    onEntry(e: TimelineEntry) {
      active = e;
      const p = places.get(e.entry.id);
      if (p && name && coord) {
        name.textContent = p.name;
        coord.textContent = p.coord;
      }
    },
    /** Initial #map (opened after the first layout). */
    initialHash() {
      if (location.hash === '#map') openMap();
    },
    entries: t.entries,
  };
}

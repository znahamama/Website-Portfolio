/**
 * Reveal-on-scroll for elements marked [data-reveal]. Only active when the
 * inline head script added .js-reveal (JS on, motion allowed); otherwise
 * everything is simply visible.
 *
 * Uses a rAF-throttled position check rather than IntersectionObserver, so
 * elements that a fast scroll or an anchor jump skips past are revealed too.
 */
const root = document.documentElement;

if (root.classList.contains('js-reveal')) {
  let pending = [...document.querySelectorAll<HTMLElement>('[data-reveal]')];
  let queued = false;

  const check = () => {
    queued = false;
    const line = window.innerHeight * 0.92;
    pending = pending.filter((el) => {
      if (el.getBoundingClientRect().top < line) {
        el.classList.add('is-visible');
        return false;
      }
      return true;
    });
    if (pending.length === 0) {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    }
  };
  const onScroll = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(check);
    }
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  check();

  // If the preference flips to reduced motion mid-visit, show everything at once.
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    if (e.matches) root.classList.remove('js-reveal');
  });
}

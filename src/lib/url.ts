/**
 * Base-path helper. Every internal link and every runtime URL for a file in
 * public/ (images, models, media) goes through withBase(); never hard-code a
 * leading "/". The base itself is configured once, in astro.config.ts.
 *
 * Assets imported from src/ (e.g. `import img from '../assets/x.png'`) are
 * already base-prefixed by Astro and do not need this.
 */
const BASE = import.meta.env.BASE_URL.replace(/\/+$/, '');

const EXTERNAL = /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i;

export function withBase(path = ''): string {
  if (EXTERNAL.test(path)) return path;
  return `${BASE}/${path.replace(/^\/+/, '')}`;
}

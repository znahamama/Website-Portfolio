import type { APIRoute } from 'astro';
import { withBase } from '../lib/url';

// robots.txt, pointing at the sitemap (@astrojs/sitemap, astro.config.ts). Built from `site` and `base`, so it stays
// right when the site moves. Crawlers read robots.txt only at a host's root: under the project site's base path it
// takes effect once the site moves to https://znahamama.github.io/ (BASE = '/'); until then, submit the sitemap in
// Search Console.
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL(withBase('sitemap-index.xml'), site)}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });

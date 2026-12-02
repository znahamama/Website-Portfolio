import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// ── Deployment target: the ONLY place the site URL and base path are set. ──
// Everything else reads them via import.meta.env.BASE_URL / Astro.site
// (see src/lib/url.ts). To move to the user site https://znahamama.github.io/,
// change BASE to '/'.
const SITE = 'https://znahamama.github.io';
const BASE = '/Website-Portfolio/';

export default defineConfig({
  site: SITE,
  base: BASE,
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
  },
});

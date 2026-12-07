import { defineConfig, fontProviders } from 'astro/config';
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
  fonts: [
    // Geist for text and headings, Geist Mono for labels (HomeLayout, BaseLayout and LabLayout load them).
    {
      provider: fontProviders.fontsource(),
      name: 'Geist',
      cssVariable: '--font-geist',
      weights: [300, 400, 500],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['sans-serif'],
    },
    {
      provider: fontProviders.fontsource(),
      name: 'Geist Mono',
      cssVariable: '--font-geist-mono',
      weights: [400],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['monospace'],
    },
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});

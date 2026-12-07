import { readFileSync } from 'node:fs';
import { defineConfig, fontProviders } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { palette } from './src/lib/palette';

// ── Deployment target: the ONLY place the site URL and base path are set. ──
// Everything else reads them via import.meta.env.BASE_URL / Astro.site
// (see src/lib/url.ts). To move to the user site https://znahamama.github.io/,
// change BASE to '/'.
const SITE = 'https://znahamama.github.io';
const BASE = '/Website-Portfolio/';

// The palette lives twice: as CSS tokens (global.css) and as hex strings for
// three.js (src/lib/palette.ts). Fail fast if they disagree.
const css = readFileSync(new URL('./src/styles/global.css', import.meta.url), 'utf8');
for (const [name, hex] of Object.entries(palette)) {
  const match = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (match?.[1]?.toUpperCase() !== hex.toUpperCase()) {
    throw new Error(`Palette drift: --color-${name} in global.css is ${match?.[1] ?? 'missing'}, palette.ts says ${hex}`);
  }
}

export default defineConfig({
  site: SITE,
  base: BASE,
  integrations: [react()],
  fonts: [
    {
      provider: fontProviders.fontsource(),
      name: 'Bricolage Grotesque',
      cssVariable: '--font-bricolage',
      // Static weights the design uses: 500 (hero headline), 700 (headings; 600 resolves to it).
      weights: [500, 700],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['sans-serif'],
    },
    {
      provider: fontProviders.fontsource(),
      name: 'Inter',
      cssVariable: '--font-inter',
      // 400 body, 600 labels and buttons (500 resolves to 400).
      weights: [400, 600],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['sans-serif'],
    },
    // Lab only (/lab/signal/): loaded by LabLayout's <Font>, never by the main site.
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

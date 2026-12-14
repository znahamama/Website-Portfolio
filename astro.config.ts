import { readFileSync } from 'node:fs';
import { defineConfig, fontProviders } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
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

// The Signal tokens live twice: tokens.css (the journey) and lab-signal.css (the
// lab, kept exactly as it is). Fail fast if a value they share drifts apart.
const signalTokens = (file: string) =>
  new Map(
    [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/(--signal-[a-z-]+):\s*([^;]+);/g)].map((m) => [
      m[1]!,
      m[2]!.replace(/\/\*.*?\*\//g, '').trim(),
    ]),
  );
const journeyTokens = signalTokens('./src/styles/tokens.css');
for (const [name, value] of signalTokens('./src/styles/lab-signal.css')) {
  const ours = journeyTokens.get(name);
  if (ours !== undefined && ours !== value) {
    throw new Error(`Signal token drift: ${name} is ${ours} in tokens.css but ${value} in lab-signal.css`);
  }
}

export default defineConfig({
  site: SITE,
  base: BASE,
  integrations: [
    react(),
    // sitemap-index.xml (robots.txt points to it). Only the real pages: the lab, the 404 and the old URLs'
    // redirect stubs (public/*.html, never listed by the integration anyway) stay out.
    sitemap({ filter: (page) => !/\/lab\/|\/404\/?$/.test(page) }),
  ],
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
    // The journey (/, /list/) and the lab: loaded by JourneyLayout's and LabLayout's <Font>.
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
    build: {
      // A dynamic import's chunks are preloaded when it starts, but the page's own module scripts already load these
      // shared chunks (the journey's state and Vite's preload helper), so a modulepreload for them only makes WebKit
      // warn that they went unused (N7, 2026-12-14).
      // The scene's libraries in chunks of their own (S1): the old single `tower` chunk (814 KB, three.js, the React
      // Three runtime, postprocessing and the tower) now downloads in parallel and stays cached across deploys
      // that only change the journey's own code.
      // (three.js's core alone is 557 KB minified, 140 KB gzipped, and loads only once the page is idle.)
      chunkSizeWarningLimit: 600,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'three', test: /node_modules[\\/]three[\\/]/ },
              { name: 'r3f', test: /node_modules[\\/](@react-three[\\/]fiber|react-reconciler|its-fine|zustand|scheduler|suspend-react)[\\/]/ },
              { name: 'postprocessing', test: /node_modules[\\/]postprocessing[\\/]/ },
            ],
          },
        },
      },
      modulePreload: {
        resolveDependencies: (_file, deps) => deps.filter((d) => !/(^|\/)(state|preload-helper)\.[\w-]+\.js$/.test(d)),
      },
    },
  },
});

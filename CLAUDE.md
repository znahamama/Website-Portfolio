# Ziad Hamama — Portfolio (rebuild)

## Context
- Ziad: CS grad (Memorial University of Newfoundland), applying for junior software and AI roles. AWS Certified Solutions Architect. Strongest in Python, Django, REST APIs, LLM integration and AWS.
- The site is a low-poly St. John's harbour: jellybean-row houses and boats, each one opening a project.
  - **Phase 1:** a fast, complete site with an interactive 3D harbour hero. It must stand on its own.
  - **Phase 2 (later):** an optional explorable 3D world at its own route, reading the same content.
- Live today: the old static site at https://znahamama.github.io/Website-Portfolio/, served from `main`. It stays live until the `rebuild` branch is merged. The old site's source is in `legacy/`.

## Principles
1. Phase 1 is a finished product, not a placeholder.
2. One content source: projects, experience and skills live in typed content files (`src/content/`), and every view reads from them.
3. 3D is progressive enhancement. The site works fully without WebGL and on low-end phones. A static image stands in for the scene **only** when WebGL is unavailable or the scene fails to load. With `prefers-reduced-motion`, the 3D scene still renders, but with all automatic motion off: no rotation, no camera drift, instant transitions. Hover and click still work. Use `usePrefersReducedMotion()` from `src/lib/motion.ts`.
4. Everything clickable in 3D is also a normal link, reachable by keyboard and screen reader.
5. Performance budget: Lighthouse 90+ on mobile, LCP under 2.5 s on 4G, hero scene under 2 MB compressed. No large GIFs: convert to MP4/WebM.
6. One low-poly, flat-shaded art style with a fixed palette.
7. Strongest work first, organised by impact, not technology.

## Stack
Astro 7 (static output), TypeScript (strict, `astro/tsconfigs/strict`), React islands via `@astrojs/react`, Tailwind CSS 4 (`@tailwindcss/vite`), three + @react-three/fiber + @react-three/drei. Node 26 LTS (`.nvmrc`). npm.
Check current docs (Context7) before relying on memory for config. These libraries change often.

## Commands
```sh
npm install        # once (Node 26: `node -v`)
npm run dev        # dev server → http://localhost:4321/Website-Portfolio/
npm run check      # astro check (types)
npm run build      # astro check + static build → dist/
npm run preview    # serve dist/ → http://localhost:4321/Website-Portfolio/
```

## Folder conventions
```
src/content/            typed content collections (single source of truth)
src/components/ui/      Astro/React UI components (no three.js)
src/components/three/   R3F scenes and islands; three.js is only imported here
src/layouts/            page layouts (BaseLayout imports global.css)
src/pages/              routes
src/styles/global.css   Tailwind entry
src/lib/                small shared helpers (url.ts, motion.ts)
public/models/          glTF/GLB models fetched at runtime
public/media/           static images/video fetched by URL (fallbacks, MP4/WebM)
legacy/                 old site. Source material only, never built or imported
.github/workflows/      GitHub Pages deploy
```

### Rules
- **Base path.** `site` and `base` are set once, at the top of `astro.config.ts`. Never hard-code a leading `/`. Internal links and `public/` URLs (including model URLs passed to three.js loaders) use `withBase()` from `src/lib/url.ts`. Assets imported from `src/` are prefixed automatically.
- **3D islands:**
  - Load with `client:visible`.
  - Server-render the static fallback inside the island, and lazy-import the R3F scene so three.js only downloads when WebGL is available.
  - Wrap the scene in an error boundary that falls back to the image.
  - Pause the render loop when off-screen.
  - Under reduced motion, use `frameloop="demand"`.
- `legacy/` is excluded from TypeScript (`tsconfig.json`) and from Tailwind scanning (`@source not` in `global.css`). Don't import from it. Copy what you need into `src/` or `public/`.

## Deployment
- `.github/workflows/deploy.yml` builds with `withastro/action` and deploys with `actions/deploy-pages`. It runs on pushes to `main` and on manual dispatch. The repo's `github-pages` environment only accepts `main`.
- **Cutover (when merging `rebuild` → `main`):** set Settings → Pages → Source to **GitHub Actions** right before merging. While the source is still "Deploy from a branch", a push to `main` publishes the raw repo root.
- Moving to the user site later: create a `znahamama.github.io` repo (or rename this one) and set `BASE = '/'` in `astro.config.ts`.

## TODO
- [ ] **Launch task:** redirect stubs for the old URLs: `app-projects.html`, `AWS-projects.html`, `data-visualization.html`, `game-development.html`, `python-scripts.html`, `web-projects.html` → their new locations. Update the README's live link.
- [ ] **Media task:** convert GIFs to MP4/WebM and rename awkward legacy filenames (`Cloud:AWS/`, names with spaces, `datavizlogo .png`).
- [ ] **Content task:** Form Filler card (the old links 404). Decide its link. Add missing repos (`tender-radar`, `leaf-health-analyzer`, `django-htmx-onboarding-demo`, …).
- [ ] **Contact:** port EmailJS (public key/service/template IDs are in `legacy/index.html` and `legacy/script.js`). Turn on the EmailJS domain allowlist and keep a `mailto:` fallback.
- [ ] **Later, optional:** shrink `.git` (~123 MB of GIFs in history) with `git filter-repo`. This rewrites history and needs a force-push.

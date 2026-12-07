# Ziad Hamama — Portfolio (rebuild)

## Context
- Ziad: CS grad (Memorial University of Newfoundland), applying for junior software and AI roles. AWS Certified Solutions Architect. Strongest in Python, Django, REST APIs, LLM integration and AWS.
- The site's direction is now **Signal** (P5): Cabot Tower on Signal Hill, in fog, on real NRCan terrain, with the first transatlantic wireless signal arriving from Poldhu. It replaces the earlier low-poly harbour idea. `/lab/signal/` (noindex) is the reference prototype until launch.
  - **Phase 1:** a fast, complete site with a scroll-driven 3D Signal Hill scene behind it. It must stand on its own.
  - **Phase 2 (later):** an optional explorable 3D world at its own route, reading the same content.
- Live today: the old static site at https://znahamama.github.io/Website-Portfolio/, served from `main`. It stays live until the `rebuild` branch is merged. The old site's source is in `legacy/`.

## Principles
1. Phase 1 is a finished product, not a placeholder.
2. One content source: projects, experience and skills live in typed content files (`src/content/`), and every view reads from them.
3. 3D is progressive enhancement. The site works fully without WebGL and on low-end phones. A static image stands in for the scene **only** when WebGL is unavailable or the scene fails to load. With `prefers-reduced-motion`, the 3D scene still renders, but with all automatic motion off: no rotation, no camera drift, instant transitions. Hover and click still work. Use `usePrefersReducedMotion()` from `src/lib/motion.ts`.
4. Everything clickable in 3D is also a normal link, reachable by keyboard and screen reader.
5. Performance budget: Lighthouse 90+ on mobile, LCP under 2.5 s on 4G, hero scene under 2 MB compressed. No large GIFs: convert to MP4/WebM.
6. One art style with a fixed palette: near-black and fog greys, one amber accent, Geist and Geist Mono. All colours, fonts and easing live in `src/styles/tokens.css` (`--signal-*`); Tailwind's theme names and the 3D scene both read from it. Project colours (teal, red, purple, green) are small markers only, never large fills.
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
npm run content:todo  # list every TODO field and draft entry in src/content/
```

## Folder conventions
```
src/content.config.ts   collection schemas (Zod, strict)
src/content/            content entries (single source of truth), see Content below
src/assets/projects/    project images, one folder per slug (Astro optimizes them)
src/components/home/    homepage sections (Hud, IntroBeats, Transmissions, Log, Stack, Contact, End)
src/components/ui/      shared Astro/React UI components (no three.js)
src/components/three/   the Signal scene (`signal/`) and its island; three.js is only imported here
src/layouts/            page layouts (BaseLayout imports global.css)
src/pages/              routes
src/styles/global.css   Tailwind entry
src/lib/                small shared helpers (url.ts, motion.ts, content.ts)
public/models/          glTF/GLB models fetched at runtime
public/media/           static images/video fetched by URL (fallbacks, MP4/WebM, posters)
scripts/                dev scripts (content-todo.mjs)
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

## Content
Schemas are in `src/content.config.ts`. Pages read content only through `getContent()` in `src/lib/content.ts`.

**Where entries live**
| Collection | Files | Notes |
|---|---|---|
| `projects` | `src/content/projects/<slug>.md` | Frontmatter + Markdown write-up. `slug` must equal the file name. `tier: featured` needs `problem`, `role`, ≥1 highlight and a write-up; `tier: more` is a small card. `order` is the position within its tier. `scene` is reserved for the 3D harbour. |
| `experience` | `src/content/experience/<id>.yaml` | `kind`: internship, volunteer, award, certification or education. Dates are `YYYY-MM`. Optional `link` (e.g. a credential page). |
| `skills` | `src/content/skills.yaml` | `group`: Backend, Cloud, AI, Data or Frontend. Never store which projects use a skill: it's derived from `projects.stack`. |
| `site` | `src/content/site.yaml` | Name, headline, bio, location, socials (GitHub, LinkedIn, email only), resume. |

Only 6 projects are on the site, by decision: Tender Radar, Flame Frontier, AWS OCR pipeline and JobDone (featured), and Satellite Launch Visualizations and Playlist Migrator (more). Everything else stays in `legacy/` and on GitHub.

**Facts and TODOs**
- Write only what a source says (the legacy page, the project's README, or Ziad himself). No invented metrics, users, outcomes or features.
- A value you can't fill becomes a string starting with `TODO:` (add the hint the source gives, if any). Non-string fields that may be unknown (`year`, `media`, `start`, `end`) accept a TODO string.
- An entry with any TODO has `status: draft`. A `ready` entry with a TODO in its frontmatter or write-up **fails the build**.
- `npm run content:todo` lists every TODO with file:line, plus the draft entries.

**References.** `stack` → skills and `relatedProject` → projects use `reference()`. Astro 7 only logs an unknown id and still exits 0, so `getContent()` re-checks every reference, slug and tier order and throws, which fails `astro build`.

**Media**
- Kebab-case file names, no spaces or colons, one folder per project slug.
- Images go in `src/assets/projects/<slug>/` and are referenced from frontmatter with `image()` (relative path), so Astro emits optimized WebP/AVIF. Render them with `<Image>`/`<Picture>`. Trim blank margins before adding.
- Every image and video has real alt text that describes what's shown (not "screenshot 1").
- No GIFs. Animations become a 10–15 s seamless loop of the most visual part (no scroll jump at the seam): an H.264 MP4 (`yuv420p`, `+faststart`), a VP9 WebM, and a WebP poster frame in `public/media/<slug>/`. Frontmatter paths are relative to `public/`, the build checks that each file exists, and pages link them with `withBase()`.

## Deployment
- `.github/workflows/deploy.yml` builds with `withastro/action` and deploys with `actions/deploy-pages`. It runs on pushes to `main` and on manual dispatch. The repo's `github-pages` environment only accepts `main`.
- **Cutover (when merging `rebuild` → `main`):** set Settings → Pages → Source to **GitHub Actions** right before merging. While the source is still "Deploy from a branch", a push to `main` publishes the raw repo root.
- Moving to the user site later: create a `znahamama.github.io` repo (or rename this one) and set `BASE = '/'` in `astro.config.ts`.

## TODO
- [ ] **Launch task:** redirect stubs for the old URLs: `app-projects.html`, `AWS-projects.html`, `data-visualization.html`, `game-development.html`, `python-scripts.html`, `web-projects.html` → their new locations. Update the README's live link.
- [ ] **Content:** fill the TODOs (`npm run content:todo`) and flip entries to `status: ready`. Flame Frontier needs media once its README images are public.
- [ ] **Contact:** port EmailJS (public key/service/template IDs are in `legacy/index.html` and `legacy/script.js`). Turn on the EmailJS domain allowlist and keep a `mailto:` fallback.
- [ ] **Later, optional:** shrink `.git` (~123 MB of GIFs in history) with `git filter-repo`. This rewrites history and needs a force-push.

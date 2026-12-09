# Ziad Hamama — Portfolio (rebuild)

## Context
- Ziad: CS grad (Memorial University of Newfoundland), applying for junior software and AI roles. AWS Certified Solutions Architect. Strongest in Python, Django, REST APIs, LLM integration and AWS.
- The homepage is a scroll journey through St. John's, in the dark Signal look of the lab (`/lab/signal/` at 3a9dfb4): Cabot Tower (intro) → Queen's Battery (Flame Frontier) → Harbour (Tender Radar) → Port terminal (AWS OCR pipeline) → Jellybean Row (JobDone) → George Street, a passing moment (Playlist Migrator) → Memorial University (CAIR internship, BSc, AWS certification) → the night sky, a passing moment (Satellite Launch dashboard) → back to Cabot Tower (contact). `/list/` holds everything as one plain document.
  - **J1 (built):** the engine, stop 0 (intro) and stop 1 (Queen's Battery). **J2 (built):** stop 2 (the harbour: the shot lands, the OSM city layer, generic ships, the radar sweep), then a temporary end marker at the port. **J2b (built):** one continuous shot from the battery to the harbour, the splash spray, windows on the city, fog banks on the water, the chapter dots. **J3 (built):** stop 3 (the port) and stop 4 (Jellybean Row), then the temporary end marker on the way to George Street. **J4** adds the remaining stops as route data and landmark modules.
  - **Never** open on the name, put dark scrims or backdrops behind text (the only exception is the lab's soft radial gradient behind phone beat text), or put a band behind the top bar.
- Live today: the old static site at https://znahamama.github.io/Website-Portfolio/, served from `main`. It stays live until the `rebuild` branch is merged. The old site's source is in `legacy/`.

## Principles
1. Phase 1 is a finished product, not a placeholder.
2. One content source: projects, experience and skills live in typed content files (`src/content/`), and every view reads from them.
3. 3D is progressive enhancement. All text is DOM; the canvas is `aria-hidden`. Without WebGL the homepage sends visitors to `/list/`; if the scene fails after WebGL started, a still image stands in and the DOM journey carries on. With `prefers-reduced-motion`, the scene still renders, but with all automatic motion off: the camera snaps to scroll, no parallax, still frames for one-shot effects (the cannon), instant jumps and dialogs. Hover and click still work. `?motion=on` overrides it for review. Use `usePrefersReducedMotion()` from `src/lib/motion.ts`.
4. Everything clickable in 3D is also a normal link, reachable by keyboard and screen reader.
5. Performance budget: Lighthouse 90+ on mobile, LCP under 2.5 s on 4G, hero scene under 2 MB compressed. No large GIFs: convert to MP4/WebM.
6. One look: the lab's luminous wireframe → scan → solid structures on real NRCan terrain, in fog, with the `--signal-*` tokens (`src/styles/tokens.css`; the lab keeps its own copy and the build fails if they drift). Landmarks are modelled from photographs and placed at their OpenStreetMap positions; nothing the sources don't show.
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
src/journey/route.ts    the journey as data: stops, real positions, camera shots, every scroll length (vh)
src/components/journey/ the journey's page side: top bar, beats, teaser, chapter panel, map, chapter dots, boot, scroll, state (no three.js)
src/components/ui/      Astro UI for the case-study pages (no three.js)
src/components/three/   R3F scenes; three.js is only imported here
  journey/              the journey scene: camera, terrain worker + LOD tiles, fog bank (dialogs), fog banks (on the water), late pass, landmarks/<id>.ts
    city/               the city layer (OSM buildings, tanks, piers): shared by every stop in the city
  signal/               the lab (/lab/signal/); the journey imports from it but never edits it
src/layouts/            page layouts (BaseLayout imports global.css)
src/pages/              routes
src/styles/global.css   Tailwind entry (case-study pages)
src/styles/journey.css  the journey and /list/ (imports tokens.css)
src/lib/                small shared helpers (url.ts, motion.ts, content.ts)
public/models/          glTF/GLB models fetched at runtime
public/media/           static images/video fetched by URL (fallbacks, MP4/WebM, posters)
public/journey/         terrain-core.png (= the lab's heightmap), terrain-outer.png, terrain.json, still.webp, city/<region>.json (OSM)
scripts/                dev scripts (content-todo.mjs; journey-reentry.mjs, the re-entry check; signal-terrain.mjs, `--region journey` regenerates public/journey/; osm-city.mjs, `--region downtown` regenerates public/journey/city/)
screenshots/            review screenshots (j1/, j1b/, j2/, j2b/; the lab baseline in j1/baseline/)
legacy/                 old site. Source material only, never built or imported
.github/workflows/      GitHub Pages deploy
```

### Rules
- **Base path.** `site` and `base` are set once, at the top of `astro.config.ts`. Never hard-code a leading `/`. Internal links and `public/` URLs (including model URLs passed to three.js loaders) use `withBase()` from `src/lib/url.ts`. Assets imported from `src/` are prefixed automatically.
- **The journey:**
  - Pacing lives **only** in `src/journey/route.ts` (segment lengths, shot `at`s, text marks). CSS, Astro and the scene read offsets from `timeline()`; never hard-code a vh value elsewhere.
  - Adding a stop: set its entry to `status: 'built'` with an `approach`, a `dwell` (shots, marks, `land`) and a `panel` framing; write `src/components/three/journey/landmarks/<id>.ts` (a `LandmarkFactory`) and register it in `landmarks/index.ts`; add a branch to `ChapterPanel.astro` only for a new content kind (experience, contact). Engine, scroll, terrain LOD, map, list and `?stop=` pick it up.
  - The scene is imported only after a WebGL2 context exists and the page is idle; terrain geometry is built in a worker. Pause the loop when hidden; `frameloop="demand"` under reduced motion.
  - **City layer:** OSM data © OpenStreetMap contributors (ODbL), credited in the end marker and on `/list/`. Heights come from `height`, then `building:levels`, else an estimate by type (`HEIGHTS` in `scripts/osm-city.mjs`); most downtown buildings have no height tag. A building whose whole footprint stands within a deck of the sea (the Southside's Coast Guard wharf) gets a quay apron, or the water draws over its ground and it floats. Cells are built near the camera, time-sliced. A stop in the city loads the region with `loadCity()` and drives the layer's reveal.
  - **Late layer:** soft effects that write no depth (smoke, spray, tags) go on `LATE_LAYER` via `late()` (`late-pass.ts`). They are drawn after the depth-based harbour fog and the fog banks, which would otherwise fog them as if they stood at whatever lies behind them.
  - **The cannon shot (stop 1 → stop 2)** is one ball (`landmarks/shot.ts`). Scrolling past stop 1's `fire` cue fires it (a click on the gun fires it sooner): it clears the muzzle on its own (`LEAD_M`) and then waits there for scroll. `fire`→`clear` (stop 1) covers only the first `CLEAR_M` metres, so the launch, the gun and its smoke stay in frame; then scroll accelerates it to stop 2's `splash` cue, and back. From `fire` to `splash` the camera is `flightCamera()`: locked on the ball (held just below the centre, horizon in the upper third, glow 14–24 px at 1440), coming in low from the east-south-east for the impact, which sits `IMPACT_LEAD` (30 m) behind the harbour's fitted arrival on its line of sight (`flightCamera(…, end)` takes the arrival pose). A distance guard makes its distance to the splash non-increasing by construction. From `splash` to the arrival the harbour's rig glides it only forward and up to stop 2's first shot; the spray plays over `splash`→`splashEnd`. Never give either landmark a second ball or a time-driven flight. Check it with `journey.traceShot()` under `?debug`: distance (non-increasing), the ball on screen (size, NDC, in frame), the glide's forward step and rise, and the radar centre's view depth.
  - **Harbour radar:** the splash rings lock each ship as they reach it (TRK, numbered in lock order; the eligible ones flip to MATCH 0.4 s later; all within 4 s), then the sweep re-pings locked ships. Scrolling back above `splash` clears every lock, so the chain replays (also after `?p=` and map jumps). Tags keep `TEASER_GAP` (24 px) clear of the teaser's text block (`journey.avoid`, from `scroll.ts`): hidden within it, fading out from 48 px further. The arrival is a telephoto fit (`HARBOUR_FIT`): the hero MATCH ship (`HARBOUR_HERO`) in the lower-right third; one secondary MATCH at about 70%; at most `TRK_LABELS` faint TRK tags on ships near the hero; every other lock a ghost bracket. `journey.sweepCheck()` (debug) reports where the sweep crosses the frame's lower half.
  - **Teaser anchor:** a stop may set `teaser: 'top'` (route.ts) to top-align its teaser in the sky band (the harbour). `journey.fitCheck().skyline` measures the gap from the teaser's last line to the skyline (`skyline.ts`: buildings, tanks and terrain); it must be ≥ 24 px at every matrix size. Never fix a short gap with a scrim.
  - **Beats (`landmarks/beats.ts`):** a stop's scroll-driven beats: one per pair of cues, each with a real-time minimum; a reader who scrolls past catches up within 0.5 s (`finale`: the last beat still plays at its own pace); a parked loop of the beat in view; a jump of more than 60 vh restarts from the beat in view. `cameraU()` holds the camera: it never leaves a beat (station, house) before that beat has finished, and the end move starts from the stop's `rise` cue (after `done`), only once the last beat has played.
  - **The port (stop 3):** six stations along one lane on Berth 5 (`PORT_LANE` in route.ts): gate → container → rail-mounted gantry → scanning arch → ledger → outbound gate, labelled only with the six AWS words. Beats `upload`→`done` (cues, beats.ts), the crane rise from `rise`. Both gates are single-post cantilever boom barriers on the far side of the lane (post, sign arm over the lane, barrier arm hinged at the post, booth), the API one turned to face out: nothing on the camera's side, the beam never hidden. The camera tracks side-on: fitted keys at each beat's middle (`PORT_TRACK`) set distance, height and lens, and the port's rig follows the action along the lane, so the lane position never falls (route.ts `track`; `journey.traceShot(n, 'port')` checks the approach for distance and the dwell for `lane.worstBack`). From `done` the crane rise (`PORT_RISE`; phones `PORT_RISE_PHONE`, labels without brackets) widens to the whole lane. Reduced motion: the final state, the camera stepping between the stations as they stand. The stations are the brightest, cleanest geometry (light rim); the yard starts 25 m behind the lane in the fog's tone, and nothing (poles, gantry legs, gate posts) stands on the camera's side of the lane. From `PORT_CLEAR` the active station is centred, filling about the middle third at a 22° lens (`PORT_FOV`). `journey.fitCheck().ok` is a hard check: within the port's dwell it requires the actual action (card, container, rows, beam) within 6% / 12% of the centre once the teaser has gone, and in frame and clear of the teaser before; the parked loop replays its beat only up to the scroll's point, so the held frame stays centred.
  - **Jellybean Row (stop 4):** the houses within 90 m of the node (`JELLYBEAN` in route.ts, OSM ways) are rebuilt by `landmarks/jellybean-row.ts` on their footprints and heights: flat dark roofs, a cornice, clapboard, trimmed windows, a door on the street front; the city layer hides its own boxes for them (`CityLayer.setFlags(…, { hidden })`, as it does `JELLYBEAN.clear`, the blocks between the camera and the row, while the stop is on screen), and the rest of downtown recedes (`uRecede`). Beats `posted`→`done` (beats.ts): JOB POSTED (a window lights, a pin rises), OFFER (arcs from lit windows to the pin), ACCEPTED (one arc turns solid), CHAT (messages along it, colour spilling from the lit windows until every house is in full colour); labels only from jobdone.md. The dwell's fits centre the action (`JB_ACTION`: the pin, then the accepted arc) from `JB_CLEAR`; phones arrive on a long lens on the row and its pin, the lens widening as the beats' keys come nearer (the distance still only falls). Tags follow the port's rules (the active beat's label full-strength accent, a beat done at 0.5); in the full-colour end ACCEPTED and CHAT are accent at full strength. Reduced motion: the final coloured state.
  - **George Street (a passing moment):** a night out, at eye level (3 m, clearance 2.4; a slight sway in the dwell). People walk out of one bar's doorway, across the street and into the facing one (`GEORGE.sender`/`receiver` in route.ts, illustrative), each with a glowing light over them (the songs): each departure darkens one sender window (its wall facing up the street), each arrival lights one receiver window (`setWindows(…, { ordered })`). Doorways sit on bay boundaries, so they never cover a pane. 12 walkers (6 on phones) and a dim, unlit crowd at both doors (10, 5 on phones), instanced. The bars breathe at 100 bpm (windows, doors, signs; the receiver more as it fills) with a ripple across the road from each door. Colour comes with light, as at Jellybean Row: the street's buildings show muted jellybean paints (`PAINTS` in city.ts) only where warm light reaches them (`uPaintL`: doorways, signs, shopfronts, strand anchors, lit windows), fading to charcoal up the walls; signs are amber, with deep red on some and teal on others. The anchor is the crossing itself, so the camera can close in on it (traceShot measures to the anchor). `GEORGE.clear` also hides the corner buildings the camera comes down past at the bend. `george-night.ts` draws the wet road (each light's mirror image projected on the CPU, drawn as a streak in the road's shader; no extra pass), the string lights, abstract bar signs (no words), and the haze sprites (late layer). Phones frame the walk between the doorways (`GS_WALK_PHONE`) under its label; the desktop arrival keeps the sender's emptying front right of the teaser (`GS_ARRIVAL`). The street keeps its charcoal (`setFlags(…, { recede: false })` plus `uKeepDim`, reset each frame by `shared.frame`); the fog rises in this segment so the Southside Hills fade. One beat, no parked loop (`createBeats({ loop: false })`): parked, the finished state holds. Reduced motion: no pulse, ripple or sway; the final state, two people standing at the receiver's door.
  - **Shared scene state:** every landmark updates every frame (none is unloaded). A stop's on-screen state in shared layers (hidden buildings, window lighting, recede flags) is asserted every frame while it is on screen, from either direction and after `?p=` jumps, and undone once as it leaves; per-frame uniforms (`uRecede`, `uKeepDim`, `uPaintOn`) are reset by `shared.frame` and set by whichever stop is on screen. The city layer uploads nothing when no byte changes. Check with `scripts/journey-reentry.mjs`: `--phase=reentry` (forward, past and back, forward again, a `?p=` jump; frames and city state compared) and `--phase=backward` (through each stop into the next segment and continuously back, twice; no NaN in the camera or dynamic buffers, no frame much darker than forward). Run it for every stop at 1288 and 390 after touching a landmark or beats.ts.
  - **RANGE:** during the shot the bottom-left HUD reads the ball's horizontal distance to the splash (`rangeAt()`, from the real muzzle and splash positions; the scene emits `range`).
  - **Fog banks:** low fog on the water (`fog-banks.ts`, composited after the lab's harbour fog), amount from `banks` keys in route.ts segments (none before the first key).
  - **Framing (fits):** a stop's arrival, dwell and panel keys are `fit`s, not hand-placed poses: route.ts gives the subject (points), the view direction and pitch, and a region (`right` of the teaser on desktop, `below` it on phones, `clear` once it has scrolled away, `panel` beside the chapter panel); `frameSubject()` (`camera.ts`) solves the closest camera that puts every point in that safe area (`src/components/journey/safe-area.ts`, measured from the DOM), again on every resize. Keys around a fit sit on its line of sight (`from: { key, along }`), so the approach stays forward-only at every size; `prefer` and `reach` keep a fitted arrival where a rig's glide needs it (the harbour). Check with `journey.fitCheck()` under `?debug`.
  - **Viewport matrix:** every review capture and trace runs at 1280×720, 1288×719@2, 1366×768, 1440×900, 1512×982, 1920×1080, 390×844 and 430×932; report any frame with a cropped subject, a subject under the teaser or a hidden label.
  - **City windows:** `CityLayer.setWindows(which, { lit, gain })` sets each building's lit fraction and brightness (by OSM id or index); the default is a sparse, varied base. `setFlags(which, { hidden, recede })` hides a building (a stop draws its own) or keeps it out of the recede (`uRecede`, 0..1: the city sinks into the haze round a stop's subject).
  - Review aids: `?stop=N`, `?p=0..1`, `?debug` (stats, stop jumps, pacing, `window.journey`, `journey.traceShot()`, `journey.fitCheck()`), `?accent=`, `?motion=on`, `?fire=τ` (freezes a firing τ s after its trigger, firing on arrival; negative holds before it), `?sweep=θ` (freezes the harbour's radar sweep θ° past its start).
  - `/lab/signal/` stays exactly as it is (lab files untouched; compare with `screenshots/j1/baseline/`).
- `legacy/` is excluded from TypeScript (`tsconfig.json`) and from Tailwind scanning (`@source not` in `global.css`). Don't import from it. Copy what you need into `src/` or `public/`.

## Content
Schemas are in `src/content.config.ts`. Pages read content only through `getContent()` in `src/lib/content.ts`.

**Where entries live**
| Collection | Files | Notes |
|---|---|---|
| `projects` | `src/content/projects/<slug>.md` | Frontmatter + Markdown write-up. `slug` must equal the file name. `tier: featured` needs `problem`, `role`, ≥1 highlight and a write-up; `tier: more` is a small card. `order` is the position within its tier. `scene.color` sets the case-study page accent. |
| `experience` | `src/content/experience/<id>.yaml` | `kind`: internship, volunteer, award, certification or education. Dates are `YYYY-MM`. Optional `link` (e.g. a credential page). |
| `skills` | `src/content/skills.yaml` | `group`: Backend, Cloud, AI, Data or Frontend. Never store which projects use a skill: it's derived from `projects.stack`. |
| `site` | `src/content/site.yaml` | Name, headline, bio, location, availability, socials (GitHub, LinkedIn, email only), resume. |

Only 6 projects are on the site, by decision: Tender Radar, Flame Frontier, AWS OCR pipeline and JobDone (featured), and Satellite Launch Visualizations and Playlist Migrator (more). Everything else stays in `legacy/` and on GitHub.

**Facts and TODOs**
- Write only what a source says (the legacy page, the project's README, or Ziad himself). No invented metrics, users, outcomes or features.
- A value you can't fill becomes a string starting with `TODO:` (add the hint the source gives, if any). Non-string fields that may be unknown (`year`, `media`, `start`, `end`) accept a TODO string.
- An entry with any TODO has `status: draft`. A `ready` entry with a TODO in its frontmatter or write-up **fails the build**.
- `npm run content:todo` lists every TODO with file:line, plus the draft entries.

**References.** `stack` → skills and `relatedProject` → projects use `reference()`. Astro 7 only logs an unknown id and still exits 0, so `getContent()` re-checks every reference, slug and tier order, and every project/experience id `src/journey/route.ts` opens, and throws, which fails `astro build`.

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

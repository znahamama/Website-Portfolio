# Ziad Hamama — Portfolio

A scroll-driven 3D journey through St. John's, Newfoundland and Labrador. Each landmark along the way presents one project or part of my experience. The terrain is real elevation data, the buildings come from OpenStreetMap, and the landmarks are modelled from photographs. The journey opens at Cabot Tower with the signal RECEIVING and ends back there with it TRANSMITTING. Everything on the journey is also at [`/list/`](https://znahamama.github.io/Website-Portfolio/list/), one plain document with no 3D.

Live: https://znahamama.github.io/Website-Portfolio/. **Launch pending:** that address still serves the old static site (its source was `legacy/`, removed from the tree and kept in git history at `7a6cb6f`). This rebuild is on the `rebuild` branch and replaces it when merged, and the old site's page URLs then redirect to their new places.

## The stops

| # | Place | Presents |
|---|---|---|
| 0 | Cabot Tower | Intro (RECEIVING) |
| 1 | Queen's Battery | Flame Frontier: where NASA's space-fire evidence ends |
| 2 | St. John's Harbour | NL Public Tender Radar: eligibility triage for federal IT tenders |
| 3 | The port | AWS Serverless Image Ingestion & OCR Pipeline |
| 4 | Jellybean Row | JobDone: a Flutter and Firebase marketplace for local tasks |
| – | George Street (a passing moment) | Playlist Migrator: moves playlists from Anghami to Spotify |
| 5 | Memorial University | Experience: BSc Computer Science, AWS Certified Solutions Architect – Associate, Software Developer Intern at CAIR |
| – | The night sky (a passing moment) | Global Satellite Launch Visualizations: launches 1957 to 2025 on a globe |
| 6 | Cabot Tower, at dawn | Contact (TRANSMITTING) |

**Recognition:** 2nd place, NASA Space Apps Challenge 2026, St. John's local event, with Flame Frontier.

A cannon shot carries the journey from the battery to the harbour. Memorial University is a first-person walk across the campus at night with four clickable stations: the library, Memorial Tower (graduation), an AWS banner and the CAIR office. The night sky rises from the campus through the clouds into orbit, then comes back down at dawn to Signal Hill.

## Stack

- Astro 7 (static output), TypeScript (strict)
- React islands (`@astrojs/react`)
- three.js, @react-three/fiber, @react-three/drei, @react-three/postprocessing
- Plain CSS on shared design tokens (`src/styles/`), Lenis (scrolling)
- Node 26, npm
- Hosted on GitHub Pages, deployed by GitHub Actions

## How it works

**The journey engine.** The whole journey is data in `src/journey/route.ts`: the stops in order, their real positions, the camera shots and every scroll length. Scroll position is the clock. Each stop has an approach (the travel to it) and a dwell (the time spent there). Passing moments (George Street, the night sky) are shorter stops with no chapter panel of their own.

- **Cameras.** Camera keys are mostly fits, not hand-placed poses: a key names the subject and the screen region it should sit in (beside the text, below it on phones), and the camera is solved to frame it at the current screen size. Most cameras only move forward along the route.
- **Beats.** At the port and Jellybean Row the project plays out as short animated beats (for example, upload → scan → store at the port). Each beat is triggered by scroll, has a minimum play time, and holds the camera until it has finished.
- **Moments.** Memorial University's stations are scroll-driven instead: each station's progress is the scroll position between two cues, so the reader controls the pace exactly.
- **Text is DOM.** All text is HTML over the canvas, and the canvas is `aria-hidden`. Every landmark loads its own geometry (`src/components/three/journey/landmarks/`) and reads the stop's content from `src/content/`, the single source for the journey, `/list/` and the project pages. The case studies (`/projects/*`) and the 404 share `/list/`'s plain document style. Contact is by email: the contact card's and `/list/`'s email link.

**The offline data pipeline.** The scripts in `scripts/` turn source data into small files under `public/journey/`. The site only loads their output.

- **Terrain** (`signal-terrain.mjs`): NRCan HRDEM elevation, read from the cloud-optimized GeoTIFF and packed into 16-bit PNG heightmaps. The mesh is built in a web worker.
- **City** (`osm-city.mjs`): OpenStreetMap buildings, storage tanks, piers and quays for downtown and the Memorial campus, plus the campus walkways and entrances.
- **Globe** (`build-globe.mjs`): Natural Earth coastlines and borders, and NASA Black Marble city lights.
- **Satellites** (`build-satellites.mjs`): Jonathan McDowell's GCAT catalogue summarised by launch date, object type, orbit and country.

**The night-sky data visualization.** Over the night sky's pass, scroll position is the date, from 1957 to February 2025. The globe turns with the date. Countries glow by the number of objects they own, orbit shells fill from the counts, and each launch draws a streak from its country. Filters (object type, orbit) and a country list change what is shown; a country's card gives its count to the current month. The closing finding is computed by the script from the data, not typed by hand.

## Quality

- **Screen sizes.** Framings are checked across a matrix of eight viewports: 1280×720, 1288×719@2, 1366×768, 1440×900, 1512×982, 1920×1080, 390×844 and 430×932.
- **Reduced motion.** With `prefers-reduced-motion` the scene still renders, but all automatic motion is off: the camera snaps to scroll, and animations show their final or still frames. Without WebGL the homepage sends visitors to `/list/`, or to the section or case study a link pointed to (`#contact` → the list's Contact).
- **Keyboard and screen readers.** Everything clickable in 3D is also a real link or button, reachable with Tab and Enter. Station cards move focus in and back, and close with Esc.

**Checks.** The browser checks run in the page with `?debug`, which works only on the dev server or a debug build (`npm run build:debug`); a production build ignores it and ships no debug panel:

```sh
npm run dev
# then open http://localhost:4321/Website-Portfolio/?debug and, in the console:
journey.traceShot()     # camera path: no building hits, no backward steps, framing
journey.orbitTrace()    # night sky: altitude and distance only rise on the way up, only fall on the way down
journey.fitCheck()      # subjects framed and clear of the text at this size
```

The scripted sweeps need the dev server, `playwright-core` (a dev dependency) and a local Chrome:

```sh
node scripts/journey-nan.mjs 1288x719@2                    # NaN sweep: non-finite pixels along the whole journey
node scripts/journey-reentry.mjs screenshots/reentry 1288x719@2 --phase=reentry   # same state however a stop is reached
node scripts/journey-reentry.mjs screenshots/reentry 1288x719@2 --phase=backward  # scrolling back through each stop
node scripts/journey-reentry.mjs screenshots/reentry 1288x719@2 --phase=sky       # night sky to the end and back
node scripts/journey-reentry.mjs screenshots/reentry 1288x719@2 --phase=loop      # the loop's wrap back to the opening
```

`npm run build` also runs `astro check` and fails on content errors: broken references, a `ready` entry with a TODO, or a stop that opens a missing project.

## Running locally

Requires Node 26 (`.nvmrc`).

```sh
npm install
npm run dev        # http://localhost:4321/Website-Portfolio/
npm run check      # type check
npm run build      # type check + static build to dist/
npm run build:debug  # the same, with ?debug available (for the checks above; never deploy it)
npm run preview    # serve dist/
npm run content:todo   # list unfilled content fields and draft entries
```

Review aids on the homepage: `?stop=N` jumps to a stop, `?p=0..1` to a point in the journey, `?motion=on` overrides reduced motion, and (dev or debug build only) `?debug` shows the debug panel.

**Regenerating the data assets.** The generated files are committed, so this is only needed to rebuild them. The scripts use `sharp`, which comes with Astro.

```sh
npm run lab:terrain -- --region journey      # terrain: fetched from NRCan's STAC API
node scripts/osm-city.mjs --region downtown  # city: one Overpass (OpenStreetMap) query
node scripts/osm-city.mjs --region campus
node scripts/build-globe.mjs                 # globe lines and lights
node scripts/build-satellites.mjs            # satellite and launch summaries
```

The terrain and city scripts download their data when run. The globe and satellite scripts read raw files from `screenshots/references/satellites/`, which is gitignored: the raw data is not in the repo. Download them first:

- Natural Earth: `ne_50m_coastline`, `ne_50m_admin_0_boundary_lines_land`, `ne_10m_coastline`, `ne_50m_admin_0_countries` (naturalearthdata.com)
- NASA Black Marble 2016: the `VIIRS_Black_Marble` layer from NASA GIBS (WMS, EPSG:4326), saved as `blackmarble_2016_global_4096.png` and `blackmarble_2016_nl_44-52N_62-50W.png`
- GCAT: `satcat.tsv` and the organisations table, saved as `gcat_orgs.tsv` (planet4589.org/space/gcat)

The exact files and sizes are listed in each script's header.

## Data and credits

- **Terrain:** [NRCan High Resolution Digital Elevation Model (HRDEM) Mosaic](https://open.canada.ca/data/en/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b), CanElevation Series (11_4-mosaic-1m, DTM). Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).
- **Buildings, piers, quays and landmark positions:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
- **Coastlines and borders:** [Natural Earth](https://www.naturalearthdata.com/) (public domain).
- **City lights:** [NASA Black Marble 2016](https://earthobservatory.nasa.gov/features/NightLights) (public domain), via NASA GIBS.
- **Satellites and launches:** [GCAT](https://planet4589.org/space/gcat/) (J. McDowell, planet4589.org/space/gcat), [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Cabot Tower and Queen's Battery are modelled from photographs; the ships are generic.

## Built with

This site was developed with Claude Code as an AI coding tool. The design, direction and review are mine: I set what each stop shows and how it should look, and reviewed every change by scrolling it before it went in.

## Roadmap

- **Cabot Tower (stop 6) and the loop:** built. The morning arrival, TRANSMITTING and the contact card are approved; dusk to night and the seamless loop back to the opening frame are awaiting review.
- **Pacing pass:** done, awaiting review. The journey is 2,879 vh (3,873 before), about 2⅓ minutes at an ordinary scroll (about 3¼ before); the first project's teaser comes after about 13 s instead of 36 s.
- **Launch:** merge `rebuild` into `main` and switch GitHub Pages to GitHub Actions. Done ahead of it: redirects from the old site's URLs, social previews, a sitemap, the pre-launch audit's fixes (`screenshots/audit/REPORT.md`).
- **Project pages:** restyle the case-study pages (`/projects/<slug>/`) to match the journey's look (their nav already matches the journey's).

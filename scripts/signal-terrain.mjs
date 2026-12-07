#!/usr/bin/env node
/**
 * Regenerates the lab terrain heightmap (public/lab/signal/terrain.png + terrain.json)
 * for Signal Hill and the Narrows, St. John's, from Natural Resources Canada open data.
 *
 *   npm run lab:terrain                 # the lab: public/lab/signal/
 *   npm run lab:terrain -- --region journey   # the homepage journey: public/journey/
 *
 * The journey region uses the lab's pixel grid (same 4.396 m pixels, aligned), widened
 * west to Memorial University, north and south. It writes the full grid with the lab's
 * window zero-filled (terrain-outer.png); the homepage loads the lab's own heightmap
 * (copied to terrain-core.png) for that window, so stop 0 is the lab's terrain exactly.
 * Every landmark in src/journey/route.ts that stands on land must be land in the data.
 *
 * Source: the NRCan Data Cube STAC API. Tries HRDEM Mosaic 1 m (DTM, bare earth),
 * then HRDEM Mosaic 2 m, then CDEM. Only the needed window is read from the
 * cloud-optimized GeoTIFF (HTTP range requests), at the coarsest overview that is
 * still finer than the output grid.
 *
 * Output grid: a local east/north metric grid (equirectangular around the bbox
 * centre, accurate to well under a pixel over 5 km), north-up. Height is stored in
 * decimetres, packed 16-bit into R (high byte) and G (low byte) of an 8-bit PNG so
 * the browser decodes it losslessly. Sea and no-data cells are 0 m.
 *
 * Licence: Open Government Licence – Canada
 * https://open.canada.ca/en/open-government-licence-canada
 *
 * If no source yields usable data the script exits non-zero: it never invents terrain.
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fromUrl } from 'geotiff';
import proj4 from 'proj4';
import sharp from 'sharp';

const LAB_BBOX = { west: -52.715, south: 47.555, east: -52.655, north: 47.585 };
const LAB_W = 1024;
const LAB_H = 759;
const region = process.argv.includes('--region') ? process.argv[process.argv.indexOf('--region') + 1] : 'lab';
if (region !== 'lab' && region !== 'journey') throw new Error(`Unknown --region ${region} (lab | journey)`);
const JOURNEY = region === 'journey';
// Journey: whole lab pixels added on each side, so both grids share pixel centres.
const PX_LON = (LAB_BBOX.east - LAB_BBOX.west) / LAB_W;
const PX_LAT = (LAB_BBOX.north - LAB_BBOX.south) / LAB_H;
const GROW = { west: 597, north: 127, south: 177, east: 0 };
const BBOX = JOURNEY
  ? {
      west: +(LAB_BBOX.west - GROW.west * PX_LON).toFixed(8),
      south: +(LAB_BBOX.south - GROW.south * PX_LAT).toFixed(8),
      east: LAB_BBOX.east,
      north: +(LAB_BBOX.north + GROW.north * PX_LAT).toFixed(8),
    }
  : LAB_BBOX;
const OUT_W = JOURNEY ? LAB_W + GROW.west + GROW.east : LAB_W;
const STAC = 'https://datacube.services.geo.ca/stac/api/search';
const SOURCES = [
  { collection: 'hrdem-mosaic-1m', asset: 'dtm', name: 'HRDEM Mosaic 1 m (DTM)' },
  { collection: 'hrdem-mosaic-2m', asset: 'dtm', name: 'HRDEM Mosaic 2 m (DTM)' },
  { collection: 'cdem', asset: 'dem', name: 'CDEM' },
];
// Canada Atlas Lambert, the CRS of the CanElevation mosaics.
proj4.defs(
  'EPSG:3979',
  '+proj=lcc +lat_0=49 +lon_0=-95 +lat_1=49 +lat_2=77 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
);

const OUT_DIR = fileURLToPath(new URL(JOURNEY ? '../public/journey/' : '../public/lab/signal/', import.meta.url));
const R = 6371008.8;
const lat0 = (BBOX.south + BBOX.north) / 2;
const lon0 = (BBOX.west + BBOX.east) / 2;
const mPerDegLat = (Math.PI / 180) * R;
const mPerDegLon = mPerDegLat * Math.cos((lat0 * Math.PI) / 180);
const widthM = (BBOX.east - BBOX.west) * mPerDegLon;
const heightM = (BBOX.north - BBOX.south) * mPerDegLat;
const OUT_H = JOURNEY ? LAB_H + GROW.north + GROW.south : Math.round((OUT_W * heightM) / widthM);
const metresPerPixel = widthM / OUT_W;

async function stacItems(collection) {
  const url = `${STAC}?collections=${collection}&bbox=${BBOX.west},${BBOX.south},${BBOX.east},${BBOX.north}&limit=${JOURNEY ? 10 : 1}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`STAC ${collection}: HTTP ${res.status}`);
  const items = (await res.json()).features ?? [];
  if (!items.length) throw new Error(`STAC ${collection}: no item covers the bbox`);
  return items;
}

function epsgOf(image) {
  const k = image.getGeoKeys() ?? {};
  return k.ProjectedCSTypeGeoKey ?? k.GeographicTypeGeoKey;
}

async function readSource(source) {
  const items = await stacItems(source.collection);
  let first;
  for (const item of items) {
    const r = await readItem(source, item, first?.heights);
    first ??= r;
    if (!r.missing) break;
  }
  return first;
}

/** Reads one STAC item into the output grid. With `into`, only fills cells still missing (0) there. */
async function readItem({ collection, asset, name }, item, into) {
  const href = item.assets?.[asset]?.href;
  if (!href) throw new Error(`${collection}: item ${item.id} has no ${asset} asset`);
  console.log(`· ${name}: ${item.id}\n  ${href}`);

  const tiff = await fromUrl(href, { allowFullFile: false });
  const full = await tiff.getImage(0);
  const epsg = epsgOf(full);
  if (epsg !== 3979) throw new Error(`${collection}: unexpected CRS EPSG:${epsg}`);
  const [ox, oy] = full.getOrigin();
  const [rx, ry] = full.getResolution(); // ry is negative (north-up)
  const nodata = full.getGDALNoData();

  // Projected bbox of the output grid (corners + edge midpoints), plus a margin.
  const pts = [];
  for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1])
    pts.push(proj4('EPSG:4326', 'EPSG:3979', [BBOX.west + fx * (BBOX.east - BBOX.west), BBOX.south + fy * (BBOX.north - BBOX.south)]));
  const margin = 50;
  const minX = Math.min(...pts.map((p) => p[0])) - margin;
  const maxX = Math.max(...pts.map((p) => p[0])) + margin;
  const minY = Math.min(...pts.map((p) => p[1])) - margin;
  const maxY = Math.max(...pts.map((p) => p[1])) + margin;

  // Coarsest overview still at least 2x finer than the output grid.
  const count = await tiff.getImageCount();
  let image = full;
  let scale = 1;
  for (let i = 1; i < count; i++) {
    const ov = await tiff.getImage(i);
    const s = full.getWidth() / ov.getWidth();
    if (Math.abs(rx) * s <= metresPerPixel / 2) { image = ov; scale = s; } else break;
  }
  const px = Math.abs(rx) * scale;
  const py = Math.abs(ry) * scale;
  const left = Math.max(0, Math.floor((minX - ox) / px));
  const right = Math.min(image.getWidth(), Math.ceil((maxX - ox) / px));
  const top = Math.max(0, Math.floor((oy - maxY) / py));
  const bottom = Math.min(image.getHeight(), Math.ceil((oy - minY) / py));
  if (right <= left || bottom <= top) throw new Error(`${collection}: bbox outside raster`);
  console.log(`  overview ${px.toFixed(1)} m/px, window ${right - left}×${bottom - top}`);
  const [raster] = await image.readRasters({ window: [left, top, right, bottom], samples: [0] });
  const W = right - left;
  const H = bottom - top;

  const valid = (v) => Number.isFinite(v) && v > -1000 && v < 10000 && (nodata === null || v !== nodata);
  const sample = (X, Y) => {
    const fx = (X - ox) / px - left - 0.5;
    const fy = (oy - Y) / py - top - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) return NaN;
    const tx = fx - x0, ty = fy - y0;
    const a = raster[y0 * W + x0], b = raster[y0 * W + x0 + 1];
    const c = raster[(y0 + 1) * W + x0], d = raster[(y0 + 1) * W + x0 + 1];
    if (![a, b, c, d].every(valid)) {
      const near = raster[Math.round(fy) * W + Math.round(fx)];
      return valid(near) ? near : NaN;
    }
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };

  const heights = into ?? new Float32Array(OUT_W * OUT_H);
  let missing = 0;
  for (let j = 0; j < OUT_H; j++) {
    const lat = BBOX.north - ((j + 0.5) / OUT_H) * (BBOX.north - BBOX.south);
    for (let i = 0; i < OUT_W; i++) {
      const lon = BBOX.west + ((i + 0.5) / OUT_W) * (BBOX.east - BBOX.west);
      if (into && into[j * OUT_W + i] > 0) continue;
      const [X, Y] = proj4('EPSG:4326', 'EPSG:3979', [lon, lat]);
      const h = sample(X, Y);
      if (Number.isNaN(h)) missing++;
      heights[j * OUT_W + i] = Number.isNaN(h) ? 0 : Math.max(0, h);
    }
  }
  return { item, href, name, collection, heights, missing, overviewMetres: px };
}

function heightAt(heights, lon, lat) {
  const i = Math.round(((lon - BBOX.west) / (BBOX.east - BBOX.west)) * OUT_W - 0.5);
  const j = Math.round(((BBOX.north - lat) / (BBOX.north - BBOX.south)) * OUT_H - 0.5);
  return heights[j * OUT_W + i];
}

// Signal Hill summit and the downtown waterfront: both must be real land,
// or the window didn't cover what we need.
const CHECKS = [
  { name: 'Signal Hill (Cabot Tower, OSM relation 7531386)', lon: -52.6820528, lat: 47.5701133, min: 100 },
  { name: 'Downtown (Water St)', lon: -52.7075, lat: 47.5645, min: 2 },
];
if (JOURNEY) {
  // Every route landmark that stands on land (not the harbour water, the piers or the sky).
  const { ROUTE } = await import('../src/journey/route.ts');
  const ON_LAND = new Set(['cabot-tower', 'queens-battery', 'jellybean-row', 'george-street', 'memorial-university']);
  for (const e of ROUTE) {
    if (ON_LAND.has(e.id)) CHECKS.push({ name: `${e.name} (${e.place.source})`, lon: e.place.lon, lat: e.place.lat, min: 2 });
  }
}

let result;
for (const source of SOURCES) {
  try {
    const r = await readSource(source);
    const failed = CHECKS.filter((c) => !(heightAt(r.heights, c.lon, c.lat) >= c.min));
    if (failed.length) throw new Error(`${source.collection}: no land at ${failed.map((f) => f.name).join(', ')}`);
    result = r;
    break;
  } catch (err) {
    console.warn(`  ✗ ${err.message}`);
  }
}
if (!result) {
  console.error('No NRCan source produced usable terrain. Not writing anything.');
  process.exit(1);
}

// One Gaussian pass before decimetre quantisation. Renormalise over land
// neighbours so water and missing samples never bleed into a coastal slope.
const heights = result.heights.slice();
for (let j = 1; j < OUT_H - 1; j++) {
  for (let i = 1; i < OUT_W - 1; i++) {
    const index = j * OUT_W + i;
    if (result.heights[index] <= 0) continue;
    let sum = 0;
    let weight = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const h = result.heights[index + dz * OUT_W + dx];
        if (h <= 0) continue;
        const w = (dx === 0 ? 2 : 1) * (dz === 0 ? 2 : 1);
        sum += w * h;
        weight += w;
      }
    }
    heights[index] = sum / weight;
  }
}
let max = 0;
for (const h of heights) max = Math.max(max, h);
const rgb = Buffer.alloc(OUT_W * OUT_H * 3);
for (let k = 0; k < heights.length; k++) {
  const dm = Math.min(65535, Math.round(heights[k] * 10));
  rgb[k * 3] = dm >> 8;
  rgb[k * 3 + 1] = dm & 255;
}
mkdirSync(OUT_DIR, { recursive: true });
const core = JOURNEY ? { col: GROW.west, row: GROW.north, width: LAB_W, height: LAB_H } : null;
if (core) {
  for (let j = core.row; j < core.row + core.height; j++)
    for (let i = core.col; i < core.col + core.width; i++) rgb[(j * OUT_W + i) * 3] = rgb[(j * OUT_W + i) * 3 + 1] = 0;
  copyFileSync(fileURLToPath(new URL('../public/lab/signal/terrain.png', import.meta.url)), `${OUT_DIR}terrain-core.png`);
}
await sharp(rgb, { raw: { width: OUT_W, height: OUT_H, channels: 3 } })
  .png({ compressionLevel: 9, palette: false })
  .toFile(`${OUT_DIR}${JOURNEY ? 'terrain-outer.png' : 'terrain.png'}`);

const meta = {
  bbox: BBOX,
  origin: { lat: lat0, lon: lon0 },
  width: OUT_W,
  height: OUT_H,
  widthMetres: +widthM.toFixed(2),
  heightMetres: +heightM.toFixed(2),
  metresPerPixel: +metresPerPixel.toFixed(3),
  encoding: 'height_dm = R*256 + G; metres = height_dm / 10; row 0 = north',
  ...(core
    ? {
        core: {
          ...core,
          file: 'terrain-core.png',
          note: 'Byte copy of public/lab/signal/terrain.png; in terrain-outer.png these cells are 0.',
        },
        outer: 'terrain-outer.png',
      }
    : {}),
  filter: '3x3 Gaussian, positive land samples only',
  maxMetres: +max.toFixed(1),
  checks: Object.fromEntries(CHECKS.map((c) => [c.name, +heightAt(heights, c.lon, c.lat).toFixed(1)])),
  noDataCells: result.missing,
  source: {
    name: result.name,
    collection: result.collection,
    item: result.item.id,
    datetime: result.item.properties?.datetime ?? null,
    href: result.href,
    sampledAtMetres: result.overviewMetres,
    publisher: 'Natural Resources Canada, CanElevation Series',
    dataset: 'https://open.canada.ca/data/en/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b',
  },
  licence: {
    name: 'Open Government Licence – Canada',
    url: 'https://open.canada.ca/en/open-government-licence-canada',
    attribution: 'Contains information licensed under the Open Government Licence – Canada.',
  },
};
writeFileSync(`${OUT_DIR}terrain.json`, `${JSON.stringify(meta, null, 2)}\n`);
console.log(`✓ ${result.name}: ${OUT_W}×${OUT_H} @ ${metresPerPixel.toFixed(2)} m/px, max ${max.toFixed(1)} m, ${result.missing} no-data cells (→ sea level)`);
console.log(`  checks: ${JSON.stringify(meta.checks)}`);

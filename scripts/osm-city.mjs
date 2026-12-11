#!/usr/bin/env node
/**
 * The city layer's data: OpenStreetMap building footprints, storage tanks and the
 * harbour's piers and quays, for one region of the journey, in the route's local
 * frame (metres from Cabot Tower, x east, z south; src/journey/route.ts).
 *
 *   node scripts/osm-city.mjs [--region downtown|campus] [--from file.json]
 *
 * The campus also gets its outdoor walkways (footway, path, pedestrian, steps: no tunnels, covered or indoor ways)
 * and its building entrances (entrance=*): Memorial University's trail, walkers, path lights and the groups at the
 * doors stand on them (landmarks/memorial.ts).
 *
 * Writes public/journey/city/<region>.json. One Overpass query; --from reuses a
 * saved Overpass response (`out geom` JSON) instead of querying.
 *
 * Heights (metres): `height`, else `building:levels` × 3.2 + 1, else an estimate
 * by building type (the HEIGHTS table; most downtown buildings carry no height
 * tag, so the skyline is approximate). `min_height` / `building:min_level` lift
 * the base. Each record keeps its OSM id.
 *
 * Data © OpenStreetMap contributors, available under the Open Database Licence
 * (ODbL): https://www.openstreetmap.org/copyright. The output carries the notice.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const region = arg('--region', 'downtown');

/**
 * Regions: [south, west, north, east]. Downtown covers stops 2–4 and George Street; campus, Memorial University's
 * St. John's campus (OSM way 843545518) and the blocks round it, meeting downtown's west edge.
 */
const REGIONS = {
  downtown: [47.553, -52.726, 47.5695, -52.69],
  campus: [47.5655, -52.7475, 47.5805, -52.7225],
};
const bbox = REGIONS[region];
/** Regions that also carry walkways and entrances. */
const WALKWAYS = new Set(['campus']);
/** Walkway kinds, in the order their codes are written. */
const WALK = ['footway', 'path', 'pedestrian', 'steps'];
if (!bbox) throw new Error(`osm-city: unknown region ${region} (have ${Object.keys(REGIONS).join(', ')})`);

const { toLocal } = await import('../src/journey/route.ts');

/** Regions listed before this one keep the buildings on their side of a shared edge (downtown before campus). */
const earlier = Object.entries(REGIONS)
  .slice(0, Object.keys(REGIONS).indexOf(region))
  .map(([, b]) => b);
const owned = (lat, lon) => earlier.some(([s, w, n, e]) => lat >= s && lat <= n && lon >= w && lon <= e);

/** Height estimates by `building=*` when OSM has neither height nor levels (metres). */
const HEIGHTS = {
  house: 7,
  detached: 7,
  semidetached_house: 7,
  terrace: 9,
  residential: 10,
  apartments: 15,
  shed: 3,
  garage: 3,
  garages: 3,
  hut: 3,
  roof: 4,
  commercial: 12,
  retail: 9,
  office: 15,
  hotel: 20,
  church: 15,
  school: 10,
  industrial: 9,
  warehouse: 9,
  parking: 10,
  public: 12,
  yes: 9,
};
const DEFAULT_H = 9;
const TANK_H = 12;

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

async function query() {
  const b = bbox.join(',');
  const q = `[out:json][timeout:120];(
    way["building"](${b});
    relation["building"](${b});
    way["man_made"~"^(pier|quay|breakwater|storage_tank)$"](${b});
    relation["man_made"~"^(pier|quay)$"](${b});${
      WALKWAYS.has(region)
        ? `
    way["highway"~"^(${WALK.join('|')})$"](${b});
    node["entrance"](${b});`
        : ''
    }
  );out geom;`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams({ data: q }),
        headers: { 'User-Agent': 'portfolio-city-builder/1.0' },
      });
      const text = await res.text();
      if (res.ok && text.startsWith('{')) return JSON.parse(text);
      console.warn(`osm-city: ${url} → ${res.status}, retrying`);
    } catch (e) {
      console.warn(`osm-city: ${url} failed (${e.message}), retrying`);
    }
    await new Promise((r) => setTimeout(r, 4000 * 2 ** attempt));
  }
  throw new Error('osm-city: Overpass unavailable');
}

const from = arg('--from');
const osm = from ? JSON.parse(readFileSync(from, 'utf8')) : await query();

const num = (v) => {
  if (v === undefined) return undefined;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
};

/** Joins open ways (lists of [lat, lon]) into closed rings by matching endpoints. */
function joinRings(ways) {
  const key = (p) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
  const rest = ways.map((w) => [...w]);
  const rings = [];
  while (rest.length) {
    let ring = rest.shift();
    let guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 500) {
      const end = key(ring[ring.length - 1]);
      const i = rest.findIndex((w) => key(w[0]) === end || key(w[w.length - 1]) === end);
      if (i < 0) break;
      const w = rest.splice(i, 1)[0];
      ring = ring.concat(key(w[0]) === end ? w.slice(1) : w.reverse().slice(1));
    }
    if (key(ring[0]) === key(ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}

/** A ring in local decimetres, closing point dropped, near-duplicate points removed (< 0.5 m). */
function localRing(pts) {
  const out = [];
  for (const p of pts) {
    const { x, z } = toLocal(p.lat, p.lon);
    const q = [Math.round(x * 10), Math.round(z * 10)];
    const last = out[out.length - 2] !== undefined ? [out[out.length - 2], out[out.length - 1]] : null;
    if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < 5) continue;
    out.push(q[0], q[1]);
  }
  if (out.length >= 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  return out;
}

function heightOf(t) {
  const h = num(t.height);
  const levels = num(t['building:levels']);
  const roofLevels = num(t['roof:levels']) ?? 0;
  let height;
  let source;
  if (h !== undefined) {
    height = h;
    source = 'height';
  } else if (levels !== undefined) {
    height = (levels + roofLevels * 0.5) * 3.2 + 1;
    source = 'levels';
  } else {
    height = HEIGHTS[t.building] ?? DEFAULT_H;
    source = 'estimate';
  }
  const min = num(t.min_height) ?? (num(t['building:min_level']) !== undefined ? num(t['building:min_level']) * 3.2 : 0);
  return { height, min, source };
}

const buildings = [];
const tanks = [];
const piers = [];
const paths = [];
const entrances = [];
const count = { height: 0, levels: 0, estimate: 0 };
for (const e of osm.elements) {
  const t = e.tags ?? {};
  if (e.type === 'node') {
    if (!t.entrance || !WALKWAYS.has(region)) continue;
    const { x, z } = toLocal(e.lat, e.lon);
    // [osm id, x dm, z dm]
    entrances.push([e.id, Math.round(x * 10), Math.round(z * 10)]);
    continue;
  }
  if (e.type === 'way' && WALK.includes(t.highway)) {
    if (!WALKWAYS.has(region)) continue;
    // Outdoors only: not the tunnels, covered walkways or indoor corridors.
    if ((t.tunnel && t.tunnel !== 'no') || t.covered === 'yes' || t.indoor || String(t.level ?? '').startsWith('-') || String(t.layer ?? '').startsWith('-')) continue;
    const pts = [];
    for (const p of e.geometry) {
      const { x, z } = toLocal(p.lat, p.lon);
      pts.push(Math.round(x * 10), Math.round(z * 10));
    }
    // [osm id, kind (WALK index), x0, z0, …] (open polylines, every node kept: shared nodes join the network)
    if (pts.length >= 4) paths.push([e.id, WALK.indexOf(t.highway), ...pts]);
    continue;
  }
  if (t.man_made === 'storage_tank' && e.type === 'way') {
    const r = localRing(e.geometry);
    if (r.length < 6) continue;
    tanks.push([e.id, Math.round((num(t.height) ?? TANK_H) * 10), ...r]);
  } else if (t.building && t.building !== 'no' && t.building !== 'construction') {
    let rings;
    if (e.type === 'way') rings = [e.geometry];
    else if (e.type === 'relation')
      rings = joinRings((e.members ?? []).filter((m) => m.type === 'way' && m.role === 'outer' && m.geometry).map((m) => m.geometry));
    else continue;
    const { height, min, source } = heightOf(t);
    // A building another region already draws (any node inside its box: Overpass returns every way that touches it)
    // stays there, so the two layers never draw it twice where their boxes meet.
    if (rings.some((g) => g.some((p) => owned(p.lat, p.lon)))) continue;
    for (const g of rings) {
      const r = localRing(g);
      if (r.length < 6) continue;
      count[source]++;
      // [osm id (relations negative), height dm, min dm, ...ring]
      buildings.push([e.type === 'relation' ? -e.id : e.id, Math.round(height * 10), Math.round(min * 10), ...r]);
    }
  } else if (['pier', 'quay', 'breakwater'].includes(t.man_made)) {
    const geoms =
      e.type === 'way'
        ? [e.geometry]
        : (e.members ?? []).filter((m) => m.type === 'way' && m.geometry).map((m) => m.geometry);
    for (const g of geoms) {
      const closed = g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
      const r = localRing(g);
      if (r.length < 4) continue;
      // [osm id, closed (area) 1 | 0 (line: a quay face), width dm (lines; 0 = default), ...points]
      piers.push([e.id, closed ? 1 : 0, Math.round((num(t.width) ?? 0) * 10), ...r]);
    }
  }
}

const out = {
  region,
  bbox: { south: bbox[0], west: bbox[1], north: bbox[2], east: bbox[3] },
  osmBase: osm.osm3s?.timestamp_osm_base ?? null,
  generated: new Date().toISOString().slice(0, 10),
  attribution: '© OpenStreetMap contributors',
  licence: { name: 'ODbL 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/', copyright: 'https://www.openstreetmap.org/copyright' },
  frame: 'Local metres ×10 (decimetres) from Cabot Tower, x east, z south (src/journey/route.ts toLocal).',
  heights: `height tag: ${count.height}, building:levels: ${count.levels}, estimated by type: ${count.estimate} (scripts/osm-city.mjs HEIGHTS)`,
  /** [id, height dm, min height dm, x0, z0, x1, z1, …] */
  buildings,
  /** [id, height dm, x0, z0, …] */
  tanks,
  /** [id, closed 1|0, width dm, x0, z0, …] */
  piers,
  ...(WALKWAYS.has(region)
    ? {
        /** [id, kind (0 footway, 1 path, 2 pedestrian, 3 steps), x0, z0, …]: outdoor walkways, open polylines. */
        paths,
        /** [id, x, z]: building entrances (entrance=*). */
        entrances,
      }
    : {}),
};

const dir = fileURLToPath(new URL('../public/journey/city/', import.meta.url));
mkdirSync(dir, { recursive: true });
const json = JSON.stringify(out);
writeFileSync(`${dir}${region}.json`, json);
console.log(
  `osm-city: ${region}: ${buildings.length} buildings, ${tanks.length} tanks, ${piers.length} piers/quays` +
    (WALKWAYS.has(region) ? `, ${paths.length} walkways, ${entrances.length} entrances` : '') +
    '; ' +
    `${(json.length / 1024).toFixed(0)} KB (${(gzipSync(json).length / 1024).toFixed(0)} KB gzipped). ${out.heights}`,
);

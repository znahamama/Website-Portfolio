#!/usr/bin/env node
/**
 * The night sky's globe (route.ts NIGHT_SKY, landmarks/night-sky.ts): the Earth's lines and lights, as small files in
 * public/journey/nightsky/. Offline; the repo holds only its output.
 *
 * Sources (screenshots/references/satellites/, gitignored; never copy them into the repo):
 *   - Natural Earth (public domain): ne_50m_coastline, ne_50m_admin_0_boundary_lines_land, ne_10m_coastline
 *     (naciscdn.org/naturalearth/…). The 10m coast only inside NL_BOX (the rise's close view of Newfoundland), where it
 *     replaces the 50m one.
 *   - NASA Black Marble 2016 (public domain), the VIIRS_Black_Marble layer from NASA GIBS (gibs.earthdata.nasa.gov,
 *     WMS, EPSG:4326): blackmarble_2016_global_4096.png (the world, 4096 × 2048) and
 *     blackmarble_2016_nl_44-52N_62-50W.png (NL_BOX, 1536 × 1024).
 *
 * Output:
 *   lines.bin   the line groups: u32 version, u32 groups; per group u32 lines, u32 vertices, f32 west, south, east,
 *               north, u16 length per line (padded to 4 bytes), u16 x, y per vertex (quantized in the group's box).
 *               Groups: 0 the coast (50m, NL_BOX cut out), 1 the land borders (50m), 2 the coast in NL_BOX (10m).
 *               Lines are simplified (Douglas–Peucker) and densified to ≤ MAX_SEG degrees, so they follow the sphere.
 *   lights-2k.webp, lights-1k.webp   the world (equirectangular, row 0 = 90°N): R the city lights, G the ground's
 *               own tone (ice and bare land brighter than sea), B 0.
 *   lights-nl.webp                   the same for NL_BOX.
 *
 *   node scripts/build-globe.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'screenshots/references/satellites');
const OUT = path.join(ROOT, 'public/journey/nightsky');
/** Newfoundland and the Gulf: west, south, east, north (deg). Must match NIGHT_SKY.nlBox in route.ts. */
const NL_BOX = [-62, 44, -50, 52];
/** Douglas–Peucker tolerance per group (deg), and the longest segment kept (deg). */
const TOL = { coast: 0.03, borders: 0.03, nl: 0.0025 };
const MAX_SEG = 1;

// ── Shapefile (polylines and polygons as rings) ───────────────────────────────
function readShp(file) {
  const b = fs.readFileSync(path.join(SRC, file));
  const lines = [];
  let o = 100;
  while (o + 8 <= b.length) {
    const len = b.readInt32BE(o + 4) * 2;
    const r = o + 8;
    const type = b.readInt32LE(r);
    if (type === 3 || type === 5) {
      const nParts = b.readInt32LE(r + 36);
      const nPts = b.readInt32LE(r + 40);
      const parts = [];
      for (let i = 0; i < nParts; i++) parts.push(b.readInt32LE(r + 44 + i * 4));
      const p0 = r + 44 + nParts * 4;
      for (let i = 0; i < nParts; i++) {
        const a = parts[i];
        const e = i + 1 < nParts ? parts[i + 1] : nPts;
        const line = [];
        for (let k = a; k < e; k++) line.push([b.readDoubleLE(p0 + k * 16), b.readDoubleLE(p0 + k * 16 + 8)]);
        lines.push(line);
      }
    }
    o = r + len;
  }
  return lines;
}

// ── Geometry ──────────────────────────────────────────────────────────────────
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const L2 = dx * dx + dy * dy;
    let best = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let t = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - ax - dx * t, py - ay - dy * t);
      if (d > best) {
        best = d;
        at = i;
      }
    }
    if (best > tol) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function densify(pts) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / MAX_SEG);
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
  }
  return out;
}

const inBox = ([x, y], [w, s, e, n]) => x >= w && x <= e && y >= s && y <= n;

/** Splits lines at a box: the runs inside it (inside = true) or outside it. */
function clip(lines, box, inside) {
  const out = [];
  for (const line of lines) {
    let run = [];
    for (const p of line) {
      if (inBox(p, box) === inside) run.push(p);
      else {
        if (run.length > 1) out.push(run);
        run = [];
      }
    }
    if (run.length > 1) out.push(run);
  }
  return out;
}

function prepare(lines, tol) {
  return lines.map((l) => densify(simplify(l, tol))).filter((l) => l.length > 1);
}

// ── Lines file ────────────────────────────────────────────────────────────────
function encode(groups) {
  const chunks = [];
  const head = Buffer.alloc(8);
  head.writeUInt32LE(1, 0);
  head.writeUInt32LE(groups.length, 4);
  chunks.push(head);
  for (const { lines, box } of groups) {
    // Lines longer than a u16 count are split.
    const split = lines.flatMap((l) => {
      const parts = [];
      for (let i = 0; i < l.length - 1; i += 65534) parts.push(l.slice(i, i + 65535));
      return parts;
    });
    const nv = split.reduce((s, l) => s + l.length, 0);
    const h = Buffer.alloc(24);
    h.writeUInt32LE(split.length, 0);
    h.writeUInt32LE(nv, 4);
    box.forEach((v, i) => h.writeFloatLE(v, 8 + i * 4));
    chunks.push(h);
    const lens = Buffer.alloc(Math.ceil((split.length * 2) / 4) * 4);
    split.forEach((l, i) => lens.writeUInt16LE(l.length, i * 2));
    chunks.push(lens);
    const v = Buffer.alloc(nv * 4);
    let k = 0;
    const [w, s, e, n] = box;
    for (const l of split)
      for (const [x, y] of l) {
        v.writeUInt16LE(Math.round(((x - w) / (e - w)) * 65535), k);
        v.writeUInt16LE(Math.round(((y - s) / (n - s)) * 65535), k + 2);
        k += 4;
      }
    chunks.push(v);
  }
  return Buffer.concat(chunks);
}

// ── Lights ────────────────────────────────────────────────────────────────────
/**
 * Black Marble's colour: the lights are warm (red ≥ blue); the moonlit ground is blue-grey (blue > red). Lights: what
 * the warm channels hold over the ground's blue; the ground's tone: the blue channel over the open sea's.
 */
async function lights(file, w, h, out) {
  const { data, info } = await sharp(path.join(SRC, file)).removeAlpha().resize(w, h, { kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  const px = Buffer.alloc(info.width * info.height * 3);
  for (let i = 0; i < info.width * info.height; i++) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    const lit = Math.max(0, Math.min(1, (Math.min(r, g) - 0.62 * b) / 100));
    const ground = Math.max(0, Math.min(1, (b - 14) / 72));
    px[i * 3] = Math.round(Math.sqrt(lit) * 255);
    px[i * 3 + 1] = Math.round(ground * 255);
  }
  await sharp(px, { raw: { width: info.width, height: info.height, channels: 3 } })
    .webp({ quality: 82, smartSubsample: true })
    .toFile(path.join(OUT, out));
}

// ── Build ─────────────────────────────────────────────────────────────────────
fs.mkdirSync(OUT, { recursive: true });
const world = [-180, -90, 180, 90];
const coast = prepare(clip(readShp('ne_50m_coastline.shp'), NL_BOX, false), TOL.coast);
const borders = prepare(readShp('ne_50m_admin_0_boundary_lines_land.shp'), TOL.borders);
const nl = prepare(clip(readShp('ne_10m_coastline.shp'), NL_BOX, true), TOL.nl);
fs.writeFileSync(
  path.join(OUT, 'lines.bin'),
  encode([
    { lines: coast, box: world },
    { lines: borders, box: world },
    { lines: nl, box: NL_BOX },
  ]),
);
await lights('blackmarble_2016_global_4096.png', 2048, 1024, 'lights-2k.webp');
await lights('blackmarble_2016_global_4096.png', 1024, 512, 'lights-1k.webp');
await lights('blackmarble_2016_nl_44-52N_62-50W.png', 1024, 683, 'lights-nl.webp');

const count = (ls) => `${ls.length} lines, ${ls.reduce((s, l) => s + l.length, 0)} vertices`;
console.log(`coast (50m): ${count(coast)}\nborders (50m): ${count(borders)}\nNewfoundland coast (10m): ${count(nl)}`);
let total = 0;
for (const f of fs.readdirSync(OUT).sort()) {
  const n = fs.statSync(path.join(OUT, f)).size;
  total += n;
  console.log(`${f.padEnd(18)} ${(n / 1024).toFixed(1).padStart(7)} KB`);
}
console.log(`${'total'.padEnd(18)} ${(total / 1024).toFixed(1).padStart(7)} KB`);

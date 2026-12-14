#!/usr/bin/env node
/**
 * The night sky's data (step 2 of J4c v2): GCAT's satellite catalogue summarised for the globe, written to
 * public/journey/nightsky/. Offline; the repo holds only its output.
 *
 * Sources (screenshots/references/satellites/, gitignored; never copy them into the repo):
 *   - satcat.tsv     GCAT by Jonathan McDowell (planet4589.org/space/gcat), CC-BY 4.0: Type, LDate, State, OpOrbit.
 *   - gcat_orgs.tsv  GCAT's organisations table (planet4589.org/space/gcat/tsv/tables/orgs.tsv), CC-BY 4.0: what each
 *                    State code is (its English names).
 *   - ne_50m_admin_0_countries.*   Natural Earth (public domain): the country shapes (50m: small states such as Singapore have one).
 *
 * It prints the mapping (types, orbit classes, states → Natural Earth shapes; approved 2026-12-13), then writes the
 * summaries the night sky's years read (Output, below) and prints their sizes and the finding. Every number the page
 * shows is computed here from the data.
 *
 *   node scripts/build-satellites.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'screenshots/references/satellites');

// ── The mapping (as approved 2026-12-13) ──────────────────────────────────────
/** Object type, by the first letter of GCAT's Type: payloads, rocket bodies, debris and parts (C components with D). */
const TYPE = { P: 'satellites', R: 'rocket bodies', D: 'debris & parts', C: 'debris & parts' };
/** Rows dropped: Z (GCAT's catalogue errors and reassigned numbers) and rows with no type ("-"). */
const DROP_TYPE = new Set(['Z', '-']);

/** Orbit class from OpOrbit (before the slash); TA and "-" are Other/unknown (counted, not in the orbit filter). */
function orbitOf(op) {
  const base = op.split('/')[0];
  if (base === 'LLEO' || base === 'LEO') return 'LEO';
  if (base === 'MEO') return 'MEO';
  if (base === 'GEO') return 'GEO';
  if (['GTO', 'HEO', 'VHEO', 'EEO'].includes(base)) return 'elliptical';
  if (['CLO', 'DSO', 'SO'].includes(base)) return 'beyond Earth orbit';
  return 'other/unknown';
}

/** States that count under another shape (their own years kept for the tooltip: "incl. Soviet Union 1957–1991"). */
const UNDER = { SU: 'RUS', CSSR: 'CZE', CSFR: 'CZE', BGN: 'BGR' };
// The same place under another name: GCAT's formal name and Natural Earth's FORMAL_EN differ only in the state's name
// ("…Region, China" / "…Region, PRC"). Printed with "(alias)" in the table.
const SAME = { HK: 'HKG' };
/** The international groups (GCAT orgs Type IGO): one "International" entry, no shape. */
const isIntl = (code, org) => code.startsWith('I-') || org?.type === 'IGO';
/** GCAT English names that differ from Natural Earth's (only where both name the same state). */
const NAME_FIX = { USA: 'United States of America', UK: 'United Kingdom', UAE: 'United Arab Emirates', 'South Korea': 'South Korea', 'North Korea': 'North Korea' };

// ── Readers ───────────────────────────────────────────────────────────────────
function tsv(file) {
  const lines = fs.readFileSync(path.join(SRC, file), 'utf8').split('\n');
  const head = lines[0].replace(/^#/, '').split('\t').map((s) => s.trim());
  return lines
    .slice(1)
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const c = l.split('\t');
      return Object.fromEntries(head.map((h, i) => [h, (c[i] ?? '').trim()]));
    });
}

function dbf(file) {
  const b = fs.readFileSync(path.join(SRC, file));
  const n = b.readUInt32LE(4);
  const hl = b.readUInt16LE(8);
  const rl = b.readUInt16LE(10);
  const fields = [];
  for (let o = 32; b[o] !== 0x0d; o += 32) fields.push({ name: b.toString('latin1', o, o + 11).replace(/\0.*$/, ''), len: b[o + 16] });
  const rows = [];
  for (let i = 0; i < n; i++) {
    let o = hl + i * rl + 1;
    const r = {};
    for (const f of fields) {
      r[f.name] = b.toString('utf8', o, o + f.len).replace(/\0+$/, '').trim();
      o += f.len;
    }
    rows.push(r);
  }
  return rows;
}

// ── Mapping report ────────────────────────────────────────────────────────────
const sat = tsv('satcat.tsv');
const orgs = new Map();
for (const o of tsv('gcat_orgs.tsv')) if (!orgs.has(o.Code)) orgs.set(o.Code, { short: o.ShortEName, name: o.EName, type: o.Type, from: o.TStart, to: o.TStop });
const ne = dbf('ne_50m_admin_0_countries.dbf');
const neBy = new Map();
// (By the country's own names, never its sovereign's: France is not the French Southern Lands.)
for (const k of ['ADMIN', 'NAME', 'NAME_LONG', 'FORMAL_EN', 'NAME_EN']) for (const r of ne) if (r[k] && !neBy.has(r[k])) neBy.set(r[k], r);
/** GCAT's 'Philippines, Republic of the' → 'Philippines'. */
const plain = (n) => n.replace(/,.*$/, '').replace(/ \(.*\)$/, '').trim();

const dropped = { Z: 0, '-': 0 };
const types = new Map();
const orbits = new Map();
const states = new Map();
for (const r of sat) {
  const t = r.Type.charAt(0) || '-';
  if (DROP_TYPE.has(t)) {
    dropped[t]++;
    continue;
  }
  const cls = TYPE[t] ?? `UNMAPPED type ${t}`;
  types.set(`${t} → ${cls}`, (types.get(`${t} → ${cls}`) ?? 0) + 1);
  const ok = r.OpOrbit || '-';
  const k = `${ok.split('/')[0]} → ${orbitOf(ok)}`;
  orbits.set(k, (orbits.get(k) ?? 0) + 1);
  states.set(r.State, (states.get(r.State) ?? 0) + 1);
}

const pad = (s, n) => String(s).padEnd(n);
console.log(`rows: ${sat.length}; dropped: Z ${dropped.Z}, "-" ${dropped['-']} (total ${dropped.Z + dropped['-']}); kept ${sat.length - dropped.Z - dropped['-']}\n`);
console.log('TYPE (first letter → class)');
for (const [k, v] of [...types].sort((a, b) => b[1] - a[1])) console.log(`  ${pad(k, 28)} ${v}`);
console.log('\nORBIT (OpOrbit before the slash → class)');
for (const [k, v] of [...orbits].sort((a, b) => b[1] - a[1])) console.log(`  ${pad(k, 30)} ${v}`);

console.log('\nSTATE (GCAT code · GCAT English name · objects → Natural Earth shape)');
const unmapped = [];
let intl = 0;
/** GCAT State → its shape: { a3 } (a Natural Earth ADM0_A3), { intl: true } or null (no shape). */
const stateTo = new Map();
for (const [code, count] of [...states].sort((a, b) => b[1] - a[1])) {
  const o = orgs.get(code);
  let to;
  if (!o) to = 'UNMAPPED (not in GCAT orgs)';
  else if (isIntl(code, o)) {
    to = 'International (no shape)';
    intl += count;
    stateTo.set(code, { intl: true });
  } else if (UNDER[code]) {
    const r = ne.find((x) => x.ADM0_A3 === UNDER[code]);
    to = `${r.ADMIN} [${r.ADM0_A3}] (as ${o.name}, ${o.from.slice(0, 4)}–${o.to.slice(0, 4)})`;
    stateTo.set(code, { a3: r.ADM0_A3, under: { name: o.short || o.name, from: o.from.slice(0, 4), to: o.to.slice(0, 4) } });
  } else if (SAME[code]) {
    const r = ne.find((x) => x.ADM0_A3 === SAME[code]);
    to = `${r.ADMIN} [${r.ADM0_A3}] (alias: ${r.FORMAL_EN})`;
    stateTo.set(code, { a3: r.ADM0_A3 });
  } else {
    const r = neBy.get(NAME_FIX[o.short] ?? o.short) ?? neBy.get(o.name) ?? neBy.get(plain(o.name));
    to = r ? `${r.ADMIN} [${r.ADM0_A3}]` : 'UNMAPPED (no Natural Earth 50m shape)';
    if (r) stateTo.set(code, { a3: r.ADM0_A3 });
  }
  if (to.startsWith('UNMAPPED')) unmapped.push([code, o?.name ?? '-', count]);
  console.log(`  ${pad(code, 7)} ${pad((o?.name ?? '-').slice(0, 44), 45)} ${String(count).padStart(6)}  → ${to}`);
}
console.log(`\nInternational: ${intl} objects`);
console.log(`Unmapped (counted in the totals, no shape): ${unmapped.map(([c, n, k]) => `${c} ${n} (${k})`).join('; ') || 'none'}`);

// ── Output (public/journey/nightsky/) ─────────────────────────────────────────
// Every number the page shows is computed here. Files (the .bin files gzipped inside: no .gz name, which some servers
// would send with Content-Encoding and others not; the page checks the gzip header itself):
//   sky.json        countries (index i = id i + 1 in ids.bin; the last, International, has no shape), the years, the
//                   date range, each year's monthly shape (the share of its objects launched by each month's end, all
//                   owners: the page's within-year interpolation), the finding.
//   objects.bin     u16 counts [country][year][type 3][orbit 4] (types: satellites, rocket bodies, debris & parts; orbits:
//                   LEO, MEO, GEO, other: elliptical, beyond Earth orbit, unknown). Objects by launch year (debris: its
//                   parent's launch).
//   launches.bin    one record per distinct Launch_Tag, by date: u16 days since 1957-01-01 [n], u8 origin country [n]
//                   (the country owning the launch's first payload; if that has no shape, the first object's that has
//                   one), u8 payloads aboard [n] (capped at 255), u8 the first payload's orbit (0–3) [n].
//   ids.bin         the country raster, equirectangular W × H, row 0 = 90°S, u8: 0 none, i + 1 country i.
import zlib from 'node:zlib';

const OUT = path.join(ROOT, 'public/journey/nightsky');
const Y0 = 1957;
const TYPE3 = { P: 0, R: 1, D: 2, C: 2 };
const ORB4 = { LEO: 0, MEO: 1, GEO: 2 };
const W = 2048;
const H = 1024;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** GCAT's LDate ("1957 Oct  4", sometimes without a day or with a "?") → { y, m (0–11), d }. */
function ldate(s) {
  const m = s.match(/^(\d{4})(?:\s+([A-Z][a-z]{2}))?(?:\s+(\d+))?/);
  if (!m) return null;
  return { y: +m[1], m: m[2] ? MON.indexOf(m[2]) : 0, d: m[3] ? +m[3] : 1 };
}
const dayNo = (t) => Math.round((Date.UTC(t.y, t.m, t.d) - Date.UTC(Y0, 0, 1)) / 864e5);
const fracYear = (t) => t.y + (Date.UTC(t.y, t.m, t.d) - Date.UTC(t.y, 0, 1)) / (Date.UTC(t.y + 1, 0, 1) - Date.UTC(t.y, 0, 1));

const kept = sat.filter((r) => !DROP_TYPE.has(r.Type.charAt(0) || '-'));
const dates = kept.map((r) => ldate(r.LDate));
const last = dates.reduce((a, b) => (b && (!a || dayNo(b) > dayNo(a)) ? b : a), null);
const Y1 = last.y;
const NY = Y1 - Y0 + 1;

// Countries: every shape with objects, by objects (most first); International last.
const a3Of = (code) => stateTo.get(code);
const totalBy = new Map();
for (const r of kept) {
  const s = a3Of(r.State);
  const k = s?.intl ? 'INTL' : s?.a3;
  if (k) totalBy.set(k, (totalBy.get(k) ?? 0) + 1);
}
const shapes = [...totalBy].filter(([k]) => k !== 'INTL').sort((a, b) => b[1] - a[1]).map(([k]) => k);
if (shapes.length > 254) throw new Error(`${shapes.length} countries: more than a u8 raster holds`);
const index = new Map(shapes.map((k, i) => [k, i]));
const INTL = shapes.length;
index.set('INTL', INTL);
const NC = shapes.length + 1;

const counts = new Uint16Array(NC * NY * 12);
const first = new Array(NC).fill(Infinity);
const monthly = Array.from({ length: NY }, () => new Array(12).fill(0));
const finding = { starlink: 0, satellites: 0 };
kept.forEach((r, i) => {
  const t = dates[i];
  const s = a3Of(r.State);
  const c = index.get(s?.intl ? 'INTL' : s?.a3);
  const ty = TYPE3[r.Type.charAt(0)];
  if (ty === 0) {
    finding.satellites++;
    if (/^Starlink/i.test(r.Name)) finding.starlink++;
  }
  if (!t || c === undefined) return;
  const o = ORB4[orbitOf(r.OpOrbit || '-')] ?? 3;
  const k = (c * NY + (t.y - Y0)) * 12 + ty * 4 + o;
  if (counts[k] === 65535) throw new Error('u16 overflow');
  counts[k]++;
  first[c] = Math.min(first[c], t.y);
  monthly[t.y - Y0][t.m]++;
});
const shape = monthly.map((m) => {
  const tot = m.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return m.map((v) => Math.round(((acc += v) / tot) * 1000) / 1000);
});

// Launches: by Launch_Tag, in file order (GCAT lists a launch's objects by piece).
const launches = new Map();
kept.forEach((r, i) => {
  const t = dates[i];
  if (!t || !r.Launch_Tag || r.Launch_Tag === '-') return;
  let L = launches.get(r.Launch_Tag);
  if (!L) launches.set(r.Launch_Tag, (L = { day: dayNo(t), origin: null, any: null, payloads: 0, orbit: 3 }));
  L.day = Math.min(L.day, dayNo(t));
  const s = a3Of(r.State);
  const c = s?.a3 ? index.get(s.a3) : undefined;
  if (TYPE3[r.Type.charAt(0)] === 0) {
    if (L.payloads === 0) {
      L.orbit = ORB4[orbitOf(r.OpOrbit || '-')] ?? 3;
      L.firstShapeless = c === undefined;
      if (c !== undefined) L.origin = c;
    }
    L.payloads++;
  }
  if (L.any === null && c !== undefined) L.any = c;
});
const list = [...launches.values()].sort((a, b) => a.day - b.day);
let fallback = 0;
let skipped = 0;
const out = list.filter((L) => {
  if (L.origin === null) {
    if (L.any === null) {
      skipped++;
      return false;
    }
    L.origin = L.any;
    fallback++;
  }
  return true;
});
const nL = out.length;
const lb = Buffer.alloc(4 + nL * 5);
lb.writeUInt32LE(nL, 0);
out.forEach((L, i) => {
  lb.writeUInt16LE(L.day, 4 + i * 2);
  lb[4 + nL * 2 + i] = L.origin;
  lb[4 + nL * 3 + i] = Math.min(255, L.payloads);
  lb[4 + nL * 4 + i] = L.orbit;
});

// The raster: each country's polygons (even–odd), then a 3 × 3 stamp at its label point (small states keep a pixel).
function readPolys(file) {
  const b = fs.readFileSync(path.join(SRC, file));
  const recs = [];
  let o = 100;
  while (o + 8 <= b.length) {
    const len = b.readInt32BE(o + 4) * 2;
    const r = o + 8;
    const rings = [];
    if (b.readInt32LE(r) === 5) {
      const nParts = b.readInt32LE(r + 36);
      const nPts = b.readInt32LE(r + 40);
      const parts = [];
      for (let i = 0; i < nParts; i++) parts.push(b.readInt32LE(r + 44 + i * 4));
      const p0 = r + 44 + nParts * 4;
      for (let i = 0; i < nParts; i++) {
        const ring = [];
        for (let k = parts[i]; k < (i + 1 < nParts ? parts[i + 1] : nPts); k++) ring.push([b.readDoubleLE(p0 + k * 16), b.readDoubleLE(p0 + k * 16 + 8)]);
        rings.push(ring);
      }
    }
    recs.push(rings);
    o = r + len;
  }
  return recs;
}
const polys = readPolys('ne_50m_admin_0_countries.shp');
const ids = new Uint8Array(W * H);
const label = new Map();
ne.forEach((row, ri) => {
  const c = index.get(row.ADM0_A3);
  if (c === undefined || c === INTL) return;
  const rings = polys[ri];
  for (let y = 0; y < H; y++) {
    const lat = -90 + ((y + 0.5) * 180) / H;
    const xs = [];
    for (const ring of rings)
      for (let k = 0; k < ring.length - 1; k++) {
        const [x0, y0] = ring[k];
        const [x1, y1] = ring[k + 1];
        if ((y0 <= lat) !== (y1 <= lat)) xs.push(x0 + ((lat - y0) / (y1 - y0)) * (x1 - x0));
      }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.ceil(((xs[k] + 180) / 360) * W - 0.5);
      const b = Math.floor(((xs[k + 1] + 180) / 360) * W - 0.5);
      for (let x = Math.max(0, a); x <= Math.min(W - 1, b); x++) ids[y * W + x] = c + 1;
    }
  }
  if (!label.has(c)) label.set(c, [+row.LABEL_X, +row.LABEL_Y]);
});
for (const [c, [lon, lat]] of label) {
  const x = Math.floor(((lon + 180) / 360) * W);
  const y = Math.floor(((lat + 90) / 180) * H);
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const k = Math.min(H - 1, Math.max(0, y + dy)) * W + ((x + dx + W) % W);
      if (!ids[k]) ids[k] = c + 1;
    }
}
const pixels = new Array(NC).fill(0);
for (const v of ids) if (v) pixels[v - 1]++;

// Names: Natural Earth's short name; the states counted under a shape, with their years.
const NAME_SHOW = { USA: 'United States' };
// (Their years are their objects' launch years, not the state's own dates; one entry per name.)
const yearsOf = new Map();
kept.forEach((r, i) => {
  const t = dates[i];
  if (!t || !stateTo.get(r.State)?.under) return;
  const y = yearsOf.get(r.State) ?? [Infinity, -Infinity];
  yearsOf.set(r.State, [Math.min(y[0], t.y), Math.max(y[1], t.y)]);
});
const under = new Map();
for (const [code, s] of stateTo) {
  if (!s.under || !yearsOf.has(code)) continue;
  // (Within the state's own years: GCAT files some later owners under an old code, e.g. BGN, whose objects are all
  // from 2018 on; those are the country itself, not the old state.)
  const [f0, t0] = yearsOf.get(code);
  const from = Math.max(f0, +s.under.from);
  const to = Math.min(t0, +s.under.to);
  if (from > to) continue;
  const l = under.get(s.a3) ?? under.set(s.a3, []).get(s.a3);
  const same = l.find((x) => x.name === s.under.name);
  if (same) [same.from, same.to] = [Math.min(same.from, from), Math.max(same.to, to)];
  else l.push({ name: s.under.name, from, to });
}
const countries = shapes.map((a3, i) => {
  const r = ne.find((x) => x.ADM0_A3 === a3);
  const [lon, lat] = label.get(i);
  return { a3, name: NAME_SHOW[a3] ?? r.NAME, first: first[i], ...(under.has(a3) ? { incl: under.get(a3) } : {}), lat: +lat.toFixed(2), lon: +lon.toFixed(2) };
});
countries.push({ a3: 'INTL', name: 'International', first: first[INTL], note: 'International organisations (no country shape)' });

const pct = Math.round((100 * finding.starlink) / finding.satellites);
const to = `${MON[last.m].toUpperCase()} ${last.y}`;
const sky = {
  source: 'GCAT (J. McDowell, planet4589.org/space/gcat), CC-BY 4.0; Natural Earth (public domain). Built by scripts/build-satellites.mjs.',
  years: [Y0, Y1],
  end: { day: dayNo(last), year: +fracYear(last).toFixed(4), label: to },
  first: { year: +fracYear(dates[kept.findIndex((r) => r.Type.startsWith('P'))]).toFixed(4), country: index.get('RUS') },
  raster: [W, H],
  types: ['Satellites', 'Rocket bodies', 'Debris & parts'],
  orbits: ['LEO', 'MEO', 'GEO', 'other'],
  shape,
  countries,
  finding: { ...finding, pct, to, text: `Starlink = ${pct}% of all satellites ever launched · ${finding.starlink.toLocaleString('en-US')} of ${finding.satellites.toLocaleString('en-US')} · to ${to}` },
};

fs.mkdirSync(OUT, { recursive: true });
const gz = (b) => zlib.gzipSync(b, { level: 9 });
const files = {
  'sky.json': Buffer.from(JSON.stringify(sky)),
  'objects.bin': gz(Buffer.from(counts.buffer)),
  'launches.bin': gz(lb),
  'ids.bin': gz(Buffer.from(ids.buffer)),
};
console.log(`\n── Output (${path.relative(ROOT, OUT)}) ──`);
let total = 0;
for (const [f, b] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT, f), b);
  total += b.length;
  console.log(`  ${pad(f, 18)} ${(b.length / 1024).toFixed(1)} KB`);
}
console.log(`  total              ${(total / 1024).toFixed(1)} KB`);
console.log(`\ncountries ${shapes.length} + International; years ${Y0}–${Y1} (last launch ${to} ${last.d}); launches ${nL} (origin from another object: ${fallback}; no shape at all, left out: ${skipped})`);
console.log(`smallest rasters: ${countries.map((c, i) => [c.a3, pixels[i]]).filter((x) => x[0] !== 'INTL').sort((a, b) => a[1] - b[1]).slice(0, 6).map((x) => x.join(' ')).join(', ')}`);
console.log(`finding: ${sky.finding.text}`);

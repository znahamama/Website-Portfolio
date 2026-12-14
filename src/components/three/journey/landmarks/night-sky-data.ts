import { withBase } from '../../../../lib/url';

/**
 * The night sky's data (J4c v2 step 2): GCAT's catalogue as summarised by scripts/build-satellites.mjs
 * (public/journey/nightsky/: sky.json, objects.bin, launches.bin, ids.bin; gzipped). No three.js here.
 *
 * Objects count by launch year (debris: its parent's launch). Within a year the count rises by that year's monthly shape
 * (all owners), so the date axis is continuous and the last year (2025, to 15 Feb) is whole at the catalogue's end.
 */

export interface SkyCountry {
  a3: string;
  name: string;
  first: number;
  incl?: { name: string; from: number; to: number }[];
  note?: string;
  lat?: number;
  lon?: number;
}

export interface SkyMeta {
  years: [number, number];
  end: { day: number; year: number; label: string };
  first: { year: number; country: number };
  raster: [number, number];
  shape: number[][];
  countries: SkyCountry[];
  finding: { starlink: number; satellites: number; pct: number; to: string; text: string };
}

export interface SkyData {
  meta: SkyMeta;
  /** Countries (the last, International, has no shape). */
  nc: number;
  ny: number;
  y0: number;
  /** [country][year][12] objects launched that year; and the same summed over the years before it. */
  counts: Uint16Array;
  before: Float32Array;
  /** Launches, by date: the date (fractional year), origin country, payloads aboard, the first payload's orbit (0–3). */
  launch: { n: number; date: Float32Array; origin: Uint8Array; payloads: Uint8Array; orbit: Uint8Array };
  /** The country raster: W × H, row 0 = 90°S; 0 none, i + 1 country i. */
  ids: Uint8Array;
}

/** A gzipped file (scripts/build-satellites.mjs), whether or not the server already decoded it (by the gzip header). */
async function gunzip(url: string) {
  const r = await fetch(withBase(url));
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export async function loadSky(): Promise<SkyData> {
  const [meta, objects, launches, ids] = await Promise.all([
    fetch(withBase('journey/nightsky/sky.json')).then((r) => r.json() as Promise<SkyMeta>),
    gunzip('journey/nightsky/objects.bin'),
    gunzip('journey/nightsky/launches.bin'),
    gunzip('journey/nightsky/ids.bin'),
  ]);
  const [y0, y1] = meta.years;
  const ny = y1 - y0 + 1;
  const nc = meta.countries.length;
  const counts = new Uint16Array(objects.buffer, objects.byteOffset, objects.byteLength / 2);
  const before = new Float32Array(nc * ny * 12);
  for (let c = 0; c < nc; c++)
    for (let k = 0; k < 12; k++) {
      let acc = 0;
      for (let y = 0; y < ny; y++) {
        const i = (c * ny + y) * 12 + k;
        before[i] = acc;
        acc += counts[i]!;
      }
    }
  const dv = new DataView(launches.buffer, launches.byteOffset, launches.byteLength);
  const n = dv.getUint32(0, true);
  const date = new Float32Array(n);
  const t0 = Date.UTC(y0, 0, 1);
  for (let i = 0; i < n; i++) {
    const ms = t0 + dv.getUint16(4 + i * 2, true) * 864e5;
    const y = new Date(ms).getUTCFullYear();
    const a = Date.UTC(y, 0, 1);
    date[i] = y + (ms - a) / (Date.UTC(y + 1, 0, 1) - a);
  }
  const at = (k: number) => new Uint8Array(launches.buffer, launches.byteOffset + 4 + n * k, n);
  return { meta, nc, ny, y0, counts, before, launch: { n, date, origin: at(2), payloads: at(3), orbit: at(4) }, ids };
}

/** The share of year y's objects launched by the date's point in it (0..1), from the year's monthly shape. */
export function yearShare(sky: SkyData, date: number) {
  const y = Math.floor(date) - sky.y0;
  if (y < 0) return { y: 0, s: 0 };
  if (y >= sky.ny) return { y: sky.ny - 1, s: 1 };
  let m = (date - Math.floor(date)) * 12;
  // (The catalogue's last year ends mid-month: its months are stretched so the year is whole at the last launch.)
  if (y === sky.ny - 1) {
    const mEnd = (sky.meta.end.year - Math.floor(date)) * 12;
    m = Math.min(12, (m * Math.ceil(mEnd)) / mEnd);
  }
  const k = Math.min(11, Math.floor(m));
  const sh = sky.meta.shape[y]!;
  const a = k === 0 ? 0 : sh[k - 1]!;
  return { y, s: a + (sh[k]! - a) * (m - k) };
}

/** Cell k (type · 4 + orbit) is in the filter: type 0 all, 1–3 one type; orbit 0 all, 1–3 LEO, MEO, GEO. */
export function cellIn(k: number, type: number, orbit: number) {
  return (type === 0 || ((k / 4) | 0) === type - 1) && (orbit === 0 || k % 4 === orbit - 1);
}

/** Country c's objects up to the date, per cell (out[12]). */
export function cellsAt(sky: SkyData, c: number, date: number, out: Float32Array) {
  const { y, s } = yearShare(sky, Math.min(date, sky.meta.end.year));
  const base = (c * sky.ny + y) * 12;
  for (let k = 0; k < 12; k++) out[k] = sky.before[base + k]! + s * sky.counts[base + k]!;
  if (date < sky.y0) out.fill(0);
  return out;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** The date with its month ("MAR 2019"; the catalogue's end, its own label): a country's card. */
export function monthLabel(sky: SkyData, date: number) {
  if (date >= sky.meta.end.year - 1e-4) return sky.meta.end.label;
  const y = Math.floor(date);
  return `${MONTHS[Math.min(11, Math.floor((date - y) * 12))]} ${y}`;
}

/** The date's label for the HUD: the year; within the catalogue's last year, its month ("FEB 2025"). */
export function dateLabel(sky: SkyData, date: number) {
  const y = Math.floor(date);
  if (y < sky.meta.years[1]) return String(y);
  if (date >= sky.meta.end.year - 1e-4) return sky.meta.end.label;
  return `${MONTHS[Math.min(11, Math.floor((date - y) * 12))]} ${y}`;
}

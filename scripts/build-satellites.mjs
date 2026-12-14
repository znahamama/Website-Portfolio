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
 * This first version only prints the mapping (types, orbit classes, states → Natural Earth shapes) for review; it
 * writes nothing yet. Every number the page shows will be computed here from the data.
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
for (const [code, count] of [...states].sort((a, b) => b[1] - a[1])) {
  const o = orgs.get(code);
  let to;
  if (!o) to = 'UNMAPPED (not in GCAT orgs)';
  else if (isIntl(code, o)) {
    to = 'International (no shape)';
    intl += count;
  } else if (UNDER[code]) {
    const r = ne.find((x) => x.ADM0_A3 === UNDER[code]);
    to = `${r.ADMIN} [${r.ADM0_A3}] (as ${o.name}, ${o.from.slice(0, 4)}–${o.to.slice(0, 4)})`;
  } else if (SAME[code]) {
    const r = ne.find((x) => x.ADM0_A3 === SAME[code]);
    to = `${r.ADMIN} [${r.ADM0_A3}] (alias: ${r.FORMAL_EN})`;
  } else {
    const r = neBy.get(NAME_FIX[o.short] ?? o.short) ?? neBy.get(o.name) ?? neBy.get(plain(o.name));
    to = r ? `${r.ADMIN} [${r.ADM0_A3}]` : 'UNMAPPED (no Natural Earth 50m shape)';
  }
  if (to.startsWith('UNMAPPED')) unmapped.push([code, o?.name ?? '-', count]);
  console.log(`  ${pad(code, 7)} ${pad((o?.name ?? '-').slice(0, 44), 45)} ${String(count).padStart(6)}  → ${to}`);
}
console.log(`\nInternational: ${intl} objects`);
console.log(`Unmapped (counted in the totals, no shape): ${unmapped.map(([c, n, k]) => `${c} ${n} (${k})`).join('; ') || 'none'}`);

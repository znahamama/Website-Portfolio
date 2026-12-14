// The journey's re-entry check: every stop must look right however a reader reaches it.
//
//   node scripts/journey-reentry.mjs <outdir> [WxH@dpr] [stop,...] [--phase=reentry|backward|sky|all]
//
// Needs the dev server (npm run dev), playwright-core (a dev dependency) and a local Chrome.
//
// reentry: for each stop, (A) scroll forward into it, (B) scroll on past the next stop, back above this one and forward
//   into it again, (C) a fresh ?p= jump to the same point; same point, same settle time. Compares the city layer's state
//   (hidden buildings, window bytes, recede, keep-dim, near) and the frames. State hashes can differ by George Street's
//   breathing bars (its beat): hiddenBytes must match.
// backward: for each stop, scroll forward through it into the segment after it, then back continuously in small steps
//   (about 2 vh a frame, a wheel's pace) to before it, twice over (forward again, past, back again), sampling the same
//   positions every 10 vh both ways, each once the camera's own eased position has reached it. Hard checks at every sample: no NaN in a dynamic buffer (instanced and small
//   attributes) or the camera, and the frame's lower two-thirds no more than 20 points darker than the forward frame
//   there. (Inside a dwell the frames differ legitimately: forward the beat plays with the camera held, backward the
//   finished state shows.) Exits 1 when a check fails.
// sky (the night sky and END, stop id `night-sky`): (A) parked in the years' pass; then at a wheel's pace on through the
//   descent to the page's end, and continuously back into the pass, sampling every 10 vh of the descent both ways (no NaN
//   pixel, nanCheck; no NaN in the camera or a dynamic buffer), then parked at the same point (B); then a fresh ?p= jump to
//   the end and back the same way (C). Hard checks: at B and C the world's shared sky (uHaze, uFog, uLightDir: the dawn
//   puts them back exactly) and the city layers' window bytes match A's, the filter panel and the year are back, and the
//   frame matches A's (mean difference ≤ 6; the years' streaks and the globe's turn are scroll-driven, so it holds).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const [out, sz = '1288x719@2', only = ''] = args;
const phase = flags.phase ?? 'all';
fs.mkdirSync(out, { recursive: true });
const [wh, dpr = '1'] = sz.split('@');
const [W, H] = wh.split('x').map(Number);
const suffix = `${wh}${dpr !== '1' ? '@' + dpr : ''}`;
// Point (vh into the dwell) and settle (ms) for the re-entry phase: a state that holds.
const STOPS = {
  harbour: { d: 60, wait: 9000 },
  port: { d: 330, wait: 16000 },
  'jellybean-row': { d: 300, wait: 16000 },
  'george-street': { d: 64, wait: 15000 },
  'memorial-university': { d: 250, wait: 16000 },
};
const list = only ? only.split(',') : [...Object.keys(STOPS), 'night-sky'];
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
let failed = false;

const open = async () => {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: +dpr });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  return page;
};
const boot = async (page, q) => {
  await page.goto('http://localhost:4321/Website-Portfolio/?debug&motion=on' + q);
  await page.waitForFunction(() => window.journey?.fitCheck && window.journey.stats.fps > 0, null, { timeout: 90000 });
  await page.addStyleTag({ content: '.debug{display:none!important}' });
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.journey.fitCheck());
};
const entry = (page, id) =>
  page.evaluate((id) => {
    const t = window.journey.timeline;
    const i = t.entries.findIndex((x) => x.entry.id === id);
    const e = t.entries[i];
    const next = t.entries[i + 1];
    return { start: e.start, dwell: e.dwellStart, end: e.end, nextEnd: next ? next.end : e.end + 200, total: t.total };
  }, id);
/** Scrolls from a to b in steps of `step` vh, one per animation frame (every frame in between renders). */
const glide = (page, a, b, step = 6) =>
  page.evaluate(
    async ([a, b, step]) => {
      const n = Math.max(1, Math.ceil(Math.abs(b - a) / step));
      for (let k = 1; k <= n; k++) {
        window.journey.scrollTo(a + ((b - a) * k) / n, true);
        await new Promise((r) => requestAnimationFrame(() => r()));
      }
    },
    [a, b, step],
  );
/** Mean pixel difference, share of strongly different pixels, and the near-black share of each frame's lower 2/3. */
const compare = (page, x, y) =>
  page.evaluate(
    async ([x, y]) => {
      const img = async (b64) => createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
      const [a, b] = [await img(x), await img(y)];
      const c = new OffscreenCanvas(a.width, a.height).getContext('2d');
      const y0 = Math.floor(a.height / 3);
      c.drawImage(a, 0, 0);
      const da = c.getImageData(0, 0, a.width, a.height).data;
      c.drawImage(b, 0, 0);
      const db = c.getImageData(0, 0, a.width, a.height).data;
      let s = 0;
      let big = 0;
      let darkA = 0;
      let darkB = 0;
      let low = 0;
      for (let i = 0; i < da.length; i += 4) {
        const v = (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])) / 3;
        s += v;
        if (v > 48) big++;
        if (i / 4 >= y0 * a.width) {
          low++;
          if (da[i] + da[i + 1] + da[i + 2] < 18) darkA++;
          if (db[i] + db[i + 1] + db[i + 2] < 18) darkB++;
        }
      }
      const n = da.length / 4;
      return { mean: +(s / n).toFixed(2), bigPct: +((100 * big) / n).toFixed(2), darkA: +((100 * darkA) / low).toFixed(1), darkB: +((100 * darkB) / low).toFixed(1) };
    },
    [x.toString('base64'), y.toString('base64')],
  );
/** NaN anywhere it can come from per-frame state: the camera, and every small or instanced attribute of a visible mesh. */
const sane = (page) =>
  page.evaluate(() => {
    const bad = [];
    const c = window.journey.__cam;
    if (![...c.position.toArray(), c.fov].every(Number.isFinite)) bad.push('camera');
    window.journey.__scene.traverse((o) => {
      if (!o.visible || !o.geometry?.attributes) return;
      for (const [name, at] of Object.entries(o.geometry.attributes)) {
        if (!at.isInstancedBufferAttribute && at.array.length > 20000) continue;
        const n = at.isInstancedBufferAttribute ? Math.min(at.array.length, (o.geometry.instanceCount ?? at.count) * at.itemSize) : at.array.length;
        for (let i = 0; i < n; i++)
          if (!Number.isFinite(at.array[i])) {
            bad.push(`${o.type}:${name}`);
            break;
          }
      }
    });
    return bad;
  });

// ── Re-entry: forward, after a round trip, after a jump. ──
async function reentry(id) {
  const { d, wait } = STOPS[id];
  const page = await open();
  const snap = async (name) => {
    const state = await page.evaluate(() => {
      window.journey.fitCheck();
      // Every city layer (downtown, the campus), in a fixed order.
      const mats = new Set();
      window.journey.__scene.traverse((o) => {
        if (o.material?.uniforms?.uKeepDim && o.material.uniforms.uWindows) mats.add(o.material);
      });
      const list = [...mats].sort((a, b) => a.uniforms.uWindows.value.image.data.length - b.uniforms.uWindows.value.image.data.length);
      let h = 0;
      let hidden = 0;
      for (const m of list) {
        const bytes = m.uniforms.uWindows.value.image.data;
        for (let i = 0; i < bytes.length; i++) h = (h * 31 + bytes[i]) >>> 0;
        for (let i = 2; i < bytes.length; i += 4) if (bytes[i] === 255) hidden++;
      }
      const u = (k) => list.map((m) => +m.uniforms[k].value.toFixed(3)).join('/');
      return { hash: h, hiddenBytes: hidden, recede: u('uRecede'), keepDim: u('uKeepDim'), near: u('uNear') };
    });
    const png = await page.screenshot({ path: `${out}/${id}-${name}-${suffix}.png` });
    return { state, png };
  };
  await boot(page, `&stop=${id}`);
  const E = await entry(page, id);
  const at = E.dwell + d;
  await glide(page, E.dwell - 20, at);
  await page.waitForTimeout(wait);
  const A = await snap('A-forward');
  const far = Math.min(E.total - 1, E.nextEnd + 120);
  await glide(page, at, far);
  await page.waitForTimeout(1500);
  await glide(page, far, Math.max(0, E.start - 160));
  await page.waitForTimeout(1500);
  await glide(page, Math.max(0, E.start - 160), at);
  await page.waitForTimeout(wait);
  const B = await snap('B-reentry');
  await boot(page, `&p=${(at / E.total).toFixed(5)}`);
  await page.waitForTimeout(wait);
  const C = await snap('C-jump');
  const hiddenOk = A.state.hiddenBytes === B.state.hiddenBytes && A.state.hiddenBytes === C.state.hiddenBytes;
  if (!hiddenOk) failed = true;
  console.log(
    'reentry',
    id,
    suffix,
    JSON.stringify({ hidden: [A.state.hiddenBytes, B.state.hiddenBytes, C.state.hiddenBytes], hiddenOk, AB: await compare(page, A.png, B.png), AC: await compare(page, A.png, C.png) }),
  );
  await page.close();
}

// ── Backward: through the stop into the next segment, then continuously back, twice. ──
async function backward(id) {
  const page = await open();
  await boot(page, `&stop=${id}`);
  const E = await entry(page, id);
  const from = E.dwell - 20;
  const to = Math.min(E.total - 2, E.end + Math.min(160, E.nextEnd - E.end));
  const pts = [];
  for (let u = Math.ceil(from / 10) * 10; u <= to; u += 10) pts.push(u);
  let cur = from - 30;
  await page.evaluate((u) => window.journey.scrollTo(u, true), cur);
  await page.waitForTimeout(2000);
  const pass = async (seq, tag) => {
    const res = {};
    for (const p of seq) {
      await glide(page, cur, p, 2);
      cur = p;
      // The camera follows scroll with easing (behind it going forward, ahead going back): sample once it has arrived.
      await page.waitForFunction((p) => Math.abs(window.journey.__u - p) < 0.25, p, { timeout: 10000, polling: 'raf' });
      await page.waitForTimeout(150);
      res[p] = { png: await page.screenshot({ path: `${out}/${id}-${tag}-${p}-${suffix}.png` }), bad: await sane(page) };
    }
    return res;
  };
  let worst = { dark: -Infinity, at: null };
  for (let cycle = 1; cycle <= 2; cycle++) {
    // (Cycle 2: from before the stop, forward through it and past again, then back: the reported sequence.)
    const fwd = await pass(pts, `c${cycle}-fwd`);
    await page.waitForTimeout(1500);
    const back = await pass([...pts].reverse(), `c${cycle}-back`);
    for (const p of pts) {
      const c = await compare(page, fwd[p].png, back[p].png);
      const bad = [...new Set([...fwd[p].bad, ...back[p].bad])];
      const darker = c.darkB - c.darkA;
      const ok = bad.length === 0 && darker <= 20;
      if (!ok) failed = true;
      if (darker > worst.dark) worst = { dark: darker, at: `c${cycle}@${p}` };
      if (!ok || process.env.VERBOSE) console.log('backward', id, suffix, `c${cycle}`, p, ok ? 'ok' : 'FAIL', JSON.stringify({ ...c, bad }));
    }
    // Back out above the stop before the next cycle.
    await glide(page, cur, from - 30, 2);
    cur = from - 30;
    await page.waitForTimeout(1000);
  }
  console.log('backward', id, suffix, 'samples', pts.length * 2, 'worst darker', worst.dark.toFixed(1), 'at', worst.at);
  await page.close();
}

// ── The night sky and END: down through the descent to the end, and back into the pass. ──
async function sky() {
  const page = await open();
  await boot(page, '&stop=night-sky');
  const N = await page.evaluate(() => {
    const t = window.journey.timeline;
    return { start: t.entries.find((x) => x.entry.id === 'night-sky').start, total: t.total };
  });
  const pass = N.start + 180;
  const descent = [];
  for (let v = 200; v <= 250; v += 10) descent.push(N.start + v);
  const state = () =>
    page.evaluate(() => {
      let shared = null;
      const layers = {};
      const mats = new Set();
      window.journey.__scene.traverse((o) => {
        const u = o.material?.uniforms;
        if (!shared && u?.uHaze && u?.uFog && u?.uLightDir)
          shared = [...u.uHaze.value.toArray(), ...u.uFog.value.toArray(), ...u.uLightDir.value.toArray()].map((x) => +x.toFixed(6)).join(',');
        if (u?.uKeepDim && u.uWindows) mats.add(o.material);
      });
      // (Per city layer, keyed by its window texture's size: its hidden buildings and its lights' warmth, which the dawn
      // dims. Not the window bytes: Memorial switches a few panes over time.)
      for (const m of mats) {
        const bytes = m.uniforms.uWindows.value.image.data;
        let hidden = 0;
        for (let i = 2; i < bytes.length; i += 4) if (bytes[i] === 255) hidden++;
        layers[bytes.length] = `${hidden}:${m.uniforms.uWarm.value.toArray().map((x) => x.toFixed(5)).join(',')}`;
      }
      const panel = document.querySelector('.sky-panel');
      const year = document.querySelector('.place .year');
      const shown = (el) => !!el && !el.hidden && getComputedStyle(el).opacity !== '0';
      return { shared, layers, panel: shown(panel), year: shown(year) };
    });
  const park = async (name) => {
    await page.waitForFunction((p) => Math.abs(window.journey.__u - p) < 0.25, pass, { timeout: 10000, polling: 'raf' });
    await page.waitForTimeout(2500);
    return { state: await state(), png: await page.screenshot({ path: `${out}/night-sky-${name}-${suffix}.png` }) };
  };
  /** Glides a → b at 2 vh a frame, stopping at each sample point on the way for the NaN checks. */
  let bad = [];
  const walk = async (a, b) => {
    const pts = descent.filter((p) => (p - a) * (p - b) < 0 || p === b).sort((x, y) => (b > a ? x - y : y - x));
    let cur = a;
    for (const p of [...pts, b]) {
      await glide(page, cur, p, 2);
      cur = p;
      await page.waitForFunction((p) => Math.abs(window.journey.__u - p) < 0.25, p, { timeout: 10000, polling: 'raf' });
      await page.waitForTimeout(150);
      const nan = await page.evaluate(() => window.journey.nanCheck().nan);
      const b2 = await sane(page);
      if (nan || b2.length) bad.push({ at: +(p - N.start).toFixed(1), nan, bad: b2 });
    }
  };
  await glide(page, N.start + 150, pass, 2);
  const A = await park('A-pass');
  await walk(pass, N.total - 1);
  await page.waitForTimeout(2500);
  await walk(N.total - 1, pass);
  const B = await park('B-back');
  await boot(page, `&p=${((N.total - 1) / N.total).toFixed(5)}`);
  await walk(N.total - 1, pass);
  const C = await park('C-jump-back');
  // (A layer that loaded since A, downtown for END, is new state, not stale state: only A's layers are compared.)
  const same = (X) =>
    X.state.shared === A.state.shared && Object.entries(A.state.layers).every(([k, v]) => X.state.layers[k] === v) && X.state.panel && X.state.year;
  const AB = await compare(page, A.png, B.png);
  const AC = await compare(page, A.png, C.png);
  const ok = bad.length === 0 && same(B) && same(C) && AB.mean <= 6 && AC.mean <= 6;
  if (!ok) failed = true;
  console.log('sky night-sky→end', suffix, ok ? 'ok' : 'FAIL', JSON.stringify({ A: A.state, B: B.state, C: C.state, AB, AC, bad }));
  await page.close();
}

for (const id of list) {
  if (id === 'night-sky') {
    if (phase === 'all' || phase === 'sky') await sky();
    continue;
  }
  if (phase === 'all' || phase === 'reentry') await reentry(id);
  if (phase === 'all' || phase === 'backward') await backward(id);
}
await browser.close();
console.log(failed ? 'FAIL' : 'PASS');
process.exit(failed ? 1 : 0);

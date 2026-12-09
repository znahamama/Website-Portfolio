// The journey's re-entry check: every stop must look the same however a reader reaches it.
//
//   node scripts/journey-reentry.mjs <outdir> [WxH@dpr] [stop[:vh[:ms]],...]     (WHEEL=1: scroll with the mouse wheel)
//
// Needs the dev server (npm run dev) and playwright-core with a local Chrome (not a project dependency:
// `npm i -D playwright-core` or run it with `npx -p playwright-core node scripts/journey-reentry.mjs …`).
// For each stop: (A) scroll forward into it, (B) scroll on past the next stop, back above this one and forward into it
// again, (C) a fresh ?p= jump to the same point. Same point, same settle time. Prints the city layer's state (hidden
// buildings, window bytes, recede, keep-dim, near) for each and the mean pixel difference between the frames, and
// writes the frames to <outdir>. State hashes can differ by the breathing bars' gain (George Street's beat): compare
// hiddenBytes and the frames.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [out, sz = '1288x719@2', only = ''] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const [wh, dpr = '1'] = sz.split('@');
const [W, H] = wh.split('x').map(Number);
// Point (vh into the dwell) and settle (ms): a state that holds (the finished state, or a held beat).
const STOPS = {
  harbour: { d: 60, wait: 9000 },
  port: { d: 330, wait: 16000 },
  'jellybean-row': { d: 300, wait: 16000 },
  'george-street': { d: 64, wait: 15000 },
};
const list = (only ? only.split(',') : Object.keys(STOPS)).map((x) => {
  const [id, d, w] = x.split(':');
  if (d !== undefined) STOPS[id] = { d: +d, wait: w ? +w : 5000 };
  return id;
});
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const results = {};
for (const id of list) {
  const { d, wait } = STOPS[id];
  const tag = `${id}${d}`;
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: +dpr });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  const boot = async (q) => {
    await page.goto('http://localhost:4321/Website-Portfolio/?debug&motion=on' + q);
    await page.waitForFunction(() => window.journey?.fitCheck && window.journey.stats.fps > 0, null, { timeout: 90000 });
    await page.addStyleTag({ content: '.debug{display:none!important}' });
    await page.waitForTimeout(2500);
  };
  const ent = () => page.evaluate((id) => {
    const t = window.journey.timeline;
    const i = t.entries.findIndex((x) => x.entry.id === id);
    const e = t.entries[i];
    const next = t.entries[i + 1];
    return { start: e.start, dwell: e.dwellStart, end: e.end, nextEnd: next ? next.end : e.end + 200, total: t.total };
  }, id);
  // Scroll in steps, as a reader's wheel would (every frame in between renders).
  const glide = async (a, b) => {
    if (!process.env.WHEEL) return glideTo(a, b);
    await page.mouse.move(W / 2, H / 2);
    // A reader's wheel: ~1.2 vh a notch, 60 notches a second at most, through the page's own smooth scroll.
    const cur = async () => page.evaluate(() => window.journey.u);
    let u = await cur();
    let guard = 0;
    while (Math.abs(b - u) > 3 && guard++ < 4000) {
      await page.mouse.wheel(0, Math.sign(b - u) * Math.min(Math.abs(b - u), 40) * H / 100);
      await page.waitForTimeout(16);
      u = await cur();
    }
    await page.waitForTimeout(800);
  };
  const glideTo = (a, b) => page.evaluate(async ([a, b]) => {
    const n = Math.max(1, Math.ceil(Math.abs(b - a) / 6));
    for (let k = 1; k <= n; k++) {
      window.journey.scrollTo(a + ((b - a) * k) / n, true);
      await new Promise((r) => setTimeout(r, 34));
    }
  }, [a, b]);
  const snap = async (name) => {
    const state = await page.evaluate(() => {
      window.journey.fitCheck();
      let m = null;
      window.journey.__scene.traverse((o) => { if (!m && o.material?.uniforms?.uKeepDim && o.material.uniforms.uWindows) m = o.material; });
      const u = m.uniforms;
      const bytes = u.uWindows.value.image.data;
      let h = 0;
      let hidden = 0;
      for (let i = 0; i < bytes.length; i++) h = (h * 31 + bytes[i]) >>> 0;
      for (let i = 2; i < bytes.length; i += 4) if (bytes[i] === 255) hidden++;
      window.journey.scene ??= null; const tiles = window.journey.stats.tiles; return { tiles, hash: h, hiddenBytes: hidden, recede: +u.uRecede.value.toFixed(3), keepDim: +u.uKeepDim.value.toFixed(3), near: +u.uNear.value.toFixed(2), fog: window.journey.__fog ?? null, u: +window.journey.u?.toFixed?.(1) };
    });
    const png = await page.screenshot({ path: `${out}/${id}@${d}-${name}-${wh}${dpr !== '1' ? '@' + dpr : ''}.png` });
    return { state, png };
  };
  // A: forward into it.
  await boot(`&stop=${id}`);
  let E = await ent();
  const at = E.dwell + d;
  await glide(E.dwell - 20, at);
  await page.waitForTimeout(wait);
  const A = await snap('A-forward');
  // B: past the next stop, back above this one, forward again.
  await glide(at, Math.min(E.total - 1, E.nextEnd + 120));
  await page.waitForTimeout(1500);
  await glide(Math.min(E.total - 1, E.nextEnd + 120), Math.max(0, E.start - 160));
  await page.waitForTimeout(1500);
  await glide(Math.max(0, E.start - 160), at);
  await page.waitForTimeout(wait);
  const B = await snap('B-reentry');
  // C: a ?p= jump straight there.
  await boot(`&p=${(at / E.total).toFixed(5)}`);
  await page.waitForTimeout(wait);
  const C = await snap('C-jump');
  // Pixel difference (mean absolute, 0..255) between frames, decoded in the page.
  const diff = (x, y) => page.evaluate(async ([x, y]) => {
    const img = async (b64) => createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const [a, b] = [await img(x), await img(y)];
    const c = new OffscreenCanvas(a.width, a.height).getContext('2d');
    c.drawImage(a, 0, 0);
    const da = c.getImageData(0, 0, a.width, a.height).data;
    c.drawImage(b, 0, 0);
    const db = c.getImageData(0, 0, a.width, a.height).data;
    let s = 0;
    let big = 0;
    for (let i = 0; i < da.length; i += 4) {
      const v = (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])) / 3;
      s += v;
      if (v > 48) big++;
    }
    return { mean: +(s / (da.length / 4)).toFixed(2), bigPct: +((100 * big) / (da.length / 4)).toFixed(2) };
  }, [x.png.toString('base64'), y.png.toString('base64')]);
  const same = (x, y) => JSON.stringify({ ...x.state, u: 0 }) === JSON.stringify({ ...y.state, u: 0 });
  results[id] = { A: A.state, B: B.state, C: C.state, stateAB: same(A, B), stateAC: same(A, C), AB: await diff(A, B), AC: await diff(A, C) };
  console.log(id, JSON.stringify(results[id]));
  await page.close();
}
await browser.close();

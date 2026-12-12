// The NaN pixel sweep: the whole journey, start to end, at a reader's pace, counting non-finite pixels in the frame's
// HDR buffer (journey.nanCheck(), late-pass.ts NanProbe: after the late layer, before the fog bank and bloom). One NaN
// pixel is enough for bloom's mip chain to spread it into a black box.
//
//   node scripts/journey-nan.mjs [WxH@dpr] [--step=vh] [--settle=ms]
//
// Needs the dev server (npm run dev), playwright-core and a local Chrome. Exits 1 if any sample has a NaN pixel.
import { chromium } from 'playwright-core';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const [sz = '1288x719@2'] = args;
const step = +(flags.step ?? 8);
const settle = +(flags.settle ?? 250);
const [wh, dpr = '1'] = sz.split('@');
const [W, H] = wh.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: +dpr });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://localhost:4321/Website-Portfolio/?debug&motion=on');
await page.waitForFunction(() => window.journey?.nanCheck && window.journey.stats.fps > 0, null, { timeout: 90000 });
await page.waitForTimeout(2500);
const total = await page.evaluate(() => window.journey.timeline.total);
let bad = 0;
let n = 0;
for (let u = 0; u <= total; u += step) {
  // Glide there (a frame per 1.5 vh: every frame between renders), let it settle, count.
  const r = await page.evaluate(
    async ([a, b, settle]) => {
      const k = Math.max(1, Math.ceil((b - a) / 1.5));
      for (let i = 1; i <= k; i++) {
        window.journey.scrollTo(a + ((b - a) * i) / k, true);
        await new Promise((r) => requestAnimationFrame(() => r()));
      }
      await new Promise((r) => setTimeout(r, settle));
      const e = window.journey.timeline.entries.find((x) => b >= x.start && b < x.end);
      return { id: e?.entry.id ?? 'end', ...(await window.journey.nanCheck()) };
    },
    [Math.max(0, u - step), u, settle],
  );
  n++;
  if (r.nan > 0) {
    bad++;
    console.log(`NaN  u=${u} ${r.id}: ${r.nan} px, first at ${r.first}`);
  }
}
console.log(`${sz}: ${n} samples every ${step} vh over ${Math.round(total)} vh, ${bad} with NaN pixels`);
await browser.close();
process.exit(bad ? 1 : 0);

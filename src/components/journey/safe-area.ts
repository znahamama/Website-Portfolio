/**
 * The safe area a stop frames its subject in (route.ts `Fit`, solved by the scene's frameSubject()), measured from
 * the page as laid out at this viewport, in CSS px:
 *  - 'right': right of the teaser's text (desktop), the full height between the top bar and the bottom HUD;
 *  - 'below': below the teaser's text (phones), the beat's side margins; also 'right' when the teaser leaves less
 *    than a quarter of the screen beside it (a desktop framing solved on a phone). At least a fifth of the height.
 *  - 'clear': the whole band, for a key after the teaser has scrolled away (route.ts places such keys);
 *  - 'panel': clear of the chapter panel (left of it; above the sheet on phones).
 * The teaser is measured at its resting place (its mark: the section's top at the viewport's top), whatever the
 * scroll is now. A small inset keeps the cursor parallax from carrying the subject out of it.
 */
export interface SafeRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Room between the teaser's text and the subject (px). */
const TEASER_GAP = { right: 56, below: 36 };
/** Room under the top bar and above the bottom HUD (px). */
const BAND_GAP = 16;
/** The cursor parallax's reach, as a fraction of the screen. */
const PARALLAX = 0.02;

const range = typeof document !== 'undefined' ? document.createRange() : null;

/** The teaser's text block (label, title, line, OPEN) at its resting place; null without one. */
export function teaserRest(entryId: string): SafeRect | null {
  const section = document.querySelector<HTMLElement>(`[data-teaser="${CSS.escape(entryId)}"]`);
  const inner = section?.querySelector<HTMLElement>('.beat-inner');
  if (!section || !inner || !range) return null;
  const top = section.getBoundingClientRect().top;
  const shift = Number(/translateY\((-?[\d.]+)px\)/.exec(inner.style.transform)?.[1] ?? 0);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of Array.from(inner.children)) {
    range.selectNodeContents(c);
    const r = range.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    x0 = Math.min(x0, r.left);
    x1 = Math.max(x1, r.right);
    y0 = Math.min(y0, r.top - top - shift);
    y1 = Math.max(y1, r.bottom - top - shift);
  }
  return x1 > x0 ? { x0, y0, x1, y1 } : null;
}

/** The band between the top bar and the bottom HUD, inside the beats' side margins. */
export function stageBand(): SafeRect {
  const W = innerWidth;
  const H = innerHeight;
  const top = (document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 56) + BAND_GAP;
  let bottom = H;
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('.hud'))) {
    const r = el.getBoundingClientRect();
    if (r.height && r.top > H / 2) bottom = Math.min(bottom, r.top);
  }
  const margin = Math.min(96, Math.max(20, 0.06 * W));
  return { x0: margin, y0: top, x1: W - margin, y1: bottom - BAND_GAP };
}

/** The chapter panel's room (journey.css .hud-dialog): side panel min(36rem, 40vw) at the right margin; on phones (≤ 640 px) a sheet from 28vh. */
const PANEL = { rem: 16, width: 36, vw: 0.4, sheet: 0.28, phone: 640, gap: 40 };

export function safeArea(entryId: string, region: 'right' | 'below' | 'clear' | 'panel'): SafeRect {
  const W = innerWidth;
  const H = innerHeight;
  const band = stageBand();
  if (region === 'panel') {
    const r = { ...band };
    if (W <= PANEL.phone) r.y1 = PANEL.sheet * H - BAND_GAP;
    else r.x1 = W - band.x0 - Math.min(PANEL.width * PANEL.rem, PANEL.vw * W) - PANEL.gap;
    return { x0: r.x0 + PARALLAX * W, y0: r.y0 + PARALLAX * H, x1: r.x1 - PARALLAX * W, y1: r.y1 - PARALLAX * H };
  }
  const t = region === 'clear' ? null : teaserRest(entryId);
  const r = { ...band };
  // Right of the teaser where there is room for it (a quarter of the screen); otherwise below it.
  if (t && region === 'right' && band.x1 - (t.x1 + TEASER_GAP.right) >= 0.25 * W) r.x0 = Math.max(r.x0, t.x1 + TEASER_GAP.right);
  else if (t) r.y0 = Math.max(r.y0, Math.min(t.y1 + TEASER_GAP.below, band.y1 - 0.2 * H));
  return { x0: r.x0 + PARALLAX * W, y0: r.y0 + PARALLAX * H, x1: r.x1 - PARALLAX * W, y1: r.y1 - PARALLAX * H };
}

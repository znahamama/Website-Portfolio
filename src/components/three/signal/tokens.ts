import { Color } from 'three';

/**
 * Reads the lab's colour tokens from CSS (src/styles/lab-signal.css). They are the
 * single source of truth: no colour is hard-coded in the scene. Returned colours
 * are linear (THREE.Color converts from sRGB).
 */
const NAMES = ['ink', 'fog', 'haze', 'land', 'stone', 'water', 'wire', 'accent'] as const;
export type TokenName = (typeof NAMES)[number];
export type Tokens = Record<TokenName, Color>;

export function readTokens(): Tokens {
  const style = getComputedStyle(document.documentElement);
  const out = {} as Tokens;
  for (const name of NAMES) {
    const value = style.getPropertyValue(`--signal-${name}`).trim();
    if (!value) throw new Error(`Missing CSS token --signal-${name}`);
    out[name] = new Color().setStyle(value);
  }
  return out;
}

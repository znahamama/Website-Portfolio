/**
 * The fixed palette, for code that can't read CSS (the three.js scenes).
 * The CSS tokens in src/styles/global.css are the same values; astro.config.ts
 * fails the build if the two ever drift apart.
 */
export const palette = {
  night: '#0E1A27',
  surface: '#152435',
  raised: '#1C2F44',
  line: '#2B4058',
  fog: '#ECE7DF',
  muted: '#A9B4C2',
  subtle: '#8693A4',
  red: '#EF6B5E',
  mustard: '#EDB73E',
  teal: '#4DB3D4',
  green: '#74C686',
  purple: '#B399EA',
} as const;

export type PaletteName = keyof typeof palette;

/** The jellybean house colours a featured project can take (its `scene.color`). */
export const HOUSE_COLORS = ['red', 'mustard', 'teal', 'green', 'purple'] as const;
export type HouseColor = (typeof HOUSE_COLORS)[number];

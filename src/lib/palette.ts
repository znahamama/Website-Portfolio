/**
 * The colours a featured project can take as its channel marker (its `scene.color`).
 * The values live in src/styles/tokens.css (`--signal-ch-*`, and the accent for
 * "mustard"); Tailwind exposes them as `--color-<name>`. Nothing here repeats a hex.
 */
export const HOUSE_COLORS = ['red', 'mustard', 'teal', 'green', 'purple'] as const;
export type HouseColor = (typeof HOUSE_COLORS)[number];

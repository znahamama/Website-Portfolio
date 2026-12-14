/** The jellybean house colours a featured project can take (its `scene.color`: content.config.ts). */
export const HOUSE_COLORS = ['red', 'mustard', 'teal', 'green', 'purple'] as const;
export type HouseColor = (typeof HOUSE_COLORS)[number];

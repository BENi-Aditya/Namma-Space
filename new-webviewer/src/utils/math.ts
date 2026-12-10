export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export const DEG = Math.PI / 180;

/** Shortest signed difference b - a, in degrees, within [-180, 180). */
export const angleDelta = (a: number, b: number) => ((((b - a + 180) % 360) + 360) % 360) - 180;

/** Percentile (0..1) of an ascending-sorted array. */
export const percentile = (sorted: ArrayLike<number>, p: number) =>
  sorted[clamp(Math.round(p * (sorted.length - 1)), 0, sorted.length - 1)];

export type Vec3Tuple = [number, number, number];

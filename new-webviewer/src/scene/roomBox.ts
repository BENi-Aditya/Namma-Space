/**
 * The room as an upright rectangle (any heading) between floor and ceiling, estimated from
 * splat positions. Used only to decide what to HIDE; it is not collision geometry.
 */
import { detectLevels } from '../spatial/floorDetect';
import { DEG, percentile } from '../utils/math';

export interface RoomBox {
  centerX: number;
  centerZ: number;
  /** Radians; the box's local x axis is (cos, sin) in world (x, z). */
  yaw: number;
  halfX: number;
  halfZ: number;
  floorY: number;
  ceilingY: number;
}

/** Heading at which walls line up with the axes: their histogram is then most peaked. */
function dominantHeading(xz: number[]): number {
  let best = 0;
  let bestScore = -1;
  const n = xz.length / 2;
  for (let degrees = 0; degrees < 90; degrees++) {
    const c = Math.cos(degrees * DEG);
    const s = Math.sin(degrees * DEG);
    let score = 0;
    for (let axis = 0; axis < 2; axis++) {
      const v = new Float32Array(n);
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < n; i++) {
        v[i] = axis === 0 ? xz[i * 2] * c + xz[i * 2 + 1] * s : -xz[i * 2] * s + xz[i * 2 + 1] * c;
        lo = Math.min(lo, v[i]);
        hi = Math.max(hi, v[i]);
      }
      // fixed bin width, so every heading is compared alike
      const width = (Math.hypot(...extentOf(xz)) || 1) / 300;
      const bins = new Uint32Array(Math.ceil((hi - lo) / width) + 1);
      for (let i = 0; i < n; i++) bins[Math.floor((v[i] - lo) / width)]++;
      for (const b of bins) score += b * b;
    }
    if (score > bestScore) {
      bestScore = score;
      best = degrees * DEG;
    }
  }
  return best;
}

function extentOf(xz: number[]): [number, number] {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < xz.length; i += 2) {
    x0 = Math.min(x0, xz[i]);
    x1 = Math.max(x1, xz[i]);
    z0 = Math.min(z0, xz[i + 1]);
    z1 = Math.max(z1, xz[i + 1]);
  }
  return [x1 - x0, z1 - z0];
}

/** Bounding rectangle of (x, z) pairs at a heading, ignoring `trim` outliers per side. */
export function rectangleAt(xz: ArrayLike<number>, yaw: number, trim: number) {
  const n = xz.length / 2;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const u = new Float32Array(n);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    u[i] = xz[i * 2] * c + xz[i * 2 + 1] * s;
    v[i] = -xz[i * 2] * s + xz[i * 2 + 1] * c;
  }
  u.sort();
  v.sort();
  const [u0, u1, v0, v1] = [percentile(u, trim), percentile(u, 1 - trim), percentile(v, trim), percentile(v, 1 - trim)];
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return {
    centerX: cu * c - cv * s,
    centerZ: cu * s + cv * c,
    yaw,
    halfX: (u1 - u0) / 2,
    halfZ: (v1 - v0) / 2,
  };
}

/** @param points world-space xyz sample (Y up). */
export function detectRoomBox(points: Float32Array): RoomBox | null {
  const levels = detectLevels(points);
  if (!levels) return null;
  const { floorY, ceilingY } = levels;
  const height = ceilingY - floorY;
  // walls live between floor and ceiling
  const xz: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    const y = points[i + 1];
    if (y > floorY + height * 0.2 && y < ceilingY - height * 0.15) xz.push(points[i], points[i + 2]);
  }
  if (xz.length < 600) return null;
  const stride = Math.max(1, Math.floor(xz.length / 2 / 12000)) * 2;
  const sample: number[] = [];
  for (let i = 0; i < xz.length; i += stride) sample.push(xz[i], xz[i + 1]);
  return { ...rectangleAt(xz, dominantHeading(sample), 0.025), floorY, ceilingY };
}

/** Rectangle around a hand-drawn footprint, keeping the scan's heading. */
export function roomBoxFromFootprint(
  polygons: [number, number][][],
  floorY: number,
  ceilingY: number,
  yaw: number,
): RoomBox {
  return { ...rectangleAt(polygons.flat(2), yaw, 0), floorY, ceilingY };
}

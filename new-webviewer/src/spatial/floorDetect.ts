/**
 * Estimate floor and ceiling heights, and the floor's tilt, from splat positions.
 * This finds dense horizontal layers only. It does not detect walls or rooms, and its
 * result is a suggestion for the user to confirm.
 */
import { DEG, percentile, type Vec3Tuple } from '../utils/math';

export interface LevelEstimate {
  floorY: number;
  ceilingY: number;
  /** Share of sampled splats within the floor layer: a rough confidence signal. */
  floorSupport: number;
  ceilingSupport: number;
  /** Degrees to ADD to Orientation tiltX / tiltZ to level the floor; null if unreliable. */
  tilt: { x: number; z: number; residual: number } | null;
}

const BINS = 200;

export function detectLevels(points: Float32Array): LevelEstimate | null {
  const total = points.length / 3;
  if (total < 500) return null;

  // only the central footprint: floaters and neighbouring spaces would stretch the range
  const axis = (a: number) => {
    const v = new Float32Array(total);
    for (let i = 0; i < total; i++) v[i] = points[i * 3 + a];
    return v.sort();
  };
  const xs = axis(0), zs = axis(2);
  const [x0, x1, z0, z1] = [percentile(xs, 0.1), percentile(xs, 0.9), percentile(zs, 0.1), percentile(zs, 0.9)];
  const core: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    if (points[i] >= x0 && points[i] <= x1 && points[i + 2] >= z0 && points[i + 2] <= z1) core.push(points[i + 1]);
  }
  const ys = Float32Array.from(core).sort();
  const n = ys.length;
  if (n < 300) return null;

  // pad the range: the floor and ceiling layers are often its extreme values
  const pad = (percentile(ys, 0.99) - percentile(ys, 0.01)) * 0.05;
  const lo = percentile(ys, 0.01) - pad;
  const size = (percentile(ys, 0.99) + pad - lo) / BINS;
  if (!(size > 0)) return null;
  const histogram = new Float64Array(BINS);
  for (const y of ys) {
    const b = Math.floor((y - lo) / size);
    if (b >= 0 && b < BINS) histogram[b]++;
  }
  const smooth = Array.from(histogram, (_, i) => ((histogram[i - 1] ?? 0) + 2 * histogram[i] + (histogram[i + 1] ?? 0)) / 4);

  // the room is the span between the first and last bin that holds a real share of splats
  const first = Math.floor((percentile(ys, 0.1) - lo) / size);
  const last = Math.floor((percentile(ys, 0.9) - lo) / size);
  const typical = smooth.slice(first, last + 1).reduce((a, b) => a + b, 0) / Math.max(1, last - first + 1);
  const dense = smooth.map((v) => v >= typical * 0.5);
  let floorBin = dense.indexOf(true);
  let ceilingBin = dense.lastIndexOf(true);
  if (floorBin < 0 || ceilingBin <= floorBin) return null;
  // move from the edge of each layer to its densest bin
  const settle = (from: number, step: number) => {
    let best = from;
    for (let k = 1; k <= BINS * 0.05; k++) if ((smooth[from + step * k] ?? 0) > smooth[best]) best = from + step * k;
    return best;
  };
  floorBin = settle(floorBin, 1);
  ceilingBin = settle(ceilingBin, -1);
  const floorY = lo + (floorBin + 0.5) * size;
  const ceilingY = lo + (ceilingBin + 0.5) * size;
  const support = (bin: number) => ((smooth[bin - 1] ?? 0) + smooth[bin] + (smooth[bin + 1] ?? 0)) / n;

  return { floorY, ceilingY, floorSupport: support(floorBin), ceilingSupport: support(ceilingBin), tilt: fitFloor(points, floorY, (ceilingY - floorY) * 0.08) };
}

/** RANSAC then least squares for y = a x + b z + c over the points near the floor layer. */
function fitFloor(points: Float32Array, floorY: number, band: number) {
  const near: number[] = [];
  for (let i = 0; i < points.length; i += 3) if (Math.abs(points[i + 1] - floorY) < band * 2) near.push(i);
  if (near.length < 200) return null;
  let seed = 1;
  const pick = () => near[(seed = (seed * 48271) % 2147483647) % near.length];
  const tolerance = band * 0.35;
  let best: { a: number; b: number; c: number; count: number } | null = null;
  const stride = Math.max(1, Math.floor(near.length / 4000));
  for (let iteration = 0; iteration < 150; iteration++) {
    const [p, q, r] = [pick(), pick(), pick()];
    const ux = points[q] - points[p], uy = points[q + 1] - points[p + 1], uz = points[q + 2] - points[p + 2];
    const vx = points[r] - points[p], vy = points[r + 1] - points[p + 1], vz = points[r + 2] - points[p + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (Math.abs(ny) < 1e-9 || Math.abs(ny) / Math.hypot(nx, ny, nz) < Math.cos(20 * DEG)) continue;
    const a = -nx / ny, b = -nz / ny, c = points[p + 1] - a * points[p] - b * points[p + 2];
    let count = 0;
    for (let k = 0; k < near.length; k += stride) {
      const i = near[k];
      if (Math.abs(points[i + 1] - (a * points[i] + b * points[i + 2] + c)) < tolerance) count++;
    }
    if (!best || count > best.count) best = { a, b, c, count };
  }
  if (!best) return null;
  // refine on inliers
  let sxx = 0, sxz = 0, szz = 0, sx = 0, sz = 0, sy = 0, sxy = 0, szy = 0, m = 0, err = 0;
  for (const i of near) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    const d = y - (best.a * x + best.b * z + best.c);
    if (Math.abs(d) >= tolerance) continue;
    sxx += x * x; sxz += x * z; szz += z * z; sx += x; sz += z; sy += y; sxy += x * y; szy += z * y; m++;
    err += d * d;
  }
  if (m < near.length * 0.3) return null; // not a convincing plane
  const cxx = sxx - (sx * sx) / m, cxz = sxz - (sx * sz) / m, czz = szz - (sz * sz) / m;
  const cxy = sxy - (sx * sy) / m, czy = szy - (sz * sy) / m;
  const det = cxx * czz - cxz * cxz;
  if (Math.abs(det) < 1e-12) return null;
  const a = (cxy * czz - czy * cxz) / det;
  const b = (czy * cxx - cxy * cxz) / det;
  // rising toward +x needs a negative rotation about Z; rising toward +z a positive one about X
  return { x: Math.atan(b) / DEG, z: -Math.atan(a) / DEG, residual: Math.sqrt(err / m) };
}

/**
 * Starting heights and scale for a new floor plan. The visitor's eye is the reference: a
 * plan made with these values keeps the camera exactly where it is. The detected ceiling is
 * only a suggestion (a table top or a beam can be taken for it), so it is used only when it
 * gives a believable room height.
 *
 * @param known floor and scale of the collision geometry under the camera, if any
 */
export function planLevels(
  estimate: LevelEstimate | null,
  eye: Vec3Tuple,
  eyeHeight: number,
  known: { floorY: number; unitsPerMeter: number } | null,
): { floorY: number; ceilingY: number; unitsPerMeter: number; ceilingFromScan: boolean } {
  let floorY: number;
  let unitsPerMeter: number;
  if (known) ({ floorY, unitsPerMeter } = known);
  else if (estimate && eye[1] > estimate.floorY) {
    floorY = estimate.floorY;
    unitsPerMeter = (eye[1] - floorY) / eyeHeight;
  } else {
    unitsPerMeter = estimate ? (estimate.ceilingY - estimate.floorY) / 3 : 1;
    floorY = estimate?.floorY ?? eye[1] - eyeHeight;
  }
  const metres = estimate ? (estimate.ceilingY - floorY) / unitsPerMeter : 0;
  const ceilingFromScan = metres >= 2.2 && metres <= 8;
  return { floorY, unitsPerMeter, ceilingFromScan, ceilingY: ceilingFromScan ? estimate!.ceilingY : floorY + 3 * unitsPerMeter };
}

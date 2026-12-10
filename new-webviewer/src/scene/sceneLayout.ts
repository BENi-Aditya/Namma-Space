/**
 * Derive where to put the camera from a sample of splat positions (world space, Y up).
 * This is a heuristic for a good first view. It is NOT collision geometry.
 */
import type { CameraPose, OrbitView } from '../camera/CameraController';
import { detectLevels } from '../spatial/floorDetect';
import { clamp, DEG, percentile, type Vec3Tuple } from '../utils/math';

export interface SceneLayout {
  /** Outlier-resistant bounds (floaters excluded). */
  min: Vec3Tuple;
  max: Vec3Tuple;
  /** Characteristic size used to scale movement speed. */
  scale: number;
  start: CameraPose;
  overview: OrbitView;
}

const FOV = 80;
const GRID = 96;
const RAYS = 48;

export function layoutFromBounds(min: Vec3Tuple, max: Vec3Tuple): SceneLayout {
  const center = min.map((v, i) => (v + max[i]) / 2) as Vec3Tuple;
  const radius = Math.max(Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2, 1e-3);
  return {
    min,
    max,
    scale: radius,
    start: { position: [center[0], min[1] + (max[1] - min[1]) * 0.55, center[2]], yaw: 0, pitch: -4, fov: FOV },
    overview: { pivot: center, distance: radius * 1.9, yaw: 35, pitch: -38, fov: 65 },
  };
}

export function computeSceneLayout(points: Float32Array): SceneLayout {
  const n = points.length / 3;
  if (n < 16) return layoutFromBounds([-1, -1, -1], [1, 1, 1]);

  const axes = [0, 1, 2].map((a) => {
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = points[i * 3 + a];
    return v.sort();
  });
  const min = axes.map((v) => percentile(v, 0.02)) as Vec3Tuple;
  const max = axes.map((v) => percentile(v, 0.98)) as Vec3Tuple;
  const median = axes.map((v) => percentile(v, 0.5)) as Vec3Tuple;
  const layout = layoutFromBounds(min, max);

  const spanX = Math.max(max[0] - min[0], 1e-3);
  const spanZ = Math.max(max[2] - min[2], 1e-3);
  // prefer the detected floor and ceiling: percentile bounds are skewed by floaters
  const levels = detectLevels(points);
  const floor = levels ? levels.floorY : min[1];
  const height = Math.max(levels ? levels.ceilingY - levels.floorY : max[1] - min[1], 1e-3);
  const cell = Math.max(spanX, spanZ) / GRID;
  const nx = Math.max(3, Math.ceil(spanX / cell));
  const nz = Math.max(3, Math.ceil(spanZ / cell));
  const eye = floor + height * 0.53;

  // occupancy of the horizontal slab around eye height
  const counts = new Uint32Array(nx * nz);
  const halfSlab = height * 0.12;
  let inSlab = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(points[i * 3 + 1] - eye) > halfSlab) continue;
    const x = Math.floor((points[i * 3] - min[0]) / cell);
    const z = Math.floor((points[i * 3 + 2] - min[2]) / cell);
    if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
    counts[z * nx + x]++;
    inSlab++;
  }
  let filled = 0;
  for (const c of counts) if (c) filled++;
  const threshold = Math.max(2, (inSlab / Math.max(filled, 1)) * 0.25);
  const solid = (x: number, z: number) => counts[z * nx + x] >= threshold;

  // clearance: breadth-first distance (in cells) to the nearest solid cell
  const clear = new Int32Array(nx * nz).fill(-1);
  const queue: number[] = [];
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      if (solid(x, z)) {
        clear[z * nx + x] = 0;
        queue.push(z * nx + x);
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const x = i % nx;
    const z = (i - x) / nx;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = x + dx;
      const b = z + dz;
      if (a < 0 || b < 0 || a >= nx || b >= nz || clear[b * nx + a] >= 0) continue;
      clear[b * nx + a] = clear[i] + 1;
      queue.push(b * nx + a);
    }
  }

  // distance to the first solid cell along a heading; -1 if the ray leaves the grid
  const cast = (x: number, z: number, yaw: number) => {
    const dx = -Math.sin(yaw * DEG);
    const dz = -Math.cos(yaw * DEG);
    for (let t = 1; t < nx + nz; t += 0.5) {
      const a = Math.floor(x + 0.5 + dx * t);
      const b = Math.floor(z + 0.5 + dz * t);
      if (a < 0 || b < 0 || a >= nx || b >= nz) return -1;
      if (solid(a, b)) return t;
    }
    return -1;
  };

  const medianX = (median[0] - min[0]) / cell;
  const medianZ = (median[2] - min[2]) / cell;
  const comfortable = Math.max(2, GRID * 0.08);
  let best: { x: number; z: number; score: number } | null = null;
  for (let z = Math.floor(nz * 0.08); z < Math.ceil(nz * 0.92); z += 2) {
    for (let x = Math.floor(nx * 0.08); x < Math.ceil(nx * 0.92); x += 2) {
      const c = clear[z * nx + x];
      if (c < 2) continue;
      // inside a room, most headings end on a surface
      let hits = 0;
      for (let r = 0; r < 16; r++) if (cast(x, z, r * 22.5) >= 0) hits++;
      const enclosure = hits / 16;
      const away = Math.hypot(x - medianX, z - medianZ) / GRID;
      const score = enclosure * 3 + Math.min(c, comfortable) / comfortable - away * 1.5;
      if (!best || score > best.score) best = { x, z, score };
    }
  }

  const cx = best ? best.x : clamp(Math.floor(medianX), 0, nx - 1);
  const cz = best ? best.z : clamp(Math.floor(medianZ), 0, nz - 1);

  // face the longest open view that still ends on something
  const reach = Array.from({ length: RAYS }, (_, r) => Math.max(0, cast(cx, cz, (r * 360) / RAYS)));
  let yaw = 0;
  let longest = -1;
  for (let r = 0; r < RAYS; r++) {
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += reach[(r + k + RAYS) % RAYS];
    if (sum > longest) {
      longest = sum;
      yaw = (r * 360) / RAYS;
    }
  }

  layout.start = {
    position: [min[0] + (cx + 0.5) * cell, eye, min[2] + (cz + 0.5) * cell],
    yaw,
    pitch: -4,
    fov: FOV,
  };
  return layout;
}

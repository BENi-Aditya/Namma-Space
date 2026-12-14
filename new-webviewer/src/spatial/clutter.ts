/**
 * Coarse occupancy of what stands on the floor (tables, chairs, sofas), taken from the splats.
 * The walkable data does not know about most furniture, so without this a floor circle behind
 * or under a table is drawn on top of it and looks like it is floating.
 */
import { cellAt, type NavGrid } from '../navigation/navgrid';
import type { Vec3Tuple } from '../utils/math';

/** Metres. */
const VOXEL = 0.15;
const LOW = 0.25;
const HIGH = 1.35;
/** Fewer samples than this in a voxel is a floater, not an object. */
const DENSE = 4;
/** Floor samples within about half a metre that count as scanned floor. */
const FLOOR_SEEN = 3;

export interface Clutter {
  /** Is something solid between these two points? */
  blocks(from: Vec3Tuple, to: Vec3Tuple): boolean;
  /** Does something stand over this floor point? */
  covers(point: Vec3Tuple): boolean;
  /** Did the scan actually see floor here? The walkable map can run past the real room. */
  supports(point: Vec3Tuple): boolean;
}

/** Least-squares plane through the walkable floor, for heights where nobody can stand. */
function floorOf(grid: NavGrid): ((x: number, z: number) => number) | null {
  let n = 0, mx = 0, mz = 0, my = 0;
  const points: number[] = [];
  grid.floor.forEach((y, k) => {
    if (Number.isNaN(y)) return;
    const x = grid.originX + ((k % grid.width) + 0.5) * grid.cell;
    const z = grid.originZ + (Math.floor(k / grid.width) + 0.5) * grid.cell;
    points.push(x, y, z);
    mx += x; my += y; mz += z; n++;
  });
  if (!n) return null;
  mx /= n; my /= n; mz /= n;
  let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] - mx, y = points[i + 1] - my, z = points[i + 2] - mz;
    xx += x * x; xz += x * z; zz += z * z; xy += x * y; zy += z * y;
  }
  const det = xx * zz - xz * xz;
  const ax = det > 1e-12 ? (xy * zz - zy * xz) / det : 0;
  const az = det > 1e-12 ? (zy * xx - xy * xz) / det : 0;
  return (x, z) => my + ax * (x - mx) + az * (z - mz);
}

/** @param points splat centres, viewer space */
export function buildClutter(points: Float32Array, grid: NavGrid, unitsPerMeter: number): Clutter | null {
  const plane = floorOf(grid);
  if (!plane) return null;
  // the floor at that very spot where one can stand (it may step up), else the overall plane
  const floor = (x: number, z: number) => {
    const y = grid.floor[cellAt(grid, x, z)];
    return y === undefined || Number.isNaN(y) ? plane(x, z) : y;
  };
  const size = VOXEL * unitsPerMeter;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / size)},${Math.floor(y / size)},${Math.floor(z / size)}`;
  const counts = new Map<string, number>();
  const solid = new Set<string>();
  const tile = 0.35 * unitsPerMeter;
  const ground = new Map<string, number>();
  const tileKey = (x: number, z: number, dx = 0, dz = 0) => `${Math.floor(x / tile) + dx},${Math.floor(z / tile) + dz}`;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    const height = (y - floor(x, z)) / unitsPerMeter;
    if (Math.abs(height) < 0.15) ground.set(tileKey(x, z), (ground.get(tileKey(x, z)) ?? 0) + 1);
    if (height < LOW || height > HIGH) continue;
    const k = key(x, y, z);
    const n = (counts.get(k) ?? 0) + 1;
    counts.set(k, n);
    if (n >= DENSE) solid.add(k);
  }

  return {
    blocks(from, to) {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
      const steps = Math.min(400, Math.ceil(length / (size * 0.7)));
      let last = '';
      let hits = 0;
      // the voxels right at the eye are floaters the camera is standing in
      for (let s = Math.ceil((0.4 * unitsPerMeter * steps) / length); s < steps; s++) {
        const t = s / steps;
        const k = key(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t);
        if (k !== last && solid.has(k) && ++hits >= 2) return true;
        last = k;
      }
      return false;
    },
    supports([x, , z]) {
      let seen = 0;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) seen += ground.get(tileKey(x, z, dx, dz)) ?? 0;
      return seen >= FLOOR_SEEN;
    },
    covers([x, , z]) {
      const base = floor(x, z);
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (let h = LOW; h <= HIGH; h += VOXEL) {
          if (solid.has(key(x + dx * size, base + h * unitsPerMeter, z + dz * size))) return true;
        }
      }
      return false;
    },
  };
}

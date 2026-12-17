/**
 * Eraser brush. A stroke is stored as a shape in space (the view it was painted from and the
 * painted area), not as a list of splats: the engine reorders splats, so replaying strokes is
 * what lets the same edit be shown on screen, undone, and written to a copy of the file.
 * Pure functions: no renderer, file or DOM.
 */
import type { CameraPose } from '../camera/CameraController';
import type { RoomCrop } from '../engine/roomCrop';
import { viewOf } from '../overlay/projection';
import type { Vec3Tuple } from '../utils/math';

export type Quaternion = [number, number, number, number];

export interface EraseStroke {
  pose: CameraPose;
  /** Screen size the stroke was painted at, in pixels. */
  width: number;
  height: number;
  /** Brush radius in pixels, and its path as x, y pairs. */
  radius: number;
  path: number[];
  /** Only splats whose largest axis is at least this long (world units); 0 erases all sizes. */
  minSize: number;
  /** Overview crop in force while painting: splats it hid are left alone. */
  crop: RoomCrop | null;
}

export interface SplatColumns {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  z: ArrayLike<number>;
  /** Natural logarithm of each axis length, as stored in splat files. */
  s0: ArrayLike<number>;
  s1: ArrayLike<number>;
  s2: ArrayLike<number>;
}

/** Screen pixels per cell of the distance map. */
const CELL = 4;
/** A large blob is hit when the brush comes within this many sigma of its centre (it fades out near 2). */
const REACH = 1.3;

/** Distance in pixels from each cell of the screen to the painted path. */
function distanceMap(stroke: EraseStroke) {
  const cols = Math.ceil(stroke.width / CELL) + 1;
  const rows = Math.ceil(stroke.height / CELL) + 1;
  const d = new Float32Array(cols * rows).fill(1e9);
  const { path, radius } = stroke;
  for (let i = 0; i < path.length; i += 2) {
    const [ax, ay] = i ? [path[i - 2], path[i - 1]] : [path[0], path[1]];
    const [bx, by] = [path[i], path[i + 1]];
    const reach = radius + 2 * CELL;
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / CELL));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + reach) / CELL));
    const r0 = Math.max(0, Math.floor((Math.min(ay, by) - reach) / CELL));
    const r1 = Math.min(rows - 1, Math.ceil((Math.max(ay, by) + reach) / CELL));
    const vx = bx - ax, vy = by - ay, length = vx * vx + vy * vy || 1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const px = c * CELL - ax, py = r * CELL - ay;
      const t = Math.max(0, Math.min(1, (px * vx + py * vy) / length));
      const away = Math.hypot(px - vx * t, py - vy * t);
      if (away < d[r * cols + c]) d[r * cols + c] = away;
    }
  }
  // outward from the painted band, for blobs whose centre is further away
  const step = CELL, diagonal = CELL * Math.SQRT2;
  const relax = (i: number, from: number, cost: number) => { if (d[from] + cost < d[i]) d[i] = d[from] + cost; };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    if (c) relax(i, i - 1, step);
    if (r) {
      relax(i, i - cols, step);
      if (c) relax(i, i - cols - 1, diagonal);
      if (c < cols - 1) relax(i, i - cols + 1, diagonal);
    }
  }
  for (let r = rows - 1; r >= 0; r--) for (let c = cols - 1; c >= 0; c--) {
    const i = r * cols + c;
    if (c < cols - 1) relax(i, i + 1, step);
    if (r < rows - 1) {
      relax(i, i + cols, step);
      if (c) relax(i, i + cols - 1, diagonal);
      if (c < cols - 1) relax(i, i + cols + 1, diagonal);
    }
  }
  return { d, cols, rows };
}

/**
 * Mark (1) every splat the stroke erases. Already marked splats stay marked.
 * @param rotation takes the columns' coordinates to world space
 * @returns how many were newly marked
 */
export function eraseStroke(splats: SplatColumns, rotation: Quaternion, stroke: EraseStroke, erased: Uint8Array, visit?: (i: number, cell: number, depth: number, pixels: number, distance: number, cols: number) => void): number {
  if (!stroke.path.length) return 0;
  const { d, cols, rows } = distanceMap(stroke);
  const view = viewOf(stroke.pose, stroke.width, stroke.height);
  const origin = stroke.pose.position;
  // rows of the world -> camera rotation, taken from the shared projection
  const axis = (k: number) => [0, 1, 2].map((i) => view.toCamera(origin.map((v, j) => v + (i === j ? 1 : 0)) as Vec3Tuple)[k]);
  const [r, u, f] = [axis(0), axis(1), axis(2)];
  const focal = view.toScreen([1, 0, 1])[0] - stroke.width / 2;
  const [qx, qy, qz, qw] = rotation;
  const { radius, minSize, crop } = stroke;
  const box = crop?.box;
  const cos = box ? Math.cos(box.yaw) : 1, sin = box ? Math.sin(box.yaw) : 0;
  const { x, y, z, s0, s1, s2 } = splats;
  let count = 0;
  for (let i = 0; i < erased.length; i++) {
    if (erased[i]) continue;
    const px = x[i], py = y[i], pz = z[i];
    const tx = 2 * (qy * pz - qz * py), ty = 2 * (qz * px - qx * pz), tz = 2 * (qx * py - qy * px);
    const wx = px + qw * tx + qy * tz - qz * ty;
    const wy = py + qw * ty + qz * tx - qx * tz;
    const wz = pz + qw * tz + qx * ty - qy * tx;
    const dx = wx - origin[0], dy = wy - origin[1], dz = wz - origin[2];
    const depth = dx * f[0] + dy * f[1] + dz * f[2];
    if (!(depth > 1e-6)) continue;
    const sx = stroke.width / 2 + ((dx * r[0] + dy * r[1] + dz * r[2]) / depth) * focal;
    const sy = stroke.height / 2 - ((dx * u[0] + dy * u[1] + dz * u[2]) / depth) * focal;
    const col = Math.round(sx / CELL), row = Math.round(sy / CELL);
    if (!(col >= 0 && row >= 0 && col < cols && row < rows)) continue;
    const away = d[row * cols + col];
    const size = Math.exp(Math.max(s0[i], s1[i], s2[i]));
    if (away > radius + (REACH * size * focal) / depth || size < minSize) continue;
    if (crop && box) {
      const bx = wx - box.centerX, bz = wz - box.centerZ;
      if (
        Math.abs(bx * cos + bz * sin) > box.halfX + crop.margin ||
        Math.abs(-bx * sin + bz * cos) > box.halfZ + crop.margin ||
        wy < box.floorY - crop.below ||
        wy > box.ceilingY + crop.above
      ) continue;
    }
    if (visit) {
      if (away < radius) visit(i, row * cols + col, depth, size * focal / depth, away, cols);
    } else erased[i] = 1;
    count++;
  }
  return count;
}

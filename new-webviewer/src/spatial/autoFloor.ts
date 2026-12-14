/**
 * Floor proxy for a room that has no authored walkable data: a cell is walkable when splats
 * show a floor there and nothing stands between knee and head height. A conservative guess,
 * not a survey; it returns null when the scene does not look like a room around the camera.
 */
import type { Vec3Tuple } from '../utils/math';
import { detectLevels } from './floorDetect';
import { fitFloorPlane, heightOn } from './floorFit';
import { categoryIndex, type Category, type SpatialMesh } from './types';

const CELLS = 90;

export function autoFloor(points: Float32Array, eyePoint: Vec3Tuple): { mesh: SpatialMesh; unitsPerMeter: number } | null {
  const levels = detectLevels(points);
  if (!levels) return null;
  const room = levels.ceilingY - levels.floorY;
  let eye = eyePoint[1] - levels.floorY;
  // the camera is not standing in the room: an object shot from outside, or no real floor
  if (!(room > 0) || eye < room * 0.15 || eye > room * 1.1) return null;
  eye = Math.min(eye, room * 0.75);
  const unitsPerMeter = eye / 1.6;

  // only the neighbourhood of the camera: floaters stretch the scene far beyond the room
  const reach = 14 * unitsPerMeter;
  const near = (x: number, z: number) => Math.abs(x - eyePoint[0]) < reach && Math.abs(z - eyePoint[2]) < reach;
  // accept a slope only when it is slight; a steep fit has latched onto ground outside
  const fitted = fitFloorPlane(points, levels.floorY, eye, near);
  const plane = fitted && Math.hypot(fitted.ax, fitted.az) < 0.05 ? fitted : { ax: 0, az: 0, c: levels.floorY };

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], z = points[i + 2];
    if (!near(x, z) || Math.abs(points[i + 1] - heightOn(plane, x, z)) > eye * 0.12) continue;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const cell = Math.max(Math.max(maxX - minX, maxZ - minZ) / CELLS, unitsPerMeter * 0.2);
  if (!(cell > 0) || !Number.isFinite(cell)) return null;
  const cols = Math.ceil((maxX - minX) / cell);
  const rows = Math.ceil((maxZ - minZ) / cell);

  const floor = new Uint32Array(cols * rows);
  const body = new Uint32Array(cols * rows);
  for (let i = 0; i < points.length; i += 3) {
    const c = Math.floor((points[i] - minX) / cell);
    const r = Math.floor((points[i + 2] - minZ) / cell);
    if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
    const above = points[i + 1] - heightOn(plane, points[i], points[i + 2]);
    if (Math.abs(above) < eye * 0.12) floor[r * cols + c]++;
    else if (above > eye * 0.3 && above < eye * 1.05) body[r * cols + c]++;
  }
  const filled = Array.from(floor).filter((n) => n > 0).sort((a, b) => a - b);
  if (filled.length < 40) return null;
  const typical = filled[Math.floor(filled.length / 2)];
  const open = new Uint8Array(cols * rows);
  for (let k = 0; k < open.length; k++) {
    open[k] = floor[k] >= Math.max(2, typical * 0.15) && body[k] <= Math.max(3, floor[k] * 0.5) ? 1 : 0;
  }

  // keep the connected region nearest the camera
  const seen = new Uint8Array(cols * rows);
  let best: number[] = [];
  let bestScore = -Infinity;
  for (let start = 0; start < open.length; start++) {
    if (!open[start] || seen[start]) continue;
    const region = [start];
    seen[start] = 1;
    let distance = Infinity;
    for (let head = 0; head < region.length; head++) {
      const k = region[head];
      const c = k % cols, r = (k - c) / cols;
      distance = Math.min(distance, Math.hypot(minX + (c + 0.5) * cell - eyePoint[0], minZ + (r + 0.5) * cell - eyePoint[2]));
      for (const [a, b] of [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]]) {
        if (a < 0 || b < 0 || a >= cols || b >= rows || !open[b * cols + a] || seen[b * cols + a]) continue;
        seen[b * cols + a] = 1;
        region.push(b * cols + a);
      }
    }
    const score = Math.sqrt(region.length) * cell - distance * 2;
    if (score > bestScore) {
      bestScore = score;
      best = region;
    }
  }
  // less than about four square metres is noise, not a room
  if (best.length * cell * cell < 4 * unitsPerMeter * unitsPerMeter) return null;
  const inRegion = new Set(best);
  const height = Math.max(room, eye * 1.4);
  const mesh = meshFromCells(
    cols,
    rows,
    (r, c) => inRegion.has(r * cols + c),
    (c, r) => {
      const x = minX + c * cell, z = minZ + r * cell;
      return [x, heightOn(plane, x, z), z];
    },
    height,
  );
  return { mesh, unitsPerMeter };
}

/** Floor over the walkable cells, with a wall along every edge of the area. */
function meshFromCells(
  cols: number,
  rows: number,
  inside: (r: number, c: number) => boolean,
  corner: (c: number, r: number) => Vec3Tuple,
  wallHeight: number,
): SpatialMesh {
  const walkable = (r: number, c: number) => c >= 0 && r >= 0 && c < cols && r < rows && inside(r, c);
  const positions: number[] = [];
  const categories: number[] = [];
  const quad = (category: Category, corners: Vec3Tuple[]) => {
    const [a, b, c, d] = corners;
    for (const tri of [[a, b, c], [a, c, d]]) {
      for (const p of tri) positions.push(...p);
      categories.push(categoryIndex(category));
    }
  };
  const up = (p: Vec3Tuple): Vec3Tuple => [p[0], p[1] + wallHeight, p[2]];
  const wall = (a: Vec3Tuple, b: Vec3Tuple) => quad('wall', [a, b, up(b), up(a)]);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // one quad per cell, so the floor can follow steps and slopes
      if (walkable(r, c)) quad('floor', [corner(c, r), corner(c + 1, r), corner(c + 1, r + 1), corner(c, r + 1)]);
    }
    for (let c = 0; c <= cols; c++) if (walkable(r, c) !== walkable(r, c - 1)) wall(corner(c, r), corner(c, r + 1));
  }
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c < cols; c++) if (walkable(r, c) !== walkable(r - 1, c)) wall(corner(c, r), corner(c + 1, r));
  }
  return { positions: new Float32Array(positions), categories: new Uint8Array(categories) };
}

/**
 * Floor built along an authored walkway network (tiered rooms, where a flat grid cannot
 * work). Heights follow the network; low edges stop the walker without hiding the view.
 * The starting viewpoint is joined to the nearest node so the opening view is unchanged.
 *
 * @param nodes floor points, viewer space
 */
export function graphFloor(
  nodes: Record<string, Vec3Tuple>,
  edges: [string, string][],
  start: Vec3Tuple,
): { mesh: SpatialMesh; unitsPerMeter: number } | null {
  const all = Object.values(nodes);
  if (all.length < 2) return null;
  const nearest = all.reduce((a, b) => (Math.hypot(b[0] - start[0], b[2] - start[2]) < Math.hypot(a[0] - start[0], a[2] - start[2]) ? b : a));
  const eye = start[1] - nearest[1];
  if (!(eye > 0)) return null;
  const unitsPerMeter = eye / 1.6;
  const lines: [Vec3Tuple, Vec3Tuple][] = edges.filter(([a, b]) => nodes[a] && nodes[b]).map(([a, b]) => [nodes[a], nodes[b]]);
  lines.push([[start[0], nearest[1], start[2]], nearest]);

  const half = unitsPerMeter * 0.55;
  const cell = unitsPerMeter * 0.22;
  const points = lines.flat();
  const minX = Math.min(...points.map((p) => p[0])) - half;
  const minZ = Math.min(...points.map((p) => p[2])) - half;
  const cols = Math.ceil((Math.max(...points.map((p) => p[0])) + half - minX) / cell);
  const rows = Math.ceil((Math.max(...points.map((p) => p[2])) + half - minZ) / cell);
  if (cols * rows > 250_000) return null;

  /** Distance to the closest walkway, and the walkway's height there. */
  const closest = (x: number, z: number) => {
    let distance = Infinity;
    let y = 0;
    for (const [a, b] of lines) {
      const dx = b[0] - a[0], dz = b[2] - a[2];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - a[0] - dx * t, z - a[2] - dz * t);
      if (d < distance) {
        distance = d;
        y = a[1] + (b[1] - a[1]) * t;
      }
    }
    return { distance, y };
  };
  const mesh = meshFromCells(
    cols,
    rows,
    (r, c) => closest(minX + (c + 0.5) * cell, minZ + (r + 0.5) * cell).distance <= half,
    (c, r) => [minX + c * cell, closest(minX + c * cell, minZ + r * cell).y, minZ + r * cell],
    eye * 0.45,
  );
  return { mesh, unitsPerMeter };
}

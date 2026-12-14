/** Where the permanent floor circles go. */
import type { Vec3Tuple } from '../utils/math';
import { cellAt, cellCentre, isWalkable, nearestWalkable, type NavGrid } from './navgrid';

const MAX_MARKERS = 30;

/** Cells connected to `start`, without cutting corners. */
export function reachable(grid: NavGrid, start: number): number[] {
  const seen = new Uint8Array(grid.floor.length);
  const out = [start];
  seen[start] = 1;
  for (let head = 0; head < out.length; head++) {
    const k = out[head];
    const i = k % grid.width, j = (k - i) / grid.width;
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
      if (a < 0 || b < 0 || a >= grid.width || b >= grid.depth) continue;
      const n = b * grid.width + a;
      if (seen[n] || !isWalkable(grid, n) || Math.abs(grid.floor[n] - grid.floor[k]) > grid.stepHeight) continue;
      seen[n] = 1;
      out.push(n);
    }
  }
  return out;
}

/**
 * Authored navigation points and locations first, then even coverage of the open floor.
 * Markers stay clear of walls and furniture and are all reachable from `from`.
 *
 * @param seeds preferred positions (navigation points, locations), viewer space
 * @param spacing distance between markers, world units
 * @param open false where furniture stands on the floor
 */
export function placeMarkers(
  grid: NavGrid,
  from: Vec3Tuple,
  seeds: Vec3Tuple[],
  spacing: number,
  open: (point: Vec3Tuple) => boolean = () => true,
): Vec3Tuple[] {
  let start = cellAt(grid, from[0], from[2]);
  if (!isWalkable(grid, start)) start = nearestWalkable(grid, from[0], from[2], spacing * 8);
  if (start < 0) return [];
  const area = reachable(grid, start);
  // about 0.3 m from anything blocked, relaxed for narrow spaces
  let clear = Math.max(1, Math.ceil((spacing * 0.2) / grid.cell));
  let candidates = area.filter((k) => grid.clearance[k] >= clear);
  while (candidates.length < 4 && clear > 1) {
    clear--;
    candidates = area.filter((k) => grid.clearance[k] >= clear);
  }
  candidates = candidates.filter((k) => open(cellCentre(grid, k)));
  if (!candidates.length) return [];
  const centres = candidates.map((k) => cellCentre(grid, k));
  const nearest = new Float64Array(candidates.length).fill(Infinity);
  const chosen: Vec3Tuple[] = [];
  const take = (index: number) => {
    const p = centres[index];
    chosen.push(p);
    centres.forEach((c, i) => (nearest[i] = Math.min(nearest[i], Math.hypot(c[0] - p[0], c[2] - p[2]))));
  };

  for (const seed of seeds) {
    let best = -1;
    let distance = spacing * 0.6;
    centres.forEach((c, i) => {
      const d = Math.hypot(c[0] - seed[0], c[2] - seed[2]);
      if (d < distance) {
        distance = d;
        best = i;
      }
    });
    if (best >= 0 && nearest[best] > spacing * 0.6 && chosen.length < MAX_MARKERS) take(best);
  }

  // farthest-point sampling fills the gaps, preferring the middle of open floor
  while (chosen.length < MAX_MARKERS) {
    let best = -1;
    let score = 0;
    for (let i = 0; i < candidates.length; i++) {
      if (nearest[i] < spacing) continue;
      const value = grid.clearance[candidates[i]] * grid.cell + (chosen.length ? Math.min(nearest[i], spacing * 1.5) * 0.25 : 0);
      if (value > score) {
        score = value;
        best = i;
      }
    }
    if (best < 0) break;
    take(best);
  }
  return chosen;
}

/** A* over the navigation grid (8-connected, no corner cutting) with path smoothing. */
import type { Vec3Tuple } from '../utils/math';
import { cellAt, cellCentre, isWalkable, type NavGrid } from './navgrid';

class Heap {
  private items: { k: number; f: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(k: number, f: number) {
    const a = this.items;
    a.push({ k, f });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): number {
    const a = this.items;
    const top = a[0].k;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

const canStep = (g: NavGrid, a: number, b: number) => isWalkable(g, b) && Math.abs(g.floor[b] - g.floor[a]) <= g.stepHeight;

function astar(g: NavGrid, start: number, goal: number, avoid?: (k: number) => boolean): number[] | null {
  const cost = new Float32Array(g.width * g.depth).fill(Infinity);
  const parent = new Int32Array(g.width * g.depth).fill(-1);
  const closed = new Uint8Array(g.width * g.depth);
  const gi = goal % g.width;
  const gj = (goal - gi) / g.width;
  const heuristic = (k: number) => {
    const dx = Math.abs((k % g.width) - gi);
    const dz = Math.abs(Math.floor(k / g.width) - gj);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };
  const open = new Heap();
  cost[start] = 0;
  open.push(start, heuristic(start));
  while (open.size) {
    const k = open.pop();
    if (k === goal) {
      const path = [k];
      while (parent[path[0]] >= 0) path.unshift(parent[path[0]]);
      return path;
    }
    if (closed[k]) continue;
    closed[k] = 1;
    const i = k % g.width;
    const j = (k - i) / g.width;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a = i + di;
        const b = j + dj;
        if (a < 0 || b < 0 || a >= g.width || b >= g.depth) continue;
        const n = b * g.width + a;
        if (closed[n] || !canStep(g, k, n)) continue;
        // a diagonal needs both side cells, so paths never clip a corner
        if (di && dj && (!canStep(g, k, j * g.width + a) || !canStep(g, k, b * g.width + i))) continue;
        // prefer keeping some distance from walls
        const penalty = Math.max(0, 4 - g.clearance[n]) * 0.35 + (avoid?.(n) ? 3 : 0);
        const next = cost[k] + (di && dj ? Math.SQRT2 : 1) * (1 + penalty);
        if (next < cost[n]) {
          cost[n] = next;
          parent[n] = k;
          open.push(n, next + heuristic(n));
        }
      }
    }
  }
  return null;
}

/** Can the agent walk straight between two points, keeping at least `clearance` cells? */
function straight(g: NavGrid, a: Vec3Tuple, b: Vec3Tuple, clearance: number, avoid?: (k: number) => boolean, allowed = 0): boolean {
  const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const steps = Math.max(1, Math.ceil(length / (g.cell * 0.4)));
  let previous = cellAt(g, a[0], a[2]);
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const k = cellAt(g, a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t);
    if (k === previous) continue;
    if (!isWalkable(g, k) || g.clearance[k] < clearance || !canStep(g, previous, k)) return false;
    if (avoid?.(k) && --allowed < 0) return false;
    const di = (k % g.width) - (previous % g.width);
    const dj = Math.floor(k / g.width) - Math.floor(previous / g.width);
    if (di && dj && (!isWalkable(g, previous + di) || !isWalkable(g, previous + dj * g.width))) return false;
    previous = k;
  }
  return true;
}

/** Is the straight line between two floor points walkable? */
export const lineClear = (g: NavGrid, a: Vec3Tuple, b: Vec3Tuple) => straight(g, a, b, 0);

/**
 * Shortest path between two walkable cells as floor points, or null when the destination
 * cannot be reached.
 */
export function findPath(g: NavGrid, start: number, goal: number, avoid?: (k: number) => boolean): Vec3Tuple[] | null {
  if (!isWalkable(g, start) || !isWalkable(g, goal)) return null;
  const cells = astar(g, start, goal, avoid);
  if (!cells) return null;
  const points = cells.map((k) => cellCentre(g, k));
  const out = [points[0]];
  let anchor = 0;
  while (anchor < points.length - 1) {
    let next = anchor + 1;
    for (let candidate = points.length - 1; candidate > anchor + 1; candidate--) {
      // a shortcut must not run closer to walls than the stretch it replaces
      let required = 4;
      let through = 0;
      for (let i = anchor; i <= candidate; i++) {
        required = Math.min(required, g.clearance[cells[i]]);
        if (avoid?.(cells[i])) through++;
      }
      // nor cross more furniture than that stretch did
      if (straight(g, points[anchor], points[candidate], required, avoid, through)) {
        next = candidate;
        break;
      }
    }
    out.push(points[next]);
    anchor = next;
  }
  return out;
}

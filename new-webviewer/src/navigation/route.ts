/**
 * Indoor routes on the walkable grid: from wherever the visitor stands to a location, with
 * distances, progress along the way and the next turn. Pure functions, no rendering.
 */
import { angleDelta, DEG, type Vec3Tuple } from '../utils/math';
import { reachable } from './markers';
import { cellAt, cellCentre, isWalkable, nearestWalkable, type NavGrid } from './navgrid';
import { findPath } from './pathfinding';

/** Metres. */
const START_REACH = 1.5;
/** A location may be marked on a desk or a wall: how far from it the route may end. */
const GOAL_REACH = 3;
/** Higher or lower than this from the floor beside it means another storey. */
const STOREY = 3.5;
const LOOK_AHEAD = 1.5;
/** A target this far from any floor sits on furniture, and may be reached from any side of it. */
const ON_OBJECT = 0.5;
const SIDE_CHOICE = 1;

/** Walking distance, in cells, from `start` to everywhere it connects to. */
function walkingDistances(g: NavGrid, start: number): Float32Array {
  const cost = new Float32Array(g.floor.length).fill(Infinity);
  cost[start] = 0;
  // two queues stand in for a heap: straight steps cost 1, diagonals 1.4
  let frontier = [start];
  while (frontier.length) {
    const next: number[] = [];
    for (const k of frontier) {
      const i = k % g.width, j = (k - i) / g.width;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const a = i + di, b = j + dj;
          if ((!di && !dj) || a < 0 || b < 0 || a >= g.width || b >= g.depth) continue;
          const n = b * g.width + a;
          const d = cost[k] + (di && dj ? 1.4 : 1);
          if (d >= cost[n] || !isWalkable(g, n) || Math.abs(g.floor[n] - g.floor[k]) > g.stepHeight) continue;
          if (di && dj && (!isWalkable(g, j * g.width + a) || !isWalkable(g, b * g.width + i))) continue;
          cost[n] = d;
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return cost;
}

export type RoutePlan = { points: Vec3Tuple[] } | { error: string };

export const flatDistance = (a: Vec3Tuple, b: Vec3Tuple) => Math.hypot(a[0] - b[0], a[2] - b[2]);

export function routeLength(points: Vec3Tuple[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += flatDistance(points[i - 1], points[i]);
  return total;
}

/**
 * @param feet the visitor's floor position
 * @param target the location as placed (may be above the floor or just off the walkable area)
 * @param avoid cells where the scan shows furniture; routed round when there is a way
 */
export function planRoute(
  grid: NavGrid,
  feet: Vec3Tuple,
  target: Vec3Tuple,
  unitsPerMeter: number,
  avoid?: (cell: number) => boolean,
): RoutePlan {
  let start = cellAt(grid, feet[0], feet[2]);
  if (!isWalkable(grid, start)) start = nearestWalkable(grid, feet[0], feet[2], START_REACH * unitsPerMeter, feet[1]);
  if (start < 0) return { error: 'You are outside the walkable area, so no route can start here.' };

  const near = nearestWalkable(grid, target[0], target[2], GOAL_REACH * unitsPerMeter);
  if (near < 0) return { error: 'No valid walkable route: that location is not next to any walkable floor.' };
  if (Math.abs(target[1] - grid.floor[near]) > STOREY * unitsPerMeter) {
    return { error: 'No valid walkable route: that location is on another level, and no stairs or lift connection is mapped.' };
  }

  let goal = near;
  const gap = flatDistance(cellCentre(grid, near), target);
  if (gap > ON_OBJECT * unitsPerMeter) {
    // beside it, on whichever side is the quickest to walk to
    const cost = walkingDistances(grid, start);
    const limit = gap + SIDE_CHOICE * unitsPerMeter;
    let best = Infinity;
    for (let k = 0; k < cost.length; k++) {
      if (cost[k] === Infinity) continue;
      const away = flatDistance(cellCentre(grid, k), target);
      if (away > limit) continue;
      const score = cost[k] * grid.cell + away;
      if (score < best) {
        best = score;
        goal = k;
      }
    }
  }
  let path = findPath(grid, start, goal, avoid);
  if (!path) {
    // the nearest floor may be a sealed pocket; accept reachable floor only if it is about as close,
    // never a spot on the far side of a wall
    const away = (k: number) => flatDistance(cellCentre(grid, k), target);
    let best = -1;
    for (const k of reachable(grid, start)) if (best < 0 || away(k) < away(best)) best = k;
    if (best >= 0 && away(best) <= away(near) + 0.6 * unitsPerMeter) path = findPath(grid, start, best, avoid);
  }
  if (!path) return { error: 'No valid walkable route to that location.' };

  // begin exactly where the visitor is, not at the middle of their cell
  const here: Vec3Tuple = [feet[0], grid.floor[start], feet[2]];
  return { points: path.length > 1 ? [here, ...path.slice(1)] : [here, path[0]] };
}

/** The closest point of the route: which segment it is on and how far off the visitor is. */
export function progress(route: Vec3Tuple[], p: Vec3Tuple): { segment: number; off: number } {
  let segment = 0;
  let off = Infinity;
  for (let i = 0; i + 1 < route.length; i++) {
    const a = route[i], b = route[i + 1];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[2] - a[2]) * dz) / (dx * dx + dz * dz || 1)));
    const d = Math.hypot(p[0] - a[0] - dx * t, p[2] - a[2] - dz * t);
    if (d <= off) {
      off = d;
      segment = i;
    }
  }
  return { segment, off };
}

export interface Turn {
  text: string;
  /** Degrees from the view direction to the way ahead; positive is to the left. */
  angle: number;
}

/** Which way to go, relative to where the visitor is looking. */
export function turnOf(route: Vec3Tuple[], yaw: number, unitsPerMeter: number): Turn {
  let left = LOOK_AHEAD * unitsPerMeter;
  let aim = route[route.length - 1];
  for (let i = 0; i + 1 < route.length; i++) {
    const length = flatDistance(route[i], route[i + 1]);
    if (length >= left) {
      const t = left / length;
      aim = route[i].map((v, k) => v + (route[i + 1][k] - v) * t) as Vec3Tuple;
      break;
    }
    left -= length;
  }
  const bearing = Math.atan2(route[0][0] - aim[0], route[0][2] - aim[2]) / DEG;
  const angle = angleDelta(yaw, bearing);
  const size = Math.abs(angle);
  const side = angle > 0 ? 'left' : 'right';
  const text = size < 25 ? 'Go straight' : size < 60 ? `Bear ${side}` : size < 135 ? `Turn ${side}` : 'Turn around';
  return { text, angle };
}

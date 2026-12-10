/**
 * Navigation grid derived from the collision world: a cell is walkable when the agent can
 * stand at its centre. One walkable level per (x, z); ramps and small steps are supported.
 * Independent of the renderer and the splats.
 */
import { standingPosition, type CollisionWorld } from '../spatial/collision';
import type { Vec3Tuple } from '../utils/math';

export interface NavGrid {
  originX: number;
  originZ: number;
  cell: number;
  width: number;
  depth: number;
  /** Floor height per cell; NaN where not walkable. */
  floor: Float32Array;
  /** Cells to the nearest blocked cell (0 = blocked), capped. */
  clearance: Uint8Array;
  stepHeight: number;
  eyeHeight: number;
}

const MAX_CELLS = 300_000;
const CLEARANCE_CAP = 8;

export function buildNavGrid(world: CollisionWorld): NavGrid {
  const { min, max } = world.bounds;
  const spanX = max[0] - min[0];
  const spanZ = max[2] - min[2];
  const cell = Math.max(world.radius * 0.5, Math.sqrt((spanX * spanZ) / MAX_CELLS));
  const width = Math.max(1, Math.ceil(spanX / cell));
  const depth = Math.max(1, Math.ceil(spanZ / cell));
  const floor = new Float32Array(width * depth).fill(NaN);
  for (let j = 0; j < depth; j++) {
    for (let i = 0; i < width; i++) {
      const p = standingPosition(world, min[0] + (i + 0.5) * cell, min[2] + (j + 0.5) * cell);
      if (p) floor[j * width + i] = p[1] - world.eyeHeight;
    }
  }

  const clearance = new Uint8Array(width * depth).fill(CLEARANCE_CAP);
  const queue: number[] = [];
  for (let k = 0; k < floor.length; k++) {
    if (Number.isNaN(floor[k])) {
      clearance[k] = 0;
      queue.push(k);
    } else {
      const i = k % width;
      const j = (k - i) / width;
      if (i === 0 || j === 0 || i === width - 1 || j === depth - 1) {
        clearance[k] = 1;
        queue.push(k);
      }
    }
  }
  queue.sort((a, b) => clearance[a] - clearance[b]);
  for (let head = 0; head < queue.length; head++) {
    const k = queue[head];
    const i = k % width;
    const j = (k - i) / width;
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
      if (a < 0 || b < 0 || a >= width || b >= depth) continue;
      const n = b * width + a;
      if (clearance[n] > clearance[k] + 1) {
        clearance[n] = clearance[k] + 1;
        queue.push(n);
      }
    }
  }

  return {
    originX: min[0], originZ: min[2], cell, width, depth, floor, clearance,
    stepHeight: world.stepHeight, eyeHeight: world.eyeHeight,
  };
}

export const cellAt = (g: NavGrid, x: number, z: number): number => {
  const i = Math.floor((x - g.originX) / g.cell);
  const j = Math.floor((z - g.originZ) / g.cell);
  return i < 0 || j < 0 || i >= g.width || j >= g.depth ? -1 : j * g.width + i;
};

export const isWalkable = (g: NavGrid, k: number) => k >= 0 && !Number.isNaN(g.floor[k]);

export const cellCentre = (g: NavGrid, k: number): Vec3Tuple => {
  const i = k % g.width;
  const j = (k - i) / g.width;
  return [g.originX + (i + 0.5) * g.cell, g.floor[k], g.originZ + (j + 0.5) * g.cell];
};

/** Nearest walkable cell within `reach` of a point (optionally near a given floor height). */
export function nearestWalkable(g: NavGrid, x: number, z: number, reach: number, floorY?: number): number {
  const r = Math.ceil(reach / g.cell);
  const ci = Math.floor((x - g.originX) / g.cell);
  const cj = Math.floor((z - g.originZ) / g.cell);
  let best = -1;
  let bestDistance = reach + 1e-6;
  for (let j = cj - r; j <= cj + r; j++) {
    for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= g.width || j >= g.depth) continue;
      const k = j * g.width + i;
      if (!isWalkable(g, k)) continue;
      if (floorY !== undefined && Math.abs(g.floor[k] - floorY) > g.stepHeight) continue;
      const c = cellCentre(g, k);
      const d = Math.hypot(c[0] - x, c[2] - z);
      if (d < bestDistance) {
        bestDistance = d;
        best = k;
      }
    }
  }
  return best;
}

/** Walkable cells as triangles, for the debug overlay (rows are merged into strips). */
export function navGridTriangles(g: NavGrid): Float32Array {
  const out: number[] = [];
  for (let j = 0; j < g.depth; j++) {
    for (let i = 0; i < g.width; i++) {
      const y = g.floor[j * g.width + i];
      if (Number.isNaN(y)) continue;
      let end = i;
      while (end + 1 < g.width && Math.abs(g.floor[j * g.width + end + 1] - y) < 1e-4) end++;
      const x0 = g.originX + i * g.cell, x1 = g.originX + (end + 1) * g.cell;
      const z0 = g.originZ + j * g.cell, z1 = z0 + g.cell;
      out.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1);
      i = end;
    }
  }
  return new Float32Array(out);
}

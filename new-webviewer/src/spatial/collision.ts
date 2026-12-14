/**
 * Sphere / capsule collision against the spatial mesh. Movement is swept in sub-steps no
 * longer than half the radius, pushed out of surfaces (which gives sliding), and finally
 * verified with a ray so the eye can never end up on the far side of a surface.
 */
import type { CameraConstraint } from '../camera/constraints';
import type { Vec3Tuple } from '../utils/math';
import { Bvh } from './bvh';
import { categoryIndex, meshBounds, type Bounds3, type Category, type SpatialMesh } from './types';

export interface AgentConfig {
  /** All in metres. */
  radius: number;
  eyeHeight: number;
  stepHeight: number;
}

export const DEFAULT_AGENT: AgentConfig = { radius: 0.25, eyeHeight: 1.6, stepHeight: 0.35 };

const FLOOR = categoryIndex('floor');
const RESTRICTED = categoryIndex('restricted');

export class CollisionWorld {
  readonly bvh: Bvh;
  readonly bounds: Bounds3;

  constructor(
    readonly mesh: SpatialMesh,
    readonly unitsPerMeter: number,
    public agent: AgentConfig = { ...DEFAULT_AGENT },
  ) {
    this.bvh = new Bvh(mesh.positions);
    this.bounds = meshBounds(mesh);
  }

  get radius() {
    return this.agent.radius * this.unitsPerMeter;
  }
  get eyeHeight() {
    return this.agent.eyeHeight * this.unitsPerMeter;
  }
  get stepHeight() {
    return this.agent.stepHeight * this.unitsPerMeter;
  }

  categoryOf(triangle: number): number {
    return this.mesh.categories[triangle];
  }

  has(category: Category) {
    return this.mesh.categories.includes(categoryIndex(category));
  }

  /**
   * Height of the walkable surface under a point, searching from `fromY` down at most
   * `depth`. Returns null if the first thing below is not walkable.
   */
  groundBelow(x: number, fromY: number, z: number, depth: number): number | null {
    const hit = this.bvh.raycast([x, fromY, z], [0, -1, 0], depth);
    if (!hit) return null;
    return this.categoryOf(hit.triangle) === FLOOR ? hit.point[1] : null;
  }

  /** Does a sphere intersect any non-floor surface? */
  overlaps(center: Vec3Tuple, radius: number, includeFloor = false): boolean {
    let found = false;
    const min = center.map((v) => v - radius) as Vec3Tuple;
    const max = center.map((v) => v + radius) as Vec3Tuple;
    this.bvh.queryBox(min, max, (t) => {
      if (found || (!includeFloor && this.categoryOf(t) === FLOOR)) return;
      const q = this.bvh.closestPoint(t, center);
      if (Math.hypot(center[0] - q[0], center[1] - q[1], center[2] - q[2]) < radius - 1e-6) found = true;
    });
    return found;
  }

  /** `overlaps` for a vertical stack of spheres, with one tree query for all of them. */
  columnBlocked(x: number, z: number, low: number, high: number, count: number, radius: number): boolean {
    let found = false;
    this.bvh.queryBox([x - radius, low - radius, z - radius], [x + radius, high + radius, z + radius], (t) => {
      if (found || this.categoryOf(t) === FLOOR) return;
      for (let i = 0; i <= count && !found; i++) {
        const y = low + ((high - low) * i) / count;
        const q = this.bvh.closestPoint(t, [x, y, z]);
        if (Math.hypot(x - q[0], y - q[1], z - q[2]) < radius - 1e-6) found = true;
      }
    });
    return found;
  }

  /**
   * Move spheres (at `offsets` from the eye) from `from` towards `to`, sliding along
   * surfaces. In planar mode pushes are horizontal only and floor triangles are ignored.
   */
  sweep(from: Vec3Tuple, to: Vec3Tuple, offsets: number[], planar: boolean): Vec3Tuple {
    const radius = this.radius;
    const delta = to.map((v, i) => v - from[i]);
    const length = Math.hypot(delta[0], delta[1], delta[2]);
    if (length < 1e-9) return from;
    const steps = Math.min(2000, Math.ceil(length / (radius * 0.4)));
    let current: Vec3Tuple = [...from];
    for (let s = 0; s < steps; s++) {
      const next = current.map((v, i) => v + delta[i] / steps) as Vec3Tuple;
      let clean = false;
      for (let iteration = 0; iteration < 6 && !clean; iteration++) {
        clean = true;
        for (const offset of offsets) {
          const center: Vec3Tuple = [next[0], next[1] + offset, next[2]];
          const min = center.map((v) => v - radius) as Vec3Tuple;
          const max = center.map((v) => v + radius) as Vec3Tuple;
          this.bvh.queryBox(min, max, (t) => {
            if (planar && this.categoryOf(t) === FLOOR) return;
            const c: Vec3Tuple = [next[0], next[1] + offset, next[2]];
            const q = this.bvh.closestPoint(t, c);
            const away = [c[0] - q[0], planar ? 0 : c[1] - q[1], c[2] - q[2]];
            const distance = Math.hypot(c[0] - q[0], c[1] - q[1], c[2] - q[2]);
            const reach = Math.hypot(away[0], away[1], away[2]);
            if (distance >= radius - 1e-6 || reach < 1e-9) return;
            clean = false;
            // push so the full 3D distance becomes the radius
            const vertical = planar ? c[1] - q[1] : 0;
            const push = Math.sqrt(Math.max(radius * radius - vertical * vertical, 0)) - reach;
            if (push <= 0) return;
            for (let i = 0; i < 3; i++) next[i] += (away[i] / reach) * push;
          });
        }
      }
      // still wedged (a corner tighter than the sphere): stay put
      if (!clean && offsets.some((o) => this.overlaps([next[0], next[1] + o, next[2]], radius * 0.9, !planar))) break;
      if (offsets.some((o) => this.crosses(current, next, o))) break;
      current = next;
    }
    return current;
  }

  private crosses(a: Vec3Tuple, b: Vec3Tuple, offset: number): boolean {
    const dir: Vec3Tuple = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    if (!dir[0] && !dir[1] && !dir[2]) return false;
    return this.bvh.raycast([a[0], a[1] + offset, a[2]], dir, 1) !== null;
  }
}

/** Walking: stable eye height over walkable floor, body blocked by walls and obstacles. */
export class WalkConstraint implements CameraConstraint {
  private stack: { key: string; offsets: number[] } | null = null;
  /** The last position returned: standing still there needs no checks. */
  private rest = '';

  constructor(readonly world: CollisionWorld) {}

  /** Sphere centres relative to the eye: head, and the body down to just above a step. */
  private offsets(): number[] {
    const { eyeHeight, stepHeight, radius } = this.world;
    const key = `${eyeHeight}|${stepHeight}|${radius}`;
    if (this.stack?.key === key) return this.stack.offsets;
    const low = Math.min(0, -(eyeHeight - stepHeight - radius));
    const count = Math.max(1, Math.ceil(-low / (radius * 1.5)));
    this.stack = { key, offsets: Array.from({ length: count + 1 }, (_, i) => (low * i) / count) };
    return this.stack.offsets;
  }

  constrainMove(from: Vec3Tuple, to: Vec3Tuple): Vec3Tuple {
    const world = this.world;
    if (to[0] === from[0] && to[2] === from[2] && this.rest === `${from}`) return [...from];
    const offsets = this.offsets();
    const goal: Vec3Tuple = [to[0], from[1], to[2]];
    const length = Math.hypot(goal[0] - from[0], goal[2] - from[2]);
    const steps = Math.max(1, Math.min(1000, Math.ceil(length / (world.radius * 0.4))));
    let current: Vec3Tuple = [...from];
    for (let s = 1; s <= steps; s++) {
      const aim: Vec3Tuple = [
        current[0] + (goal[0] - from[0]) / steps,
        current[1],
        current[2] + (goal[2] - from[2]) / steps,
      ];
      const next = world.sweep(current, aim, offsets, true);
      const ground = world.groundBelow(next[0], next[1], next[2], world.eyeHeight + world.stepHeight);
      if (ground === null) break; // edge of the walkable surface
      const feet = next[1] - world.eyeHeight;
      if (Math.abs(ground - feet) > world.stepHeight + 1e-6) break;
      current = [next[0], ground + world.eyeHeight, next[2]];
    }
    this.rest = `${current}`;
    return current;
  }
}

/**
 * Is there room to stand at (x, z)? Returns the eye position, or null. Uses the highest
 * walkable surface under that point (one level per x,z).
 */
export function standingPosition(world: CollisionWorld, x: number, z: number, level?: number): Vec3Tuple | null {
  const top = level !== undefined ? level + world.stepHeight : world.bounds.max[1] + 1;
  const hit = world.bvh.raycast([x, top, z], [0, -1, 0], Infinity, (t) => world.categoryOf(t) === FLOOR);
  if (!hit) return null;
  const floor = hit.point[1];
  // Volumes are hollow shells: look up to learn whether this point is inside one. A
  // restricted volume of any height, or anything overhead below eye level, rules it out.
  const above = world.bvh.raycast([x, floor + world.unitsPerMeter * 1e-3, z], [0, 1, 0], Infinity, (t) => world.categoryOf(t) !== FLOOR);
  if (above && (world.categoryOf(above.triangle) === RESTRICTED || above.point[1] - floor < world.eyeHeight)) return null;
  const r = world.radius;
  const low = floor + world.stepHeight + r;
  const high = floor + world.eyeHeight;
  const count = Math.max(1, Math.ceil((high - low) / (r * 1.2)));
  if (world.columnBlocked(x, z, low, Math.max(high, low), count, r)) return null;
  return [x, high, z];
}

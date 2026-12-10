/**
 * Spatial representation of a building, independent of the renderer and of the splats.
 * World space is Y-up and identical to the oriented splat space.
 */
import type { Vec3Tuple } from '../utils/math';

export const CATEGORIES = ['floor', 'wall', 'ceiling', 'obstacle', 'restricted', 'boundary'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Triangle soup with one category per triangle. */
export interface SpatialMesh {
  /** 9 floats per triangle. */
  positions: Float32Array;
  /** Index into CATEGORIES, one per triangle. */
  categories: Uint8Array;
}

export type ShapeType = 'room' | 'door' | 'obstacle' | 'restricted';

export interface PlanShape {
  type: ShapeType;
  /** Polygon in world X,Z. */
  points: [number, number][];
  /** Obstacle height above the floor, world units. Defaults to the full room height. */
  height?: number;
}

/** Hand-authored floor plan: the reliable way to get geometry from a splat-only scene. */
export interface FloorPlan {
  version: 1;
  floorY: number;
  ceilingY: number;
  unitsPerMeter: number;
  shapes: PlanShape[];
  /** Scene orientation the coordinates were drawn in; applied again when the plan loads. */
  orientation?: { up: '-y' | '+y' | '+z' | '-z'; tiltX: number; tiltZ: number };
}

export interface Bounds3 {
  min: Vec3Tuple;
  max: Vec3Tuple;
}

export const categoryIndex = (c: Category) => CATEGORIES.indexOf(c);

export function meshBounds(mesh: SpatialMesh): Bounds3 {
  const min: Vec3Tuple = [Infinity, Infinity, Infinity];
  const max: Vec3Tuple = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i++) {
    const k = i % 3;
    min[k] = Math.min(min[k], mesh.positions[i]);
    max[k] = Math.max(max[k], mesh.positions[i]);
  }
  return { min, max };
}

import type { Vec3Tuple } from '../utils/math';

/**
 * Phase 2 hook. Every user-driven movement of the camera passes through a constraint,
 * which receives where the camera is and where it wants to go, and returns where it may go.
 * A collision mesh / voxel / walkable-surface implementation plugs in here without any
 * change to the renderer or the input code. Phase 1 ships only the pass-through.
 */
export interface CameraConstraint {
  constrainMove(from: Vec3Tuple, to: Vec3Tuple): Vec3Tuple;
}

export const NO_CONSTRAINT: CameraConstraint = {
  constrainMove: (_from, to) => to,
};

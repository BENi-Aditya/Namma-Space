/** Screen <-> world mapping that matches the engine camera (see SplatRenderer.update). */
import { forwardOf, rightOf, upOf, type CameraPose } from '../camera/CameraController';
import { DEG, type Vec3Tuple } from '../utils/math';

export function viewOf(pose: CameraPose, width: number, height: number) {
  // the field of view applies to the longer axis
  const focal = (width > height ? width : height) / 2 / Math.tan((pose.fov * DEG) / 2);
  const f = forwardOf(pose.yaw, pose.pitch);
  const r = rightOf(pose.yaw);
  const u = upOf(pose.yaw, pose.pitch);
  const dot = (a: Vec3Tuple, b: Vec3Tuple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  return {
    /** World -> camera space (x right, y up, z forward). */
    toCamera(p: Vec3Tuple): Vec3Tuple {
      const d: Vec3Tuple = [p[0] - pose.position[0], p[1] - pose.position[1], p[2] - pose.position[2]];
      return [dot(d, r), dot(d, u), dot(d, f)];
    },
    /** Camera space (z > 0) -> screen pixels. */
    toScreen(c: Vec3Tuple): [number, number] {
      return [width / 2 + (c[0] / c[2]) * focal, height / 2 - (c[1] / c[2]) * focal];
    },
    /** Unit ray direction through a screen pixel. */
    ray(x: number, y: number): Vec3Tuple {
      const a = (x - width / 2) / focal;
      const b = (height / 2 - y) / focal;
      const d = [0, 1, 2].map((i) => f[i] + r[i] * a + u[i] * b) as Vec3Tuple;
      const len = Math.hypot(...d);
      return d.map((v) => v / len) as Vec3Tuple;
    },
  };
}

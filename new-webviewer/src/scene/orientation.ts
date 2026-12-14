import { Quat, Vec3 } from 'playcanvas';
import type { SceneFormat } from './SceneLoader';

/** Which axis of the FILE points up in the real world. */
export type UpAxis = '-y' | '+y' | '+z' | '-z';

export interface Orientation {
  up: UpAxis;
  /** Fine levelling, degrees about world X and Z. */
  tiltX: number;
  tiltZ: number;
  /** Rotation saved with a library model, applied to the file before `up`. */
  model?: [number, number, number, number];
}

const BASE_EULER: Record<UpAxis, [number, number, number]> = {
  '-y': [0, 0, 180], // classic 3DGS / COLMAP convention
  '+y': [0, 0, 0],
  '+z': [-90, 0, 0], // Nerfstudio and other Z-up exports
  '-z': [90, 0, 0],
};

export function defaultUpAxis(format: SceneFormat, upHint: '+z' | null | undefined): UpAxis {
  if (upHint) return upHint;
  return format === 'spz' ? '+y' : '-y';
}

/** Rotation that takes file coordinates into the Y-up world. */
export function orientationQuat({ up, tiltX, tiltZ, model }: Orientation): Quat {
  const base = new Quat().setFromEulerAngles(...BASE_EULER[up]);
  const tilt = new Quat().setFromEulerAngles(tiltX, 0, tiltZ);
  const q = new Quat().mul2(tilt, base);
  return model ? q.mul(new Quat(...model)) : q;
}

export function rotatePoints(points: Float32Array, q: Quat): Float32Array {
  const out = new Float32Array(points.length);
  const v = new Vec3();
  for (let i = 0; i < points.length; i += 3) {
    q.transformVector(v.set(points[i], points[i + 1], points[i + 2]), v);
    out[i] = v.x;
    out[i + 1] = v.y;
    out[i + 2] = v.z;
  }
  return out;
}

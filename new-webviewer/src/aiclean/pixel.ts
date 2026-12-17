/**
 * Which Gaussians make up one pixel of the picture, and how much each contributes: the same
 * front-to-back blend the rasteriser does, for a single pixel. SAGA reads the feature of the
 * clicked pixel from its rendered feature map; this finds the rows that map is blended from, so
 * the click needs no GPU and gives the same answer.
 *
 * Everything is in the splat file's coordinates: the camera is turned into them once.
 */
import type { Vec3Tuple } from '../utils/math';

export interface GaussianColumns {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  z: ArrayLike<number>;
  /** Natural logarithm of each axis length. */
  s0: ArrayLike<number>;
  s1: ArrayLike<number>;
  s2: ArrayLike<number>;
  /** Opacity before the sigmoid, as stored in the file. */
  opacity: ArrayLike<number>;
  /** Rotation, w x y z, not necessarily unit length. */
  r0: ArrayLike<number>;
  r1: ArrayLike<number>;
  r2: ArrayLike<number>;
  r3: ArrayLike<number>;
}

export interface FileCamera {
  position: Vec3Tuple;
  /** Unit axes in file coordinates: right, up, forward. */
  right: Vec3Tuple;
  up: Vec3Tuple;
  forward: Vec3Tuple;
  /** Focal length in pixels, and the picture size the pixel is measured in. */
  focal: number;
  width: number;
  height: number;
}

/** Inverse of a unit quaternion (x, y, z, w) applied to a vector. */
export function unrotate([qx, qy, qz, qw]: [number, number, number, number], [x, y, z]: Vec3Tuple): Vec3Tuple {
  // conjugate: negate the vector part
  const ax = -qx, ay = -qy, az = -qz;
  const tx = 2 * (ay * z - az * y), ty = 2 * (az * x - ax * z), tz = 2 * (ax * y - ay * x);
  return [x + qw * tx + ay * tz - az * ty, y + qw * ty + az * tx - ax * tz, z + qw * tz + ax * ty - ay * tx];
}

const MIN_ALPHA = 1 / 255;
/** The rasteriser's low-pass: every Gaussian is at least about a pixel wide. */
const BLUR = 0.3;

export interface PixelHit {
  rows: Uint32Array;
  /** Opacity times what the nearer Gaussians let through. */
  weights: Float32Array;
}

/**
 * @param skip rows that are not on screen (erased): they cannot be clicked
 * @param px, py the pixel, in the same units as `camera.width` / `camera.height`
 */
export function gaussiansAtPixel(g: GaussianColumns, count: number, camera: FileCamera, px: number, py: number, skip: Uint8Array | null): PixelHit {
  const { position: o, right: r, up: u, forward: f, focal, width, height } = camera;
  const hit: { row: number; depth: number; alpha: number }[] = [];
  const cx0 = width / 2, cy0 = height / 2;
  const limitX = (1.3 * cx0) / focal, limitY = (1.3 * cy0) / focal;
  for (let i = 0; i < count; i++) {
    if (skip && skip[i]) continue;
    const dx = g.x[i] - o[0], dy = g.y[i] - o[1], dz = g.z[i] - o[2];
    const depth = dx * f[0] + dy * f[1] + dz * f[2];
    // the rasteriser drops anything nearer than this too
    if (!(depth > 0.2)) continue;
    const tx = dx * r[0] + dy * r[1] + dz * r[2];
    const ty = dx * u[0] + dy * u[1] + dz * u[2];
    const ddx = px - (cx0 + (tx / depth) * focal);
    const ddy = py - (cy0 - (ty / depth) * focal);
    // three sigma of the longest axis, as pixels, is as far as the Gaussian can reach
    const reach = (3 * Math.exp(Math.max(g.s0[i], g.s1[i], g.s2[i])) * focal) / depth + 2;
    if (ddx > reach || ddx < -reach || ddy > reach || ddy < -reach) continue;

    // rotation matrix of the Gaussian, then M = W R S: camera-space axes of its ellipsoid
    let qw = g.r0[i], qx = g.r1[i], qy = g.r2[i], qz = g.r3[i];
    const qn = Math.hypot(qw, qx, qy, qz) || 1;
    qw /= qn; qx /= qn; qy /= qn; qz /= qn;
    const R = [
      1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy),
      2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx),
      2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy),
    ];
    const S = [Math.exp(g.s0[i]), Math.exp(g.s1[i]), Math.exp(g.s2[i])];
    // rows of the view rotation: right, up, forward
    // like the rasteriser, linearise the projection no further off axis than 1.3 times the view:
    // a big Gaussian whose centre is far outside the picture must not smear across it
    const rx = Math.max(-limitX, Math.min(limitX, tx / depth)), ry = Math.max(-limitY, Math.min(limitY, ty / depth));
    const jx = focal / depth, jz = (focal * rx) / depth, jy = (focal * ry) / depth;
    // projection Jacobian times the view rotation, two rows of three
    const a = [jx * r[0] - jz * f[0], jx * r[1] - jz * f[1], jx * r[2] - jz * f[2]];
    const b = [-jx * u[0] + jy * f[0], -jx * u[1] + jy * f[1], -jx * u[2] + jy * f[2]];
    // (J W) R S: column c of R scaled by S[c]
    let sxx = BLUR, sxy = 0, syy = BLUR;
    for (let c = 0; c < 3; c++) {
      const ac = (a[0] * R[c] + a[1] * R[3 + c] + a[2] * R[6 + c]) * S[c];
      const bc = (b[0] * R[c] + b[1] * R[3 + c] + b[2] * R[6 + c]) * S[c];
      sxx += ac * ac;
      sxy += ac * bc;
      syy += bc * bc;
    }
    const det = sxx * syy - sxy * sxy;
    if (!(det > 0)) continue;
    const power = (-0.5 * (syy * ddx * ddx - 2 * sxy * ddx * ddy + sxx * ddy * ddy)) / det;
    if (power > 0) continue;
    const alpha = Math.min(0.99, (1 / (1 + Math.exp(-g.opacity[i]))) * Math.exp(power));
    if (alpha < MIN_ALPHA) continue;
    hit.push({ row: i, depth, alpha });
  }
  hit.sort((p, q) => p.depth - q.depth);
  const rows: number[] = [];
  const weights: number[] = [];
  let through = 1;
  for (const h of hit) {
    rows.push(h.row);
    weights.push(h.alpha * through);
    through *= 1 - h.alpha;
    // the rasteriser stops here too
    if (through < 1e-4) break;
  }
  return { rows: Uint32Array.from(rows), weights: Float32Array.from(weights) };
}

/** Bounding volume hierarchy over a triangle soup, with ray and box queries. */
import type { Vec3Tuple } from '../utils/math';

interface Node {
  min: Vec3Tuple;
  max: Vec3Tuple;
  left?: Node;
  right?: Node;
  triangles?: number[];
}

export interface RayHit {
  t: number;
  triangle: number;
  point: Vec3Tuple;
}

export class Bvh {
  private root: Node;
  /** min xyz, max xyz per triangle, to skip exact tests in box queries. */
  private boxes: Float32Array;

  constructor(readonly positions: Float32Array) {
    const count = positions.length / 9;
    this.boxes = new Float32Array(count * 6);
    for (let id = 0; id < count; id++) {
      for (let k = 0; k < 3; k++) {
        const a = positions[id * 9 + k], b = positions[id * 9 + 3 + k], c = positions[id * 9 + 6 + k];
        this.boxes[id * 6 + k] = Math.min(a, b, c);
        this.boxes[id * 6 + 3 + k] = Math.max(a, b, c);
      }
    }
    this.root = this.build(Array.from({ length: count }, (_, i) => i));
  }

  private build(ids: number[]): Node {
    const p = this.positions;
    const min: Vec3Tuple = [Infinity, Infinity, Infinity];
    const max: Vec3Tuple = [-Infinity, -Infinity, -Infinity];
    for (const id of ids) {
      for (let i = 0; i < 9; i++) {
        const k = i % 3;
        min[k] = Math.min(min[k], p[id * 9 + i]);
        max[k] = Math.max(max[k], p[id * 9 + i]);
      }
    }
    if (ids.length <= 6) return { min, max, triangles: ids };
    const extent = max.map((v, k) => v - min[k]);
    const axis = extent.indexOf(Math.max(...extent));
    const centre = (id: number) => p[id * 9 + axis] + p[id * 9 + 3 + axis] + p[id * 9 + 6 + axis];
    ids.sort((a, b) => centre(a) - centre(b));
    const half = ids.length >> 1;
    return { min, max, left: this.build(ids.slice(0, half)), right: this.build(ids.slice(half)) };
  }

  /** Visit every triangle whose bounds overlap the box. */
  queryBox(min: Vec3Tuple, max: Vec3Tuple, visit: (triangle: number) => void) {
    const stack: Node[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      if (n.min[0] > max[0] || n.max[0] < min[0] || n.min[1] > max[1] || n.max[1] < min[1] || n.min[2] > max[2] || n.max[2] < min[2]) continue;
      if (!n.triangles) {
        stack.push(n.left!, n.right!);
        continue;
      }
      const b = this.boxes;
      for (const id of n.triangles) {
        const i = id * 6;
        if (b[i] > max[0] || b[i + 3] < min[0] || b[i + 1] > max[1] || b[i + 4] < min[1] || b[i + 2] > max[2] || b[i + 5] < min[2]) continue;
        visit(id);
      }
    }
  }

  /** Nearest hit along origin + dir * t, 0 <= t <= maxT. Double sided. */
  raycast(origin: Vec3Tuple, dir: Vec3Tuple, maxT = Infinity, accept?: (triangle: number) => boolean): RayHit | null {
    const inv = dir.map((d) => 1 / (Math.abs(d) < 1e-12 ? 1e-12 : d));
    let best = maxT;
    let hit = -1;
    const stack: Node[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      let near = 0;
      let far = best;
      for (let k = 0; k < 3; k++) {
        const a = (n.min[k] - 1e-6 - origin[k]) * inv[k];
        const b = (n.max[k] + 1e-6 - origin[k]) * inv[k];
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
      if (near > far) continue;
      if (!n.triangles) {
        stack.push(n.left!, n.right!);
        continue;
      }
      for (const id of n.triangles) {
        if (accept && !accept(id)) continue;
        const t = this.intersect(id, origin, dir);
        if (t !== null && t >= 0 && t <= best) {
          best = t;
          hit = id;
        }
      }
    }
    if (hit < 0) return null;
    return { t: best, triangle: hit, point: origin.map((v, k) => v + dir[k] * best) as Vec3Tuple };
  }

  private intersect(id: number, o: Vec3Tuple, d: Vec3Tuple): number | null {
    const p = this.positions;
    const i = id * 9;
    const e1x = p[i + 3] - p[i], e1y = p[i + 4] - p[i + 1], e1z = p[i + 5] - p[i + 2];
    const e2x = p[i + 6] - p[i], e2y = p[i + 7] - p[i + 1], e2z = p[i + 8] - p[i + 2];
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) return null;
    const tx = o[0] - p[i], ty = o[1] - p[i + 1], tz = o[2] - p[i + 2];
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < -1e-6 || u > 1 + 1e-6) return null;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (v < -1e-6 || u + v > 1 + 1e-6) return null;
    return (e2x * qx + e2y * qy + e2z * qz) / det;
  }

  /** Closest point on a triangle to p (Ericson, Real-Time Collision Detection 5.1.5). */
  closestPoint(id: number, point: Vec3Tuple): Vec3Tuple {
    const s = this.positions;
    const i = id * 9;
    const a: Vec3Tuple = [s[i], s[i + 1], s[i + 2]];
    const b: Vec3Tuple = [s[i + 3], s[i + 4], s[i + 5]];
    const c: Vec3Tuple = [s[i + 6], s[i + 7], s[i + 8]];
    const sub = (x: Vec3Tuple, y: Vec3Tuple): Vec3Tuple => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
    const dot = (x: Vec3Tuple, y: Vec3Tuple) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const mix = (x: Vec3Tuple, d: Vec3Tuple, t: number): Vec3Tuple => [x[0] + d[0] * t, x[1] + d[1] * t, x[2] + d[2] * t];
    const ab = sub(b, a), ac = sub(c, a), ap = sub(point, a);
    const d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return a;
    const bp = sub(point, b);
    const d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return b;
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return mix(a, ab, d1 / (d1 - d3));
    const cp = sub(point, c);
    const d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return c;
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return mix(a, ac, d2 / (d2 - d6));
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return mix(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
    const denom = 1 / (va + vb + vc);
    return mix(mix(a, ab, vb * denom), ac, vc * denom);
  }
}

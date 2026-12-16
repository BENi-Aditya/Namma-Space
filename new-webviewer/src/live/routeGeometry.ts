/**
 * Flat shapes for drawing a route on the floor: a ribbon along the path, chevrons that point
 * the way, discs and an arrow for the user. Plain arrays (positions, indices) with no renderer
 * types so the shapes can be checked in tests.
 */
import { DEG, type Vec3Tuple } from '../utils/math';

export interface Shape {
  /** x, y, z per vertex. */
  positions: number[];
  indices: number[];
}

export const emptyShape = (): Shape => ({ positions: [], indices: [] });

const quad = (s: Shape, a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple, d: Vec3Tuple) => {
  const i = s.positions.length / 3;
  s.positions.push(...a, ...b, ...c, ...d);
  s.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
};

const triangle = (s: Shape, a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple) => {
  const i = s.positions.length / 3;
  s.positions.push(...a, ...b, ...c);
  s.indices.push(i, i + 1, i + 2);
};

export function disc(s: Shape, centre: Vec3Tuple, radius: number, lift: number, sides = 20) {
  const i = s.positions.length / 3;
  s.positions.push(centre[0], centre[1] + lift, centre[2]);
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    s.positions.push(centre[0] + Math.cos(a) * radius, centre[1] + lift, centre[2] + Math.sin(a) * radius);
  }
  for (let k = 0; k < sides; k++) s.indices.push(i, i + 1 + k, i + 1 + ((k + 1) % sides));
}

export function ring(s: Shape, centre: Vec3Tuple, inner: number, outer: number, lift: number, sides = 28) {
  const i = s.positions.length / 3;
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    const c = Math.cos(a), n = Math.sin(a);
    s.positions.push(centre[0] + c * inner, centre[1] + lift, centre[2] + n * inner, centre[0] + c * outer, centre[1] + lift, centre[2] + n * outer);
  }
  for (let k = 0; k < sides; k++) {
    const a = i + k * 2, b = i + ((k + 1) % sides) * 2;
    s.indices.push(a, a + 1, b + 1, a, b + 1, b);
  }
}

/** A band of `width` along a polyline, with round joints so corners show no gap. */
export function ribbon(points: Vec3Tuple[], width: number, lift: number): Shape {
  const s = emptyShape();
  const half = width / 2;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = (-dz / len) * half, nz = (dx / len) * half;
    quad(s, [a[0] + nx, a[1] + lift, a[2] + nz], [a[0] - nx, a[1] + lift, a[2] - nz], [b[0] - nx, b[1] + lift, b[2] - nz], [b[0] + nx, b[1] + lift, b[2] + nz]);
  }
  for (const p of points) disc(s, p, half, lift, 12);
  return s;
}

/** Points spaced `every` apart along the path with the direction of travel at each. */
export function along(points: Vec3Tuple[], every: number, first = every / 2): { at: Vec3Tuple; yaw: number }[] {
  const out: { at: Vec3Tuple; yaw: number }[] = [];
  let next = first;
  let walked = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (len < 1e-6) continue;
    while (next <= walked + len) {
      const t = (next - walked) / len;
      out.push({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], yaw: Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])) / DEG });
      next += every;
    }
    walked += len;
  }
  return out;
}

/** A ">" shape lying on the floor, pointing along `yaw` (camera convention). */
export function chevron(s: Shape, at: Vec3Tuple, yaw: number, size: number, lift: number) {
  const f = [-Math.sin(yaw * DEG), -Math.cos(yaw * DEG)];
  const r = [Math.cos(yaw * DEG), -Math.sin(yaw * DEG)];
  const p = (fw: number, rt: number): Vec3Tuple => [at[0] + f[0] * fw + r[0] * rt, at[1] + lift, at[2] + f[1] * fw + r[1] * rt];
  const t = size * 0.32;
  // two arms meeting at the tip
  quad(s, p(size * 0.5, 0), p(size * 0.5 - t * 1.4, 0), p(-size * 0.5, size * 0.7), p(-size * 0.5 + t * 1.4, size * 0.7));
  quad(s, p(size * 0.5, 0), p(size * 0.5 - t * 1.4, 0), p(-size * 0.5, -size * 0.7), p(-size * 0.5 + t * 1.4, -size * 0.7));
}

/** A solid arrow head for the user's marker, pointing along `yaw`. */
export function arrow(s: Shape, at: Vec3Tuple, yaw: number, size: number, lift: number) {
  const f = [-Math.sin(yaw * DEG), -Math.cos(yaw * DEG)];
  const r = [Math.cos(yaw * DEG), -Math.sin(yaw * DEG)];
  const p = (fw: number, rt: number): Vec3Tuple => [at[0] + f[0] * fw + r[0] * rt, at[1] + lift, at[2] + f[1] * fw + r[1] * rt];
  triangle(s, p(size, 0), p(-size * 0.6, size * 0.7), p(-size * 0.15, 0));
  triangle(s, p(size, 0), p(-size * 0.15, 0), p(-size * 0.6, -size * 0.7));
}

/** The route cut at a point: what is behind the user and what is ahead. */
export function splitRoute(path: Vec3Tuple[], segment: number, cut: Vec3Tuple): { done: Vec3Tuple[]; ahead: Vec3Tuple[] } {
  const i = Math.max(0, Math.min(segment, path.length - 2));
  return { done: [...path.slice(0, i + 1), cut], ahead: [cut, ...path.slice(i + 1)] };
}

/** The point on `path[segment] -> path[segment + 1]` closest to `p`. */
export function projectOnSegment(path: Vec3Tuple[], segment: number, p: Vec3Tuple): Vec3Tuple {
  const a = path[segment], b = path[segment + 1] ?? a;
  const dx = b[0] - a[0], dz = b[2] - a[2];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[2] - a[2]) * dz) / (dx * dx + dz * dz || 1)));
  return [a[0] + dx * t, a[1] + (b[1] - a[1]) * t, a[2] + dz * t];
}

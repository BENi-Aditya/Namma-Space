/** Turn a hand-drawn floor plan into collision triangles. */
import { categoryIndex, type Category, type FloorPlan, type PlanShape, type SpatialMesh } from './types';

type P = [number, number];

export const signedArea = (poly: P[]) =>
  poly.reduce((sum, [x, z], i) => {
    const [nx, nz] = poly[(i + 1) % poly.length];
    return sum + (x * nz - nx * z);
  }, 0) / 2;

export function pointInPolygon([x, z]: P, poly: P[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[j];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

/** Ear clipping for simple (non self-intersecting) polygons. */
export function triangulate(input: P[]): [P, P, P][] {
  const poly = signedArea(input) < 0 ? [...input].reverse() : [...input];
  const cross = (a: P, b: P, c: P) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const out: [P, P, P][] = [];
  let guard = poly.length * poly.length;
  for (let i = 0; poly.length > 3 && guard-- > 0; i = (i + 1) % poly.length) {
    const n = poly.length;
    const a = poly[(i + n - 1) % n];
    const b = poly[i % n];
    const c = poly[(i + 1) % n];
    if (cross(a, b, c) <= 0) continue;
    const blocked = poly.some(
      (p) => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0,
    );
    if (blocked) continue;
    out.push([a, b, c]);
    poly.splice(i % n, 1);
    i = 0;
  }
  if (poly.length === 3) out.push([poly[0], poly[1], poly[2]]);
  return out;
}

/** Parameters (0..1) along a->b where it crosses or touches segment c->d. */
function splitParams(a: P, b: P, c: P, d: P): number[] {
  const r: P = [b[0] - a[0], b[1] - a[1]];
  const s: P = [d[0] - c[0], d[1] - c[1]];
  const denom = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(denom) > 1e-12) {
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / denom;
    const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / denom;
    return u >= -1e-9 && u <= 1 + 1e-9 ? [t] : [];
  }
  // parallel: split at the other segment's ends if collinear
  if (Math.abs((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) > 1e-9) return [];
  const len = r[0] * r[0] + r[1] * r[1];
  return [c, d].map((p) => ((p[0] - a[0]) * r[0] + (p[1] - a[1]) * r[1]) / len);
}

/**
 * Wall segments are the parts of room / door outlines that do not border another room or
 * door. Overlapping a door polygon with two rooms therefore opens both walls.
 */
export function wallSegments(plan: FloorPlan): [P, P][] {
  const open = plan.shapes.filter((s) => s.type === 'room' || s.type === 'door');
  const eps = 0.002 * plan.unitsPerMeter;
  const walls: [P, P][] = [];
  for (const shape of open) {
    const ccw = signedArea(shape.points) > 0;
    shape.points.forEach((a, i) => {
      const b = shape.points[(i + 1) % shape.points.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-9) return;
      const cuts = [0, 1];
      for (const other of open) {
        if (other === shape) continue;
        other.points.forEach((c, j) => {
          for (const t of splitParams(a, b, c, other.points[(j + 1) % other.points.length])) {
            if (t > 1e-6 && t < 1 - 1e-6) cuts.push(t);
          }
        });
      }
      cuts.sort((x, y) => x - y);
      const side = ccw ? 1 : -1;
      const normal: P = [(side * (b[1] - a[1])) / len, (-side * (b[0] - a[0])) / len];
      const at = (t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      for (let k = 0; k + 1 < cuts.length; k++) {
        if (cuts[k + 1] - cuts[k] < 1e-6) continue;
        const mid = at((cuts[k] + cuts[k + 1]) / 2);
        const outside: P = [mid[0] + normal[0] * eps, mid[1] + normal[1] * eps];
        if (!open.some((o) => o !== shape && pointInPolygon(outside, o.points))) {
          walls.push([at(cuts[k]), at(cuts[k + 1])]);
        }
      }
    });
  }
  return walls;
}

export function planToMesh(plan: FloorPlan): SpatialMesh {
  const positions: number[] = [];
  const categories: number[] = [];
  const tri = (category: Category, ...points: [number, number, number][]) => {
    positions.push(...points.flat());
    categories.push(categoryIndex(category));
  };
  const wall = (category: Category, a: P, b: P, y0: number, y1: number) => {
    tri(category, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]]);
    tri(category, [a[0], y0, a[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]);
  };
  const flat = (category: Category, shape: PlanShape, y: number) => {
    for (const [a, b, c] of triangulate(shape.points)) tri(category, [a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]]);
  };

  const { floorY, ceilingY } = plan;
  for (const shape of plan.shapes) {
    if (shape.points.length < 3) continue;
    if (shape.type === 'room' || shape.type === 'door') {
      flat('floor', shape, floorY);
      flat('ceiling', shape, ceilingY);
    } else {
      const category: Category = shape.type;
      const top = shape.type === 'obstacle' && shape.height ? Math.min(ceilingY, floorY + shape.height) : ceilingY;
      shape.points.forEach((a, i) => wall(category, a, shape.points[(i + 1) % shape.points.length], floorY, top));
      flat(category, shape, top);
    }
  }
  for (const [a, b] of wallSegments(plan)) wall('wall', a, b, floorY, ceilingY);
  return { positions: new Float32Array(positions), categories: new Uint8Array(categories) };
}

export function parseFloorPlan(text: string): FloorPlan {
  const data = JSON.parse(text) as FloorPlan;
  const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (data?.version !== 1 || !Array.isArray(data.shapes)) throw new Error('Not a floor plan (expected version 1 with shapes).');
  if (!finite(data.floorY) || !finite(data.ceilingY) || data.ceilingY <= data.floorY) {
    throw new Error('Floor plan needs numeric floorY and ceilingY, with the ceiling above the floor.');
  }
  if (!finite(data.unitsPerMeter) || data.unitsPerMeter <= 0) throw new Error('Floor plan needs a positive unitsPerMeter.');
  for (const s of data.shapes) {
    if (!['room', 'door', 'obstacle', 'restricted'].includes(s.type)) throw new Error(`Unknown shape type "${s.type}".`);
    if (!Array.isArray(s.points) || s.points.length < 3 || !s.points.every((p) => p.length === 2 && p.every(finite))) {
      throw new Error('Every shape needs at least three [x, z] points.');
    }
  }
  if (!data.shapes.some((s) => s.type === 'room')) throw new Error('Floor plan has no room outline.');
  return data;
}

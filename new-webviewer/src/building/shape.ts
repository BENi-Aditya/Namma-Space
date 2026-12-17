/**
 * Clean room shapes from ragged scan outlines: spikes are cut off, walls are straightened along
 * the room's own direction. Used for the designed building model and the maps, never for walking.
 */
import type { Point } from './model';

export const areaOf = (p: Point[]) => p.reduce((n, [x, y], i) => {
  const [a, b] = p[(i + 1) % p.length];
  return n + (x * b - a * y) / 2;
}, 0);

export function inside(poly: Point[], x: number, y: number): boolean {
  let hit = false;
  for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
    const [ax, ay] = poly[j], [bx, by] = poly[k];
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) hit = !hit;
  }
  return hit;
}

/** The nearest point of a closed line, which edge it is on and how far away. */
export function nearestOn(poly: Point[], [x, y]: Point): { at: Point; edge: number; d: number } {
  let best = { at: poly[0], edge: 0, d: Infinity };
  poly.forEach(([ax, ay], edge) => {
    const [bx, by] = poly[(edge + 1) % poly.length];
    const l = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l));
    const at: Point = [ax + (bx - ax) * t, ay + (by - ay) * t];
    const d = Math.hypot(at[0] - x, at[1] - y);
    if (d < best.d) best = { at, edge, d };
  });
  return best;
}

export const turn = ([x, y]: Point, angle: number): Point => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];

/** Move every side outwards by `d` (inwards when negative), keeping the corners sharp. */
export function grow(poly: Point[], d: number): Point[] {
  const n = poly.length;
  const sign = areaOf(poly) > 0 ? 1 : -1;
  const normal = (i: number): Point => {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % n];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    return [(sign * (by - ay)) / l, (-sign * (bx - ax)) / l];
  };
  return poly.map(([x, y], i) => {
    const a = normal((i + n - 1) % n), b = normal(i);
    // a very sharp corner is blunted instead of shooting away
    const k = d / Math.max(0.35, 1 + a[0] * b[0] + a[1] * b[1]);
    return [x + (a[0] + b[0]) * k, y + (a[1] + b[1]) * k];
  });
}

/** Triangles of a simple polygon, as corner indices. */
export function triangles(poly: Point[]): number[] {
  const left = poly.map((_, i) => i);
  if (areaOf(poly) < 0) left.reverse();
  const out: number[] = [];
  const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  while (left.length > 3) {
    let cut = -1;
    for (let i = 0; i < left.length && cut < 0; i++) {
      const a = poly[left[(i + left.length - 1) % left.length]], b = poly[left[i]], c = poly[left[(i + 1) % left.length]];
      if (cross(a, b, c) <= 1e-9) continue;
      const clear = left.every((k) => {
        const p = poly[k];
        return p === a || p === b || p === c || cross(a, b, p) < 0 || cross(b, c, p) < 0 || cross(c, a, p) < 0;
      });
      if (clear) cut = i;
    }
    if (cut < 0) cut = 0;
    out.push(left[(cut + left.length - 1) % left.length], left[cut], left[(cut + 1) % left.length]);
    left.splice(cut, 1);
  }
  return out.concat(left);
}

function simplify(line: Point[], eps: number): Point[] {
  if (line.length < 3) return line;
  const [a, b] = [line[0], line[line.length - 1]];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let far = 0, at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const p = line[i];
    const d = l < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l;
    if (d > far) [far, at] = [d, i];
  }
  return far <= eps ? [a, b] : [...simplify(line.slice(0, at + 1), eps).slice(0, -1), ...simplify(line.slice(at), eps)];
}

/** The outline without its spikes and nicks: opened, then closed, on a fine grid. */
function smoothed(outline: Point[][], cell: number): Point[] {
  const all = outline.flat();
  const margin = 3;
  const x0 = Math.min(...all.map((p) => p[0])) - margin, y0 = Math.min(...all.map((p) => p[1])) - margin;
  const w = Math.ceil((Math.max(...all.map((p) => p[0])) + margin - x0) / cell);
  const h = Math.ceil((Math.max(...all.map((p) => p[1])) + margin - y0) / cell);
  let mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = outline.some((o) => inside(o, x0 + (x + 0.5) * cell, y0 + (y + 0.5) * cell)) ? 1 : 0;
  const spread = (value: 0 | 1, radius: number) => {
    const r = Math.round(radius / cell);
    const disc: [number, number][] = [];
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) disc.push([x, y]);
    const next = mask.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x] !== value) continue;
        for (const [dx, dy] of disc) {
          const u = x + dx, v = y + dy;
          if (u >= 0 && v >= 0 && u < w && v < h) next[v * w + u] = value;
        }
      }
    }
    mask = next;
  };
  spread(0, 0.75);
  spread(1, 0.75 + 1.25);
  spread(0, 1.25);
  // walk round the filled cells, keeping them on one side; the longest loop is the room
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const next = new Map<number, number[]>();
  const id = (x: number, y: number) => y * (w + 1) + x;
  const link = (a: number, b: number) => next.set(a, [...(next.get(a) ?? []), b]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) link(id(x, y), id(x + 1, y));
      if (!on(x + 1, y)) link(id(x + 1, y), id(x + 1, y + 1));
      if (!on(x, y + 1)) link(id(x + 1, y + 1), id(x, y + 1));
      if (!on(x - 1, y)) link(id(x, y + 1), id(x, y));
    }
  }
  let best: Point[] = [];
  for (const [from] of next) {
    const loop: Point[] = [];
    let at = from;
    for (let to = next.get(at)?.pop(); to !== undefined; to = next.get(at)?.pop()) {
      loop.push([x0 + (at % (w + 1)) * cell, y0 + Math.floor(at / (w + 1)) * cell]);
      at = to;
    }
    if (loop.length > 2 && areaOf(loop) > (best.length ? areaOf(best) : 0)) best = loop;
  }
  return best;
}

export interface Shape {
  /** Corners in the room's own frame: turn by `angle` to get back to where they came from. */
  poly: Point[];
  angle: number;
}

function hull(points: Point[]): Point[] {
  const list = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: Point[]) => {
    const out: Point[] = [];
    for (const p of from) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(list), ...half(list.reverse())];
}

/** The direction of the walls: seen along it, most of the edge lies in few places. Spikes hardly count. */
function directionOf(line: Point[]): number {
  const dense = line.flatMap(([x, y], i) => {
    const [a, b] = line[(i + 1) % line.length];
    const n = Math.max(1, Math.round(Math.hypot(a - x, b - y) / 0.2));
    return Array.from({ length: n }, (_, k): Point => [x + ((a - x) * k) / n, y + ((b - y) * k) / n]);
  });
  let best = { angle: 0, score: 0 };
  for (let degrees = -45; degrees < 45; degrees++) {
    const angle = (degrees * Math.PI) / 180;
    const seen = new Map<string, number>();
    for (const p of dense) {
      const [x, y] = turn(p, -angle);
      // shared between the two nearest lines, so it does not matter where those fall
      for (const [axis, v] of [['x', x / 0.4], ['y', y / 0.4]] as const) {
        const at = Math.floor(v);
        for (const [line, part] of [[at, at + 1 - v], [at + 1, v - at]]) seen.set(axis + line, (seen.get(axis + line) ?? 0) + part);
      }
    }
    const score = [...seen.values()].reduce((n, v) => n + v * v, 0);
    if (score > best.score) best = { angle, score };
  }
  return best.angle;
}

/** The rectangle round a room, along its walls. */
function frameOf(around: Point[], angle: number): { rect: Point[]; area: number } {
  const p = around.map((v) => turn(v, -angle));
  const xs = p.map((v) => v[0]), ys = p.map((v) => v[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { rect: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], area: (x1 - x0) * (y1 - y0) };
}

const closed = (line: Point[], eps: number): Point[] => {
  // start from a true corner: the furthest point from the middle
  const mid = line.reduce<Point>((m, p) => [m[0] + p[0] / line.length, m[1] + p[1] / line.length], [0, 0]);
  const far = line.reduce((b, p, i) => (Math.hypot(p[0] - mid[0], p[1] - mid[1]) > Math.hypot(line[b][0] - mid[0], line[b][1] - mid[1]) ? i : b), 0);
  return simplify([...line.slice(far), ...line.slice(0, far + 1)], eps).slice(0, -1);
};

/**
 * @param outline closed lines in metres
 * @param hall a room of seat rows, often fan shaped: keep its slanted sides
 */
export function roomShape(outline: Point[][], hall = false): Shape {
  const raw = outline.filter((o) => o.length > 2);
  const biggest = raw.slice().sort((a, b) => Math.abs(areaOf(b)) - Math.abs(areaOf(a)))[0] ?? [[-2, -2], [2, -2], [2, 2], [-2, 2]];
  const line = raw.length && Math.abs(areaOf(biggest)) > 12 ? smoothed(raw, 0.25) : [];
  const room = line.length ? line : areaOf(biggest) < 0 ? biggest.slice().reverse() : biggest;
  const size = areaOf(room);
  const around = hull(room);
  const rough = closed(room, Math.min(1.1, Math.max(0.4, Math.sqrt(size) * 0.05)));
  const angle = directionOf(room);
  const { rect, area } = frameOf(around, angle);
  // nearly a rectangle: it is one
  if (size > area * 0.76) return { poly: trim(rect, size), angle };
  if (hall && size > areaOf(around) * 0.75) return fan(closed(around, 0.9));
  const plain = rough.map((p) => turn(p, -angle));
  for (const lean of [45, 24]) {
    const straight = square(plain, lean);
    if (straight.length > 3 && Math.abs(areaOf(straight) / size - 1) < 0.22 && !crosses(straight)) return { poly: straight, angle };
  }
  return { poly: plain, angle };
}

/** A fan is turned so that its narrow end, where the stage is, lies at the top (towards -y). */
function fan(poly: Point[]): Shape {
  let best = { angle: 0, score: 0 };
  for (let k = 0; k < 72; k++) {
    const angle = (k * Math.PI) / 36;
    const p = poly.map((v) => turn(v, -angle));
    const ys = p.map((v) => v[1]), low = Math.min(...ys), high = Math.max(...ys);
    const chord = (y: number): [number, number] => {
      const xs = p.flatMap(([ax, ay], i) => {
        const [bx, by] = p[(i + 1) % p.length];
        return ay > y !== by > y ? [ax + ((bx - ax) * (y - ay)) / (by - ay)] : [];
      });
      return [Math.min(...xs), Math.max(...xs)];
    };
    const near = chord(low + (high - low) * 0.12), far = chord(low + (high - low) * 0.8);
    // widening evenly to both sides, not leaning to one
    const left = near[0] - far[0], right = far[1] - near[1];
    const score = Math.min(left, right) / (high - low);
    if (score > best.score) best = { angle, score };
  }
  return { poly: poly.map((p) => turn(p, -best.angle)), angle: best.angle };
}

/** The rectangle also holds the ragged edge; bring it in to the size of the room. */
const trim = (rect: Point[], size: number) => {
  const w = rect[1][0] - rect[0][0], h = rect[2][1] - rect[1][1];
  const d = (w + h - Math.sqrt((w + h) ** 2 - 4 * (w * h - size))) / 4;
  return grow(rect, -d * 0.7);
};

/** Walls that are nearly along the room's axes are put exactly along them. */
function square(poly: Point[], degrees: number): Point[] {
  interface Side { kind: 'h' | 'v' | 'free'; at: number; length: number; a: Point; b: Point }
  const sides: Side[] = poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
    const lean = Math.tan((degrees * Math.PI) / 180);
    const kind = dy <= dx * lean ? 'h' : dx <= dy * lean ? 'v' : 'free';
    return { kind, at: kind === 'h' ? (a[1] + b[1]) / 2 : (a[0] + b[0]) / 2, length: Math.hypot(dx, dy), a, b };
  });
  // neighbours on the same axis: one wall when they nearly line up, else a step between them
  for (let i = 0; i < sides.length && sides.length > 3; ) {
    const j = (i + 1) % sides.length;
    const p = sides[i], q = sides[j];
    if (p.kind === 'free' || p.kind !== q.kind) { i++; continue; }
    if (Math.abs(p.at - q.at) < 2) {
      const length = p.length + q.length;
      sides[i] = { kind: p.kind, at: (p.at * p.length + q.at * q.length) / length, length, a: p.a, b: q.b };
      sides.splice(j, 1);
      if (j < i) i--;
    } else {
      sides.splice(i + 1, 0, { kind: p.kind === 'h' ? 'v' : 'h', at: p.kind === 'h' ? p.b[0] : p.b[1], length: Math.abs(p.at - q.at), a: p.b, b: q.a });
      i += 2;
    }
  }
  const meet = (p: Side, q: Side): Point => {
    const line = (s: Side): [number, number, number] => {
      if (s.kind === 'h') return [0, 1, s.at];
      if (s.kind === 'v') return [1, 0, s.at];
      const n: Point = [s.b[1] - s.a[1], s.a[0] - s.b[0]];
      return [n[0], n[1], n[0] * s.a[0] + n[1] * s.a[1]];
    };
    const [a, b, e] = line(p), [c, d, f] = line(q);
    const det = a * d - b * c;
    const x: Point = [(e * d - b * f) / det, (a * f - e * c) / det];
    // nearly parallel walls would meet somewhere far off
    return Math.abs(det) > 1e-6 && Math.hypot(x[0] - q.a[0], x[1] - q.a[1]) < 6 ? x : q.a;
  };
  const corners = sides.map((q, i) => meet(sides[(i + sides.length - 1) % sides.length], q));
  return corners.filter((p, i) => {
    const q = corners[(i + 1) % corners.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.3;
  });
}

function crosses(poly: Point[]): boolean {
  const side = (a: Point, b: Point, c: Point) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [poly[i], poly[i + 1], poly[j], poly[(j + 1) % n]];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

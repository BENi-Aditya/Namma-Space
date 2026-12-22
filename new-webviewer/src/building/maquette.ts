/**
 * The designed model of a building: an architect's model, not the scans. Rooms have their real
 * places, sizes and doors, and a piece of furniture stands where each POI is. The rest of the
 * furniture, the garden and the course of the corridors are decoration.
 */
import { conceptsIn } from '../concierge/knowledge';
import * as F from './furniture';
import { Mesh, type Color, type Material } from './mesh';
import { boxOf, cornersOf, elevationOf, poiAt, poiOnPlan, type Building, type Connection, type Instance, type Point, type Pois, type Space } from './model';
import { sacParts, sacShell, wearsSac, type Shell } from './sac';
import { areaOf, grow, inside, nearestOn, roomShape, turn } from './shape';

/** A part of the model that is drawn together. Heights are above its own floor. */
export interface Part {
  floorId: string;
  /** Null for what belongs to the floor as a whole. */
  instanceId: string | null;
  glass: boolean;
  mesh: Mesh;
  /** Part of the outside: fades and moves off this way (x, z) when the building comes apart. */
  skin?: Point;
  /** Always seen, and lit together with the rest of the outside. */
  outside?: true;
}

/** A lift or staircase between two floors: one metre tall, stretched to however far apart they are drawn. */
export interface Shaft {
  from: string;
  to: string;
  solid: Mesh;
  glass: Mesh;
}

export interface Room {
  instanceId: string;
  floorId: string;
  /** Its walls on the plan, in metres. */
  poly: Point[];
  color: string;
  /** Furniture seen from above, on the plan. */
  items: Point[][];
}

export interface Bounds {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Maquette {
  parts: Part[];
  shafts: Shaft[];
  rooms: Room[];
  /** Corridors between rooms, on the plan. */
  paths: { floorId: string; points: Point[] }[];
  bounds: Map<string, Bounds>;
  /** The real building it is shown as, if any. */
  shell: Shell | null;
}

interface Style {
  accent: Color;
  floor: Color;
  material: Material;
}
const STYLES: [string[], Style][] = [
  [['auditorium'], { accent: 0x2f4d86, floor: 0x9aa3b2, material: 'carpet' }],
  [['seminar', 'seating'], { accent: 0xb07a3c, floor: 0x8f8375, material: 'carpet' }],
  [['reception'], { accent: 0x1f8fb3, floor: 0xc9c3b8, material: 'tile' }],
  [['rest'], { accent: 0x5f7f9e, floor: 0xc79e70, material: 'wood' }],
  [['lab'], { accent: 0x3f9d86, floor: 0xb4bcc2, material: 'tile' }],
  [['food'], { accent: 0xd9733f, floor: 0xd8b88e, material: 'wood' }],
  [['class', 'meeting', 'office'], { accent: 0x5c78b5, floor: 0xc9ad88, material: 'wood' }],
  [['lobby'], { accent: 0xc98a3a, floor: 0xd2c2a8, material: 'tile' }],
  [['washroom'], { accent: 0x4f9fb8, floor: 0xd3e2e6, material: 'tile' }],
];
const PLAIN: Style = { accent: 0x7d8797, floor: 0xc6beb0, material: 'wood' };
const WALL = 0xf6f3ec, CAP = 0x4a4f58, GLASS = 0xbfe0ee, WALL_HEIGHT = 1.5, THICK = 0.24, DOOR = 1.9;

const kindsOf = (i: Instance) => {
  const own = conceptsIn(i.name, true);
  return own.size ? own : conceptsIn([...(i.aliases ?? []), i.description ?? ''].join(' '), true);
};

/** A doorway, or any place a corridor can begin. */
interface Opening {
  edge: number;
  /** Metres along that wall. */
  along: number;
  at: Point;
  out: Point;
}

interface Laid {
  instance: Instance;
  kinds: Set<string>;
  hall: boolean;
  style: Style;
  /** In the room's own frame: its walls mostly run along x and z. */
  poly: Point[];
  angle: number;
  plan: Point[];
  openings: Opening[];
  toPlan(p: Point): Point;
  fromPlan(p: Point): Point;
}

function layRoom(i: Instance, space: Space): Laid {
  const kinds = kindsOf(i);
  const hall = ['auditorium', 'seminar', 'seating'].some((k) => kinds.has(k));
  const lines = (i.footprint ? [cornersOf(boxOf(i, space))] : space.outline).map((l) => l.map(([x, y]) => [x * i.scale, y * i.scale] as Point));
  const shape = roomShape(lines, hall);
  const poly = areaOf(shape.poly) < 0 ? shape.poly.slice().reverse() : shape.poly;
  const angle = shape.angle + (i.rotation * Math.PI) / 180;
  const toPlan = (p: Point): Point => {
    const [x, y] = turn(p, angle);
    return [x + i.x, y + i.y];
  };
  return {
    instance: i, kinds, hall: hall && areaOf(poly) > 60, poly, angle, openings: [], toPlan,
    style: STYLES.find(([ids]) => ids.some((id) => kinds.has(id)))?.[1] ?? PLAIN,
    fromPlan: ([x, y]) => turn([x - i.x, y - i.y], -angle),
    plan: poly.map(toPlan),
  };
}

/** Where on a room's wall a doorway nearest to a plan point would be. */
function doorway(room: Laid, plan: Point): Opening {
  const { at, edge } = nearestOn(room.plan, plan);
  const a = room.plan[edge], b = room.plan[(edge + 1) % room.plan.length];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const half = Math.min(DOOR / 2 + 0.3, length / 2);
  const along = Math.min(length - half, Math.max(half, Math.hypot(at[0] - a[0], at[1] - a[1])));
  const u: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { edge, along, at: [a[0] + u[0] * along, a[1] + u[1] * along], out: [u[1], -u[0]] };
}

/** Cut it into the wall. One already close by is used again. */
function open(room: Laid, door: Opening): Opening {
  const used = room.openings.find((o) => o.edge === door.edge && Math.abs(o.along - door.along) < DOOR + 0.3);
  if (!used) room.openings.push(door);
  return used ?? door;
}

/** The best of a few simple corridors: short, and not through other rooms. */
function corridor(a: Opening, b: Opening, rooms: Laid[]): { points: Point[]; through: number; cost: number } {
  const off = (o: Opening): Point => [o.at[0] + o.out[0] * 1.6, o.at[1] + o.out[1] * 1.6];
  const p = off(a), q = off(b);
  const tries: Point[][] = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < 3.5 ? [[a.at, b.at]] : [
    [a.at, p, [q[0], p[1]], q, b.at], [a.at, p, [p[0], q[1]], q, b.at],
    [a.at, p, [(p[0] + q[0]) / 2, p[1]], [(p[0] + q[0]) / 2, q[1]], q, b.at], [a.at, p, [p[0], (p[1] + q[1]) / 2], [q[0], (p[1] + q[1]) / 2], q, b.at],
    [a.at, p, q, b.at],
  ];
  return tries.map((line) => {
    let length = 0, through = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const [x, y] = line[i], [u, v] = line[i + 1];
      const l = Math.hypot(u - x, v - y);
      length += l;
      for (let t = 0.4; t < l - 0.3; t += 0.5) if (rooms.some((r) => inside(r.plan, x + ((u - x) * t) / l, y + ((v - y) * t) / l))) through += 0.5;
    }
    return { points: straightened(line), through, cost: length + through * 12 };
  }).sort((x, y) => x.cost - y.cost)[0];
}

/** Without doubled points and points on a straight run. */
function straightened(line: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of line) {
    if (out.length && Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) < 0.25) continue;
    while (out.length > 1) {
      const [a, b] = out.slice(-2);
      const bend = Math.abs((b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0]));
      if (bend > 0.05 * Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(p[0] - b[0], p[1] - b[1])) break;
      out.pop();
    }
    out.push(p);
  }
  return out;
}

/** The two sides of a path `w` metres wide. */
function sides(line: Point[], w: number): [Point[], Point[]] {
  const normal = (p: Point, q: Point): Point => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
  };
  const moves = line.map((p, i) => {
    const a = normal(...((i ? [line[i - 1], p] : [p, line[1]]) as [Point, Point]));
    const b = i + 1 < line.length ? normal(p, line[i + 1]) : a;
    const k = w / 2 / Math.max(0.3, 1 + a[0] * b[0] + a[1] * b[1]);
    return [(a[0] + b[0]) * k, (a[1] + b[1]) * k];
  });
  return [line.map((p, i) => [p[0] + moves[i][0], p[1] + moves[i][1]]), line.map((p, i) => [p[0] - moves[i][0], p[1] - moves[i][1]])];
}

/** Repeatable scatter, so the model looks the same on every visit. */
function dice(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildMaquette(b: Building, spaceOf: (modelId: string) => Space, pois: Pois): Maquette {
  const rooms = b.instances.filter((i) => i.visible).map((i) => layRoom(i, spaceOf(i.modelId)));
  const onFloor = (id: string) => rooms.filter((r) => r.instance.floorId === id);
  const made: Maquette = { parts: [], shafts: [], rooms: [], paths: [], bounds: new Map(), shell: wearsSac(b) ? sacShell(b) : null };
  const shell = made.shell;
  const common = new Map(b.floors.map((f) => [f.id, { solid: new Mesh(), glass: new Mesh(), landings: [] as Point[] }]));

  // ---- corridors and shafts, from the configured connections only
  for (const c of b.connections) {
    const [from, to] = [c.from, c.to].map((e) => rooms.find((r) => r.instance.id === e.instanceId));
    const p = poiAt(b, pois, c.from), q = poiAt(b, pois, c.to);
    if (!from || !to || !p || !q) continue;
    const at = poiOnPlan(from.instance, spaceOf(from.instance.modelId), p), there = poiOnPlan(to.instance, spaceOf(to.instance.modelId), q);
    const floorId = from.instance.floorId;
    if (floorId !== to.instance.floorId) {
      shaft(c, elevationOf(b, floorId) < elevationOf(b, to.instance.floorId) ? [from, to, at] : [to, from, there]);
      continue;
    }
    const start = open(from, doorway(from, at));
    // the door nearest the POI, unless that is round the back of the room
    const ways = [doorway(to, there), doorway(to, start.at)].map((door) => ({ door, way: corridor(start, door, onFloor(floorId)) }));
    const best = ways[0].way.through < 1 ? ways[0] : ways.sort((x, y) => x.way.cost - y.way.cost)[0];
    const end = open(to, best.door);
    made.paths.push({ floorId, points: end === best.door ? best.way.points : corridor(start, end, onFloor(floorId)).points });
  }

  function shaft(c: Connection, [low, high, at]: [Laid, Laid, Point]) {
    // just outside the lower room's wall, so nothing is in its way up
    const door = open(low, doorway(low, at));
    const [x, z]: Point = shell ? shell.core : [door.at[0] + door.out[0] * 1.5, door.at[1] + door.out[1] * 1.5];
    const turned = shell ? 0 : Math.atan2(door.out[1], door.out[0]) + Math.PI / 2;
    const first = { low: !common.get(low.instance.floorId)!.landings.length, high: !common.get(high.instance.floorId)!.landings.length };
    const solid = new Mesh(), glass = new Mesh();
    const posts = (m: Mesh, h: number) => {
      for (const u of [-1, 1]) for (const v of [-1, 1]) m.box(u * 1.1, 0, v * 1.1, 0.14, h, 0.14, 0x59616d);
    };
    solid.at(x, 0, z, turned, () => {
      posts(solid, 1);
      if (c.type === 'stairs') for (let i = 0; i < 26; i++) solid.at(0, i / 26, 0, (i / 26) * Math.PI * 4, () => solid.box(0.55, 0, 0, 0.95, 0.012, 0.44, 0xe3ddd2));
    });
    glass.at(x, 0, z, turned, () => glass.box(0, 0, 0, 2.2, 1, 2.2, GLASS));
    const lower = common.get(low.instance.floorId)!, upper = common.get(high.instance.floorId)!;
    made.shafts.push({ from: low.instance.floorId, to: high.instance.floorId, solid, glass });
    if (first.low) lower.solid.at(x, 0, z, turned, () => {
      lower.solid.box(0, -0.32, 0, 2.6, 0.34, 2.6, 0xd8dade);
      if (c.type === 'stairs') return;
      // the car, waiting with its light on
      lower.solid.box(0, 0.05, 0, 1.8, 0.08, 1.8, 0x3a4048);
      for (const s of [-1, 1]) lower.solid.box(s * 0.88, 0.05, 0, 0.06, 2.1, 1.8, 0xd9a24f);
      lower.solid.box(0, 2.15, 0, 1.8, 0.08, 1.8, 0xffd08a, 'glow');
    });
    if (first.high) upper.solid.at(x, 0, z, turned, () => {
      posts(upper.solid, 2.4);
      upper.solid.box(0, 2.4, 0, 2.5, 0.14, 2.5, 0x59616d);
      upper.solid.box(0, 0.02, 0, 2.1, 0.03, 2.1, 0xffd08a, 'glow');
    });
    if (first.high) upper.glass.at(x, 0, z, turned, () => upper.glass.box(0, 0, 0, 2.2, 2.4, 2.2, GLASS));
    lower.landings.push([x, z]);
    upper.landings.push([x, z]);
    if (shell) {
      // one lift serves every floor: walk to it from the door
      const d = Math.hypot(door.at[0] - x, door.at[1] - z) || 1;
      made.paths.push({ floorId: low.instance.floorId, points: corridor(door, { edge: -1, along: 0, at: [x, z], out: [(door.at[0] - x) / d, (door.at[1] - z) / d] }, onFloor(low.instance.floorId)).points });
    }
    if (onFloor(high.instance.floorId).some((r) => inside(r.plan, x, z))) return;
    const end = open(high, doorway(high, [x, z]));
    const l = Math.hypot(end.at[0] - x, end.at[1] - z) || 1;
    const out: Point = [(end.at[0] - x) / l, (end.at[1] - z) / l];
    made.paths.push({ floorId: high.instance.floorId, points: corridor({ edge: -1, along: 0, at: [x, z], out }, end, onFloor(high.instance.floorId)).points });
  }

  if (shell) {
    // lifts to several floors share one shaft: the longest
    const height = (s: Shaft) => b.floors.findIndex((f) => f.id === s.to);
    made.shafts = made.shafts.sort((a, c) => height(c) - height(a)).slice(0, 1);
  }
  for (const room of rooms) furnish(room);

  function furnish(room: Laid) {
    const { instance: i, poly, plan, style, kinds } = room;
    const random = dice(i.id + i.name);
    const solid = new Mesh();
    const items: Point[][] = [];
    const taken: { x: number; z: number; w: number; d: number }[] = [];
    const area = areaOf(poly);
    const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const outer = grow(plan, THICK);
    solid.prism(outer, -0.3, 0, 0xcfc9bd, 'plain', { color: style.floor, material: style.material });

    const put = ([x, z]: Point, angle: number, draw: () => void) => {
      const [px, pz] = room.toPlan([x, z]);
      solid.at(px, 0, pz, room.angle + angle, draw);
    };
    const footprint = (w: number, d: number, at: (p: Point) => Point) => items.push(([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as Point[]).map((p) => room.toPlan(at(p))));
    const doors = room.openings.map((o) => room.fromPlan(o.at));
    // keep the way in clear
    for (const [x, z] of doors) taken.push({ x, z, w: 2.6, d: 2.6 });

    const fits = (x: number, z: number, w: number, d: number, margin: number) => {
      const a = w / 2 + margin, c = d / 2 + margin;
      for (const [u, v] of [[-a, -c], [0, -c], [a, -c], [a, 0], [a, c], [0, c], [-a, c], [-a, 0]]) if (!inside(poly, x + u, z + v)) return false;
      // a corner of the room may poke in between
      if (poly.some(([u, v]) => Math.abs(u - x) < a && Math.abs(v - z) < c)) return false;
      return !taken.some((t) => Math.abs(t.x - x) < (t.w + w) / 2 + 0.25 && Math.abs(t.z - z) < (t.d + d) / 2 + 0.25);
    };
    const size = (p: F.Piece, quarter: number) => (quarter % 2 ? [p.d, p.w] : [p.w, p.d]);
    const stand = (piece: F.Piece, x: number, z: number, quarter: number) => {
      const [w, d] = size(piece, quarter);
      taken.push({ x, z, w, d });
      put([x, z], (quarter * Math.PI) / 2, () => solid.at(0, 0.02, 0, 0, () => piece.draw(solid)));
      if (piece.w > 0.7) footprint(w, d, ([u, v]) => [x + u, z + v]);
    };
    /** Quarter turns that put the back of a piece to the nearest wall. */
    const facing = (x: number, z: number) => {
      const { at } = nearestOn(poly, [x, z]);
      const dx = x - at[0], dz = z - at[1];
      return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 3 : 1) : dz > 0 ? 0 : 2;
    };
    /** As close to a spot as there is room, against a wall for what belongs there. */
    const near = (piece: F.Piece, [cx, cz]: Point, reach = 6) => {
      for (let r = 0; r <= reach; r += 0.35) {
        let best: { x: number; z: number; q: number; wall: number } | null = null;
        for (let k = 0, n = Math.max(1, Math.round(r * 8)); k < n; k++) {
          const x = cx + r * Math.cos((k / n) * Math.PI * 2), z = cz + r * Math.sin((k / n) * Math.PI * 2);
          if (!inside(poly, x, z)) continue;
          const q = facing(x, z);
          const [w, d] = size(piece, q);
          if (!fits(x, z, w, d, piece.wall ? 0.1 : 0.25)) continue;
          const wall = nearestOn(poly, [x, z]).d;
          if (!best || (piece.wall && wall < best.wall)) best = { x, z, q, wall };
        }
        if (best && (!piece.wall || best.wall < piece.d / 2 + 0.5 || r > 3)) return stand(piece, best.x, best.z, best.q);
      }
    };

    const own = pois(i.modelId).map((p) => ({
      id: p.id, name: p.name, at: room.fromPlan(poiOnPlan(i, spaceOf(i.modelId), p)),
      kinds: conceptsIn(`${p.name} ${/^(other|scan)$/i.test(p.category) ? '' : p.category}`, true),
    }));
    const joined = new Set(b.connections.flatMap((c) => [c.from, c.to]).filter((e) => e.instanceId === i.id).map((e) => e.poiId));
    if (room.hall) seating();
    else {
      for (const p of own) {
        const piece = pieceFor(p);
        if (piece) near(piece, p.at, piece.w < 0.7 ? 3 : 6);
      }
      fill();
    }
    walls();

    function pieceFor(p: (typeof own)[number]): F.Piece | null {
      const has = (...k: string[]) => k.some((v) => p.kinds.has(v));
      if (has('reception')) return F.reception(style.accent);
      // a joined door has its own frame and corridor
      if (joined.has(p.id) || has('lobby', 'auditorium', 'seating')) return null;
      if (has('exit')) return F.plant();
      if (has('washroom', 'gents', 'ladies')) return F.washroom(has('access') ? 0x3fa56b : has('ladies') ? 0xd9679b : 0x3f7fd0);
      if (has('vertical')) return F.lift;
      if (/robot/i.test(p.name)) return F.robotArm;
      if (/drone/i.test(p.name)) return F.drone;
      if (has('meeting')) return F.meeting(style.accent);
      if (has('class', 'seminar')) return F.classroom(0x5c78b5);
      if (has('office')) return F.office(0x6a6fb0);
      if (has('food')) return F.vending;
      if (has('lab')) return F.bench(style.accent);
      if (has('rest')) return F.sofa(0x5f7f9e);
      return F.cabinet(style.accent);
    }

    /** What such a room usually has, where there is still space. */
    function fill() {
      const grid = (piece: F.Piece, most: number, gapX: number, gapZ: number, quarter = 0) => {
        const [w, d] = size(piece, quarter);
        let n = 0;
        for (let z = z0 + d / 2 + 0.8; z < z1 - d / 2 && n < most; z += d + gapZ) {
          for (let x = x0 + w / 2 + 0.8; x < x1 - w / 2 && n < most; x += w + gapX) {
            if (!fits(x, z, w, d, 0.55)) continue;
            stand(piece, x, z, quarter);
            n++;
          }
        }
      };
      const along = (piece: F.Piece, most: number) => {
        const spots: Point[] = [];
        poly.forEach(([ax, az], e) => {
          const [bx, bz] = poly[(e + 1) % poly.length];
          const l = Math.hypot(bx - ax, bz - az), back = piece.d / 2 + 0.16;
          for (let t = piece.w / 2 + 0.4; t < l - piece.w / 2 - 0.3; t += piece.w + 0.5) spots.push([ax + ((bx - ax) * t - (bz - az) * back) / l, az + ((bz - az) * t + (bx - ax) * back) / l]);
        });
        const start = random();
        for (let k = 0, n = 0; k < spots.length && n < most; k++) {
          const [x, z] = spots[Math.floor((k * 0.618034 + start) * spots.length) % spots.length];
          const q = facing(x, z);
          const [w, d] = size(piece, q);
          if (!fits(x, z, w, d, 0.1)) continue;
          stand(piece, x, z, q);
          n++;
        }
      };
      const has = (...k: string[]) => k.some((v) => kinds.has(v));
      if (has('rest')) {
        along(F.tv, 1);
        along(F.shelf, 2);
        grid(F.lounge(0x5f7f9e, 0xe9dfcd), Math.ceil(area / 30), 0.8, 0.8);
        grid(F.cafe(0xd9733f), 2, 0.6, 0.6);
      } else if (has('lab')) {
        grid(F.bench(style.accent), Math.round(area / 24), 1.3, 1.4, x1 - x0 > z1 - z0 ? 1 : 0);
        along(F.shelf, 4);
      } else if (has('reception')) {
        grid(F.lounge(0x2f86a8, 0xd7e3e6), Math.round(area / 70), 1.6, 1.6);
        along(F.sofa(0x2f86a8), 2);
      } else if (has('lobby')) {
        grid(F.planter, Math.round(area / 70), 3, 4);
        grid(F.settee(style.accent), Math.round(area / 45), 2.4, 3);
        along(F.sofa(0xa98259), 3);
      } else if (has('food')) grid(F.cafe(style.accent), Math.round(area / 7), 0.7, 0.7);
      else if (has('meeting')) grid(F.meeting(style.accent), Math.round(area / 18), 0.8, 0.8);
      else if (has('office')) grid(F.office(style.accent), Math.round(area / 14), 1.1, 1.1);
      else if (has('class')) grid(F.classroom(style.accent), Math.round(area / 26), 0.4, 0.4);
      else {
        grid(F.settee(style.accent), Math.round(area / 40), 2.4, 2.4);
        along(F.cabinet(style.accent), 1);
      }
      along(F.plant(), Math.min(8, Math.round(area / 20)));
      const shirts = [0xe07a5f, 0x3d7ea6, 0xf2cc8f, 0x81b29a, 0xf4f1de, 0x8d6a9f];
      const people = Math.min(7, Math.round(area / 32));
      for (let k = 0, n = 0; k < 60 && n < people; k++) {
        const x = x0 + random() * (x1 - x0), z = z0 + random() * (z1 - z0);
        if (!fits(x, z, 0.5, 0.5, 0.3)) continue;
        stand(F.person(shirts[(n + Math.floor(random() * 6)) % 6]), x, z, 0);
        n++;
      }
    }

    /** A stage at one end and rising rows of seats facing it. */
    function seating() {
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      /** How wide the last quarter of the hall is. Ends: 0 is -x, 1 is +x, 2 is -z, 3 is +z. */
      const span = (end: number) => {
        const upright = end > 1;
        const [a, c] = upright ? [z0, z1] : [x0, x1], [u0, u1] = upright ? [x0, x1] : [z0, z1];
        let most = 0;
        for (let t = 0; t <= 4; t++) {
          const v = end % 2 ? c - ((c - a) * t) / 16 : a + ((c - a) * t) / 16;
          let n = 0;
          for (let u = u0; u < u1; u += 0.25) if (upright ? inside(poly, u, v) : inside(poly, v, u)) n += 0.25;
          most = Math.max(most, n);
        }
        return most;
      };
      const stage = own.filter((p) => /\bstage\b/i.test(p.name) && !/view|seat/i.test(p.name));
      let end: number;
      if (stage.length) {
        const mx = stage.reduce((n, p) => n + p.at[0], 0) / stage.length - cx, mz = stage.reduce((n, p) => n + p.at[1], 0) / stage.length - cz;
        end = Math.abs(mx) / (x1 - x0) > Math.abs(mz) / (z1 - z0) ? (mx < 0 ? 0 : 1) : mz < 0 ? 2 : 3;
      } else {
        // a fan narrows towards its stage
        const ratio = (e: number) => span(e ^ 1) / Math.max(0.5, span(e));
        end = [0, 1, 2, 3].sort((a, c) => ratio(c) - ratio(a))[0];
      }
      const fan = span(end ^ 1) > span(end) * 1.4;
      const length = end > 1 ? z1 - z0 : x1 - x0;
      const turned = ([3, 1, 0, 2][end] * Math.PI) / 2;
      let mid = end > 1 ? cx : cz;
      /** u runs across the hall, v away from the stage. */
      const spot = (u: number, v: number): Point => (end === 0 ? [x0 + v, mid - u] : end === 1 ? [x1 - v, mid + u] : end === 2 ? [mid + u, z0 + v] : [mid - u, z1 - v]);
      const widthAt = (v: number): [number, number] => {
        let a = 0, c = 0;
        for (let u = -40; u <= 40; u += 0.2) if (inside(poly, ...spot(u, v))) [a, c] = [Math.min(a, u), Math.max(c, u)];
        return [a, c];
      };
      const deep = Math.min(5, Math.max(2.4, length * 0.2));
      const first = widthAt(deep * 0.6);
      mid += (end === 0 || end === 3 ? -1 : 1) * ((first[0] + first[1]) / 2);
      const [sa, sb] = widthAt(0.45);
      const wide = Math.max(3, Math.min(sb, -sa) * 2 - 0.8);
      put(spot(0, deep / 2 + 0.25), turned, () => {
        solid.box(0, 0, 0, wide, 0.5, deep, 0xb37f4e, 'wood');
        solid.box(0, 0, deep / 2 + 0.2, wide * 0.5, 0.25, 0.42, 0x9a6c42, 'wood');
        solid.box(0, 0.9, -deep / 2 + 0.2, wide * 0.6, 2, 0.1, 0x23272e);
        solid.box(0, 0.98, -deep / 2 + 0.27, wide * 0.6 - 0.16, 1.84, 0.04, 0x7db8ee, 'screen');
        for (const s of [-1, 1]) solid.box(s * wide * 0.4, 0.5, -deep / 2 + 0.3, wide * 0.1, 2.3, 0.22, style.accent, 'plain', 0.04);
        solid.at(wide * 0.3, 0.5, deep * 0.15, 0, () => F.podium(solid));
        solid.at(wide * 0.3, 0.5, -deep * 0.1, 0, () => F.person(0x3d7ea6).draw(solid));
      });
      footprint(wide, deep, ([u, v]) => spot(u, v + deep / 2 + 0.25));

      const PITCH = 1.02, SEAT = 0.6, BACK = 5;
      const start = deep + 1.9;
      const third = (widthAt(length * 0.6)[1] - widthAt(length * 0.6)[0]) / 6;
      for (let r = 0; start + r * PITCH < length - 0.6; r++) {
        const v = start + r * PITCH, rise = Math.min(1.7, r * 0.13);
        // in a fan, each row is an arc round a point behind the stage
        const radius = v + BACK, step = fan ? SEAT / radius : SEAT;
        const n = Math.floor((fan ? Math.PI * 0.36 : 30) / step);
        const row: Point[] = [];
        for (let k = -n; k <= n; k++) {
          const a = k * step;
          const place = fan ? spot(radius * Math.sin(a), radius * Math.cos(a) - BACK) : spot(a, v);
          if (!inside(poly, ...place) || nearestOn(poly, place).d < 0.9 || doors.some((d) => Math.hypot(d[0] - place[0], d[1] - place[1]) < 2)) continue;
          row.push(place);
          const aisle = fan ? Math.abs(Math.abs(a) - 0.3) < step / 2 : Math.abs(Math.abs(a) - third) < SEAT / 2;
          put(place, turned + Math.PI - (fan ? a : 0), () => {
            if (rise) solid.box(0, 0, 0, SEAT + 0.07, rise, PITCH + 0.03, 0x7c756c, 'carpet');
            if (aisle) solid.box(0, rise, 0.46, SEAT * 0.8, 0.03, 0.05, 0xffc46b, 'glow');
            else solid.at(0, rise, 0, 0, () => F.seat(solid, style.accent));
          });
        }
        // on the map, a row is a thin band
        if (row.length > 2) {
          const line = row.filter((_, k) => k % 4 === 0 || k === row.length - 1);
          if (line.length > 1) {
            const [p, q] = sides(line, 0.5);
            items.push([...p, ...q.reverse()].map(room.toPlan));
          }
        }
      }
    }

    /** Cut-away walls with their doorways left open. */
    function walls() {
      plan.forEach((a, e) => {
        const next = (e + 1) % plan.length;
        const c = plan[next];
        const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
        const u: Point = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
        const at = (t: number, o: number): Point => [a[0] + u[0] * t + u[1] * o, a[1] + u[1] * t - u[0] * o];
        let from = 0;
        for (const g of [...room.openings.filter((o) => o.edge === e).sort((p, q) => p.along - q.along), null]) {
          const to = g ? g.along - DOOR / 2 : l;
          if (to - from > 0.05) {
            const corners = [from ? at(from, 0) : a, g ? at(to, 0) : c, g ? at(to, THICK) : outer[next], from ? at(from, THICK) : outer[e]];
            solid.prism(corners, 0, WALL_HEIGHT, WALL, 'plain', { color: CAP, material: 'cap' });
          }
          if (!g) break;
          from = g.along + DOOR / 2;
          // a frame that can be spotted from above
          const [x, z] = at(g.along, THICK / 2);
          solid.at(x, 0, z, Math.atan2(u[1], u[0]), () => {
            for (const s of [-1, 1]) solid.box(s * (DOOR / 2 + 0.02), 0, 0, 0.14, 2.25, THICK + 0.12, 0xf0932b);
            solid.box(0, 2.25, 0, DOOR + 0.18, 0.14, THICK + 0.12, 0xf0932b);
          });
        }
      });
    }
    made.parts.push({ floorId: i.floorId, instanceId: i.id, glass: false, mesh: solid });
    made.rooms.push({ instanceId: i.id, floorId: i.floorId, poly: plan, color: `#${style.accent.toString(16).padStart(6, '0')}`, items });
  }

  // ---- each floor's ground, corridors and garden
  b.floors.forEach((f, level) => {
    const { solid, glass, landings } = common.get(f.id)!;
    const list = onFloor(f.id);
    // Touching doorways can collapse to one point. Keep the logical link,
    // but there is no corridor segment to extrude between those rooms.
    const paths = made.paths.filter((p) => p.floorId === f.id && p.points.length >= 2).map((p) => p.points);
    const all = [...list.flatMap((r) => r.plan), ...paths.flat(), ...landings.flatMap(([x, z]): Point[] => [[x - 1.5, z - 1.5], [x + 1.5, z + 1.5]])];
    if (!all.length) all.push([-8, -6], [8, 6]);
    const pad = level ? 2 : 6;
    const x0 = Math.min(...all.map((p) => p[0])) - pad, z0 = Math.min(...all.map((p) => p[1])) - pad;
    const x1 = Math.max(...all.map((p) => p[0])) + pad, z1 = Math.max(...all.map((p) => p[1])) + pad;
    made.bounds.set(f.id, shell ? roomy(shell.box) : { x0, z0, x1, z1 });
    const plate = rounded(x0, z0, x1, z1, level ? 1.2 : 4);

    paths.forEach((points, k) => {
      const [p, q] = sides(points, DOOR + 0.4), [pi, qi] = sides(points, DOOR + 0.28);
      solid.prism([...p, ...q.slice().reverse()], -0.3, 0.012 + k * 0.005, 0xd9d3c7, 'plain', { color: 0xcfc7b8, material: 'tile' });
      for (const [line, inner] of [[p, pi], [q, qi]]) for (let k = 0; k + 1 < line.length; k++) glass.prism([line[k], line[k + 1], inner[k + 1], inner[k]], 0, 1.1, GLASS);
    });
    if (shell) indoors(list, paths, landings, solid);
    else if (level) {
      // only as much slab as the rooms need, to see the floor below past it
      for (const r of list) {
        const edge = grow(r.plan, 1.5), under = grow(r.plan, 1.25), rail = grow(r.plan, 1.4), inner = grow(r.plan, 1.34);
        solid.loft([{ poly: under, y: -0.62 }, { poly: edge, y: -0.45 }, { poly: edge, y: -0.12 }], 0xb9b3a8, 'plain', { color: 0xc9c4ba, material: 'paving' });
        edge.forEach((_, k) => {
          const j = (k + 1) % edge.length;
          // no rail across the way in
          if (paths.some((p) => p.some((v, n) => n && crossing(p[n - 1], v, rail[k], rail[j])))) return;
          glass.prism([rail[k], rail[j], inner[j], inner[k]], -0.12, 0.85, GLASS);
        });
      }
      for (const [x, z] of landings) solid.box(x, -0.5, z, 3.2, 0.48, 3.2, 0xc9c4ba);
    } else {
      solid.loft([{ poly: grow(plate, -0.6), y: -1.7 }, { poly: plate, y: -1.3 }, { poly: plate, y: -0.32 }], 0x8b735b, 'plain', { color: 0x7fa064, material: 'grass' });
      list.forEach((r, k) => solid.prism(grow(r.plan, 1.1), -0.32, -0.16 + k * 0.004, 0xcac4b8, 'plain', { color: 0xbdb6a8, material: 'paving' }));
      garden(plate, list, paths, landings, { x0, z0, x1, z1 }, solid);
    }
    made.parts.push({ floorId: f.id, instanceId: null, glass: false, mesh: solid }, { floorId: f.id, instanceId: null, glass: true, mesh: glass });
  });

  if (shell) {
    for (const l of shell.levels) if (!made.bounds.has(l.id)) made.bounds.set(l.id, roomy(shell.box));
    made.parts.push(...sacParts(shell));
  }

  /** Seats, plants and people in the halls around the rooms. */
  function indoors(list: Laid[], paths: Point[][], landings: Point[], solid: Mesh) {
    const { x0, z0, x1, z1 } = shell!.box;
    const random = dice(b.id + list.length);
    const placed: [number, number, number][] = [];
    const groups = [F.lounge(0xd9733f, 0xe9dfcd), F.cafe(0x2f86a8), F.meeting(0xc98a3a), F.lounge(0x3f9d86, 0xd7e3e6), F.cafe(0xd9733f)];
    for (let k = 0; k < 1400 && placed.length < 64; k++) {
      // a few larger groups first, then single things in between
      const piece = placed.length < 14 ? groups[placed.length % 5] : [F.settee(0xd9733f), F.plant(1.6), F.person(0x3d7ea6), F.planter, F.person(0xe07a5f), F.plant(1.4), F.person(0x81b29a)][placed.length % 7];
      const size = Math.max(piece.w, piece.d) / 2 + 0.6;
      const at: Point = [x0 + 2.6 + random() * (x1 - x0 - 5.2), z0 + 2.6 + random() * (z1 - z0 - 6)];
      const busy = list.some((r) => inside(r.plan, ...at) || nearestOn(r.plan, at).d < size + 0.9)
        || paths.some((p) => nearestOn([...p, ...p.slice(1, -1).reverse()], at).d < size + 1.6)
        || landings.some((l) => Math.hypot(l[0] - at[0], l[1] - at[1]) < size + 2.4)
        || placed.some((g) => Math.hypot(g[0] - at[0], g[1] - at[1]) < size + g[2]);
      if (busy) continue;
      placed.push([...at, size]);
      solid.at(at[0], -0.15, at[1], placed.length % 2 ? 0 : Math.PI / 2, () => piece.draw(solid));
    }
  }

  /** Trees and shrubs where nothing is built. */
  function garden(plate: Point[], list: Laid[], paths: Point[][], landings: Point[], { x0, z0, x1, z1 }: Bounds, solid: Mesh) {
    const random = dice(b.id);
    const lawn = grow(plate, -1.6);
    const grown: Point[] = [];
    const most = Math.min(90, ((x1 - x0) * (z1 - z0)) / 45);
    for (let k = 0; k < 900 && grown.length < most; k++) {
      const at: Point = [x0 + random() * (x1 - x0), z0 + random() * (z1 - z0)];
      const size = 0.75 + random() * 0.75, room = 1.5 + size;
      const busy = !inside(lawn, ...at)
        || list.some((r) => inside(r.plan, ...at) || nearestOn(r.plan, at).d < room)
        || paths.some((p) => nearestOn([...p, ...p.slice(1, -1).reverse()], at).d < room + 1)
        || landings.some((l) => Math.hypot(l[0] - at[0], l[1] - at[1]) < room + 1.5)
        || grown.some((g) => Math.hypot(g[0] - at[0], g[1] - at[1]) < 2.9);
      if (busy) continue;
      grown.push(at);
      solid.at(at[0], -0.32, at[1], random() * 6, () => (random() < 0.22 ? solid.ball(0, 0, 0, 0.6 * size, 0x6b9a57, 0.8, 8) : F.tree(solid, size, Math.floor(random() * 4))));
    }
  }
  return made;
}

const roomy = (b: Bounds): Bounds => ({ x0: b.x0 - 12, z0: b.z0 - 4, x1: b.x1 + 5, z1: b.z1 + 5 });

const crossing = (a: Point, b: Point, c: Point, d: Point) => {
  const side = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
};

function rounded(x0: number, z0: number, x1: number, z1: number, r: number): Point[] {
  return ([[x1 - r, z1 - r], [x0 + r, z1 - r], [x0 + r, z0 + r], [x1 - r, z0 + r]] as Point[]).flatMap(([cx, cz], q) =>
    Array.from({ length: 7 }, (_, k): Point => {
      const a = ((q * 90 + k * 15) * Math.PI) / 180;
      return [cx + r * Math.cos(a), cz + r * Math.sin(a)];
    }));
}

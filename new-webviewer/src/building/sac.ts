/**
 * The New SAC: the outside of IIT Bombay's New Student Activity Centre, modelled by hand from the
 * architect's published views (Somaya Sampat). The front and right side follow those views; the
 * back, the grounds and the insides of the top three floors are our own design.
 *
 * It is drawn larger than life, so that scanned rooms at their real size fit on its floors.
 */
import * as F from './furniture';
import { Mesh, ring, type Color, type Material } from './mesh';
import type { Building, Point } from './model';
import type { Bounds, Part } from './maquette';

export interface Level {
  id: string;
  name: string;
  /** 0 is the entrance floor. */
  index: number;
  /** What is here; only for floors without scanned rooms. */
  note: string | null;
}

export interface Spot {
  id: string;
  text: string;
  note: string;
  at: [number, number, number];
  yaw: number;
}

export interface Shell {
  levels: Level[];
  box: Bounds;
  /** Height of one storey when closed, and what is added to it when fully apart. */
  storey: number;
  gap: number;
  /** Height of the street below the entrance floor. */
  street: number;
  /** Where the lift runs, on the plan. */
  core: Point;
  spots: Spot[];
  site: Bounds;
}

/** Does this building wear the New SAC? Said in the building, else told by its name. */
export const wearsSac = (b: Pick<Building, 'name' | 'shell'>) => (b.shell ? b.shell === 'new-sac' : /\bnew sac\b/i.test(b.name));

const X0 = -17, X1 = 48, Z0 = -21, Z1 = 15;
const H = 8, STREET = -4;
/** The dark strip with the stair landings takes the first metres of the front. */
const MAIN = -10.5;
const WALL = 0xc6b8a9, SHADE = 0x8d8278, DARK = 0x5d5853, ORANGE = 0xe2793a, GLASS = 0x2c3742, FRAME = 0x24272b, PAVE = 0xc9c3b8;
const TOP = 7;

const EXTRA: [string, string, string][] = [
  ['sac-4', 'Fourth Floor', 'Music and dance: a mirrored dance studio, a band room and practice rooms.'],
  ['sac-5', 'Fifth Floor', 'Clubs and makers: club rooms, a shared workshop and places to meet.'],
  ['sac-6', 'Sixth Floor', 'Indoor games: table tennis, a badminton court and board games.'],
];

export function sacShell(b: Building): Shell {
  const levels: Level[] = b.floors.slice(0, TOP).map((f, index) => ({ id: f.id, name: f.name, index, note: b.instances.some((i) => i.visible && i.floorId === f.id) ? null : 'Nothing has been placed here yet.' }));
  for (let index = levels.length; index < TOP; index++) {
    const [id, name, note] = EXTRA[index - 4] ?? [`sac-${index}`, `Level ${index}`, 'An open floor, ready for new rooms.'];
    levels.push({ id, name, index, note });
  }
  return {
    levels, box: { x0: X0, z0: Z0, x1: X1, z1: Z1 }, storey: H, gap: 13, street: STREET, core: [-12.6, -15.6],
    site: { x0: -78, z0: -104, x1: 138, z1: 72 },
    spots: [
      { id: 'stair', text: 'Spiral staircase', note: 'An orange ribbon of stairs winds up the outside, with a landing on every floor.', at: [X0 - 4.5, 6.4 * H, Z1 - 4], yaw: -18 },
      { id: 'cube', text: 'The orange cube', note: 'It steps out from the building and wraps its corner. Round windows look out from the top.', at: [34, 2.35 * H, Z1 + 3], yaw: 34 },
      { id: 'entrance', text: 'Main entrance', note: 'A ramp and wide steps rise from the road to the glass front. Reception is right inside.', at: [-4, 1.2, Z1 + 3], yaw: 6 },
    ],
  };
}

/** A window in a wall: its middle and width along the wall, in metres. */
type Window = [at: number, width: number];

/** One storey of wall, seen from outside: x runs to the right, the face is at z = 0. */
interface Panel {
  width: number;
  windows?: Window[];
  /** Bottom and top of the windows. */
  sill?: number;
  head?: number;
  color?: Color;
  deep?: number;
  from?: number;
  to?: number;
}

const bar = (m: Mesh, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: Color, material: Material = 'plain') => {
  if (x1 - x0 > 0.01 && y1 - y0 > 0.01) m.box((x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, color, material);
};

/** Dark glass with thin frames, its face at `z`. */
function glazing(m: Mesh, x0: number, x1: number, y0: number, y1: number, z: number, pane = 1.7, rows: number[] = []) {
  bar(m, x0, x1, y0, y1, z - 0.15, z, GLASS, 'window');
  const n = Math.max(1, Math.round((x1 - x0) / pane));
  for (let i = 0; i <= n; i++) bar(m, x0 + ((x1 - x0) * i) / n - 0.07, x0 + ((x1 - x0) * i) / n + 0.07, y0, y1, z - 0.1, z + 0.12, FRAME);
  for (const y of [y0, ...rows, y1 - 0.14]) bar(m, x0, x1, y, y + 0.14, z - 0.1, z + 0.12, FRAME);
}

function panel(m: Mesh, { width, windows = [], sill = 1.7, head = 6.4, color = WALL, deep = 1.1, from = 0, to = H }: Panel) {
  let x = 0;
  for (const [at, w] of [...windows].sort((a, b) => a[0] - b[0])) {
    const a = at - w / 2, c = at + w / 2;
    bar(m, x, a, from, to, -deep, 0, color, 'stucco');
    bar(m, a, c, from, sill, -deep, 0, color, 'stucco');
    bar(m, a, c, head, to, -deep, 0, color, 'stucco');
    glazing(m, a, c, sill, head, -deep + 0.25, 1.8, [sill + 1.1]);
    x = c;
  }
  bar(m, x, width, from, to, -deep, 0, color, 'stucco');
}

type Side = 'front' | 'right' | 'back' | 'left';
/** Stand in front of one side of a box: x to the right, z towards the viewer. */
const facing = (m: Mesh, side: Side, b: Bounds, draw: (width: number) => void) => {
  const [x, z, quarter, width] = ({
    front: [b.x0, b.z1, 0, b.x1 - b.x0], right: [b.x1, b.z1, 3, b.z1 - b.z0], back: [b.x1, b.z0, 2, b.x1 - b.x0], left: [b.x0, b.z0, 1, b.z1 - b.z0],
  } as Record<Side, [number, number, number, number]>)[side];
  m.at(x, 0, z, (quarter * Math.PI) / 2, () => draw(width));
};

const N = 2, W = 3.5;
/** Narrow and wide windows of the front, as shares of its width, from the ground up. */
const FRONT: Record<number, [number, number][]> = {
  0: [[0.29, W], [0.39, N], [0.475, N]],
  1: [[0.28, N], [0.375, W], [0.475, N]],
  2: [[0.285, W], [0.385, W], [0.475, N]],
  4: [[0.05, W], [0.17, W], [0.295, N], [0.365, N], [0.46, W], [0.61, W], [0.705, N], [0.775, N], [0.865, N], [0.94, W]],
  5: [[0.035, N], [0.115, W], [0.215, N], [0.3, N], [0.37, N], [0.47, W], [0.575, N], [0.69, W], [0.85, N], [0.93, W]],
  6: [[0.05, W], [0.17, W], [0.295, N], [0.375, W], [0.485, N], [0.59, N], [0.665, N], [0.75, W], [0.865, N], [0.945, W]],
};
const SIDE: Record<number, [number, number][]> = {
  4: [[0.17, W], [0.46, N], [0.8, W]], 5: [[0.15, N], [0.48, W], [0.82, N]], 6: [[0.17, W], [0.46, N], [0.8, W]],
};
const even = (width: number, n: number, w: number): Window[] => Array.from({ length: n }, (_, i) => [((i + 0.5) * width) / n, w]);

/** The main body of each storey: three floors below, a set-back one, three jutting out on top. */
const bodyOf = (level: number): Bounds => {
  const out = level === 3 ? -1.6 : level > 3 ? 1.1 : 0;
  return { x0: MAIN, z0: Z0 + 9, x1: X1 + out, z1: Z1 + out };
};
/** The orange cube, proud of the front and right. */
const CUBE: Bounds = { x0: 21, z0: Z0 + 13, x1: X1 + 2.4, z1: Z1 + 2.4 };
const ATRIUM = 13;

function skin(level: number, side: Side): Mesh {
  const m = new Mesh();
  const b = bodyOf(level);
  const cube = level < 3;
  const color = level === 3 ? SHADE : WALL;
  if (side === 'front') {
    facing(m, 'front', { ...b, x1: cube ? CUBE.x0 + 0.4 : b.x1 }, (width) => {
      const full = b.x1 - b.x0;
      if (level > 3) return panel(m, { width, windows: FRONT[level].map(([p, w]) => [p * full, w]) });
      // the glass of the entrance hall: two storeys in one, then one each
      m.at(0, 0, 0, 0, () => {
        const top = level === 0 ? H : level === 3 ? H - 0.5 : H - 1.3;
        const low = level === 0 ? 0 : level === 1 ? 0 : 0.9;
        bar(m, 0, 0.9, 0, H, -1.1, 0, color, 'stucco');
        bar(m, 0.9, ATRIUM, top, H, -1.1, 0, color, 'stucco');
        bar(m, 0.9, ATRIUM, 0, low, -1.1, 0, color, 'stucco');
        glazing(m, 0.9, ATRIUM, low, top, -1.4, 1.35, level === 0 ? [3.2, 5.4] : [low + (top - low) * 0.35, low + (top - low) * 0.68]);
        // doors
        if (level === 0) for (const x of [5.4, 7.2, 9]) bar(m, x - 0.8, x + 0.8, 0.1, 3, -1.3, -1.15, 0x8fb7c9, 'window');
      });
      m.at(ATRIUM, 0, 0, 0, () => panel(m, { width: width - ATRIUM, color, windows: (FRONT[level] ?? []).map(([p, w]) => [p * full - ATRIUM, w]) }));
    });
    // the set-back strip of the stair landings
    facing(m, 'front', { x0: X0, z0: Z0, x1: MAIN, z1: Z1 - 2.4 }, (width) => panel(m, { width, color: DARK, windows: [[width * 0.5, 2.3]], sill: 1.5, head: 6.8, deep: 1 }));
    facing(m, 'left', { x0: MAIN, z0: Z1 - 3.4, x1: MAIN + 1, z1: b.z1 }, (width) => panel(m, { width, color, deep: 1 }));
  }
  if (side === 'right') {
    facing(m, 'right', { ...b, z1: cube ? CUBE.z0 + 0.4 : b.z1 }, (width) => {
      const windows: Window[] = level > 3 ? SIDE[level].map(([p, w]) => [p * width, w]) : [];
      panel(m, { width, color, windows });
    });
    // the slot behind, and the tall plain wall of the lift and services
    facing(m, 'right', { x0: X0, z0: Z0 + 6.5, x1: X1 - 3, z1: Z0 + 9 }, (width) => panel(m, { width, color: DARK, deep: 0.8 }));
    facing(m, 'right', { x0: X0, z0: Z0, x1: X1 + 0.6, z1: Z0 + 6.5 }, (width) => {
      panel(m, { width, color, windows: [[width * 0.3, 0.9]], sill: 0, head: H, deep: 1 });
    });
    facing(m, 'front', { x0: X1 - 3, z0: Z0, x1: X1 + 0.6, z1: Z0 + 6.5 }, (width) => panel(m, { width, color, deep: 1 }));
  }
  if (side === 'back') {
    facing(m, 'back', { x0: X0, z0: Z0, x1: X1 + 0.6, z1: Z1 }, (width) => panel(m, { width, color, windows: even(width, level === 3 ? 6 : 12, level % 2 ? N : 2.7) }));
  }
  if (side === 'left') {
    facing(m, 'left', { x0: X0, z0: Z0, x1: X1, z1: Z1 - 2.4 }, (width) => panel(m, { width, color: level === 3 ? SHADE : DARK, windows: even(width, 5, N), deep: 1 }));
  }
  // what juts out over the storey below needs an underside and a top
  if (side === 'front' && level === 4) m.prism(rect(b), -0.5, 0, SHADE);
  if (side === 'front' && level === 2) m.prism(rect({ ...b, x1: X1 - 0.2 }), H - 0.5, H, PAVE, 'stucco');
  return m;
}

const rect = (b: Bounds): Point[] => [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]];

/** The orange cube, three storeys tall, cut at each floor so it can come apart. */
function cube(level: number): Mesh {
  const m = new Mesh();
  const top = level === 2 ? H + 0.45 : H, from = level === 0 ? -0.2 : 0;
  const face = (width: number, holes: number[]) => {
    bar(m, 0, width, from, top, -0.9, 0, ORANGE, 'stucco');
    if (level === 2) for (const x of holes) porthole(m, x, 5, 1.5);
  };
  facing(m, 'front', CUBE, (width) => {
    face(width, [width * 0.15, width * 0.46, width * 0.78]);
    if (level === 0) lettering(m, width * 0.1, 2.2, 'NEW SAC');
  });
  facing(m, 'right', CUBE, (width) => face(width, [width * 0.27, width * 0.66]));
  facing(m, 'back', CUBE, (width) => bar(m, 0, width, from, top, -0.9, 0, ORANGE, 'stucco'));
  facing(m, 'left', { ...CUBE, z0: Z1 - 1 }, (width) => bar(m, 0, width, from, top, -0.9, 0, ORANGE, 'stucco'));
  if (level === 0) m.prism(rect(CUBE), -0.4, -0.2, 0xa85524);
  if (level === 2) m.prism(rect(CUBE), H, H + 0.5, ORANGE, 'stucco');
  return m;
}

/** A round hole in a thick wall: the lit inside of the hole, then the glass further back. */
function porthole(m: Mesh, x: number, y: number, r: number) {
  const round = (dx: number, dy: number, k: number, z: number, color: Color, material: Material) =>
    m.polygon(ring(0, 0, k, 28).map(([u, v]) => [x + dx + u, y + dy + v, z]), [0, 0, 1], color, material);
  round(0, 0, r, 0.02, 0xa9501f, 'plain');
  round(0.22, -0.16, r * 0.82, 0.03, GLASS, 'window');
}

const LETTERS: Record<string, string[]> = {
  N: ['1001', '1101', '1011', '1001', '1001'], E: ['1111', '1000', '1110', '1000', '1111'], W: ['10001', '10001', '10101', '11011', '10001'],
  S: ['1111', '1000', '1111', '0001', '1111'], A: ['0110', '1001', '1111', '1001', '1001'], C: ['1111', '1000', '1000', '1000', '1111'], ' ': ['00', '00', '00', '00', '00'],
};
function lettering(m: Mesh, x: number, y: number, text: string) {
  const size = 0.48;
  for (const c of text) {
    LETTERS[c].forEach((row, r) => [...row].forEach((on, k) => on === '1' && bar(m, x + k * size, x + (k + 1) * size, y + (4 - r) * size, y + (5 - r) * size, 0, 0.22, 0x3a2a22)));
    x += (LETTERS[c][0].length + 1) * size;
  }
}

/** A band between two circles, from one angle to another (0 is +x, a quarter turn is +z). */
export function arc(m: Mesh, cx: number, cz: number, r0: number, r1: number, a0: number, a1: number, low: (t: number) => number, high: (t: number) => number, color: Color, steps = 24, material: Material = 'plain') {
  const at = (r: number, t: number): Point => {
    const a = a0 + (a1 - a0) * t;
    return [cx + r * Math.cos(a), cz + r * Math.sin(a)];
  };
  for (let i = 0; i < steps; i++) {
    const t = i / steps, u = (i + 1) / steps;
    const [a, b, c, d] = [at(r1, t), at(r1, u), at(r0, u), at(r0, t)];
    const p = (v: Point, y: number) => [v[0], y, v[1]];
    const out = [(a[0] + b[0]) / 2 - cx, 0, (a[1] + b[1]) / 2 - cz];
    const l = Math.hypot(...out) || 1;
    const n = out.map((v) => v / l);
    m.polygon([p(a, low(t)), p(b, low(u)), p(b, high(u)), p(a, high(t))], n, color, material);
    m.polygon([p(d, low(t)), p(c, low(u)), p(c, high(u)), p(d, high(t))], n.map((v) => -v), color, material);
    m.polygon([p(a, high(t)), p(b, high(u)), p(c, high(u)), p(d, high(t))], [0, 1, 0], color, material);
    m.polygon([p(a, low(t)), p(b, low(u)), p(c, low(u)), p(d, low(t))], [0, -1, 0], color, material);
  }
}

const STAIR: Point = [X0 - 3.6, Z1 - 5];
/** One turn of the orange stair: a landing round the outside, then steps up behind it. */
function turn(level: number): Mesh {
  const m = new Mesh();
  const [x, z] = STAIR, r = 5.6;
  const from = Math.PI * 0.42, flat = Math.PI * 1.2, full = Math.PI * 2;
  const rise = (a: number) => (a <= flat ? 0 : ((a - flat) / (full - flat)) * H);
  // the outer wall: level along the landing, climbing with the steps
  arc(m, x, z, r - 0.32, r, from, from + flat, () => -0.9, () => 2.7, ORANGE, 30, 'stucco');
  if (level < TOP - 1) arc(m, x, z, r - 0.32, r, from + flat, from + full, (t) => rise(flat + t * (full - flat)) - 0.9, (t) => rise(flat + t * (full - flat)) + 2.7, ORANGE, 22, 'stucco');
  arc(m, x, z, 1.2, r - 0.3, from, from + flat, () => -0.4, () => 0, 0xb9b0a6, 26);
  const steps = 16;
  if (level < TOP - 1) for (let i = 0; i < steps; i++) {
    const a = from + flat + ((full - flat) * i) / steps;
    const y = (H * (i + 1)) / steps;
    arc(m, x, z, 1.2, r - 0.3, a, a + (full - flat) / steps + 0.01, () => y - 0.55, () => y, 0xb9b0a6, 1);
  }
  m.tube(x, -0.9, z, 1.3, H + 0.9, ORANGE, 18);
  // the bridge to the landing door
  bar(m, x + 2, X0 + 0.6, -0.4, 0, z - 1.2, z + 1.2, 0xb9b0a6);
  if (level === TOP - 1) {
    // the tall drum at the top
    arc(m, x, z, r - 0.32, r, from - 0.2, from + flat + 0.5, () => 2.7, (t) => 8.6 + Math.sin(t * Math.PI) * 0.4, ORANGE, 30, 'stucco');
    m.prism(ring(x, z, r - 0.1, 30), 8.2, 8.6, ORANGE, 'stucco');
  }
  return m;
}

/** The low walls that stay when the rest of a storey's outside has gone. */
function sills(level: number): Mesh {
  const m = new Mesh();
  const b = bodyOf(level);
  const t = 0.5, h = 1.3;
  const color = level === 3 ? SHADE : WALL;
  const run = (a: Point, c: Point, paint: Color) => {
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    m.at(a[0], 0, a[1], Math.atan2(c[1] - a[1], c[0] - a[0]), () => {
      bar(m, 0, l, -0.5, h, -t, 0, paint);
      bar(m, 0, l, h, h + 0.05, -t, 0, 0x4a4f58, 'cap');
    });
  };
  // clockwise on the plan from the back left, each wall on the inner side of its line
  run([X1, Z0], [X0, Z0], color);
  run([X0, Z0], [X0, Z1 - 2.4], DARK);
  run([X0, Z1 - 2.4], [MAIN, Z1 - 2.4], DARK);
  const orange = level < 3;
  const right = orange ? CUBE.x1 : b.x1, front = orange ? CUBE.z1 : b.z1;
  run([MAIN, b.z1], [level === 0 ? MAIN + 4 : orange ? CUBE.x0 : b.x1, b.z1], color);
  if (level === 0) run([MAIN + ATRIUM, b.z1], [CUBE.x0, b.z1], color);
  if (orange) run([CUBE.x0, CUBE.z1], [CUBE.x1, CUBE.z1], ORANGE);
  run([right, front], [right, orange ? CUBE.z0 : b.z0], orange ? ORANGE : color);
  run([right, orange ? CUBE.z0 : b.z0], [X1, orange ? CUBE.z0 : b.z0], orange ? ORANGE : color);
  run([X1, orange ? CUBE.z0 : b.z0], [X1, Z0], color);
  return m;
}

/** The floor of a storey, reaching as far as its walls do. */
function slab(m: Mesh, level: number) {
  const b = bodyOf(level);
  const orange = level < 3;
  const x = orange ? CUBE.x1 : b.x1, z = orange ? CUBE.z1 : b.z1, back = orange ? CUBE.z0 : b.z0;
  const shape: Point[] = [[X0, Z0], [X1, Z0], [X1, back], [x, back], [x, z], ...(orange ? ([[CUBE.x0, z], [CUBE.x0, b.z1]] as Point[]) : []), [MAIN, orange ? b.z1 : z], [MAIN, Z1 - 2.4], [X0, Z1 - 2.4]];
  m.prism(shape, -0.85, -0.17, 0xa39b90, 'plain', { color: 0xcbc5ba, material: 'paving' });
  const columns = [-6, 6, 18, 30, 42];
  for (const cx of columns) for (const cz of [Z0 + 2.2, 13.2]) m.tube(cx, -0.17, cz, 0.35, 1.5, 0xe6e0d6, 12);
}

// ---- the insides we made up for the top floors ------------------------------------------

const low = (m: Mesh, x0: number, z0: number, x1: number, z1: number) => {
  bar(m, Math.min(x0, x1) - 0.12, Math.max(x0, x1) + 0.12, -0.17, 1.5, Math.min(z0, z1) - 0.12, Math.max(z0, z1) + 0.12, 0xf6f3ec);
  bar(m, Math.min(x0, x1) - 0.12, Math.max(x0, x1) + 0.12, 1.5, 1.54, Math.min(z0, z1) - 0.12, Math.max(z0, z1) + 0.12, 0x4a4f58, 'cap');
};
const carpet = (m: Mesh, x0: number, z0: number, x1: number, z1: number, color: Color, material: Material) => bar(m, x0, x1, -0.17, -0.1, z0, z1, color, material);

function upstairs(m: Mesh, level: number) {
  const put = (piece: F.Piece, x: number, z: number, quarter = 0) => m.at(x, -0.12, z, (quarter * Math.PI) / 2, () => piece.draw(m));
  const crowd = (spots: Point[]) => spots.forEach(([x, z], i) => put(F.person([0xe07a5f, 0x3d7ea6, 0xf2cc8f, 0x81b29a, 0x8d6a9f][i % 5]), x, z, i % 4));
  if (level === 4) {
    carpet(m, -8, -10, 16, 13, 0xc08a55, 'wood');
    low(m, 16.5, -11, 16.5, 8);
    // the mirror wall and its bar
    bar(m, -8, 16, 0, 2.6, -11, -10.8, 0xa9d3e6, 'screen');
    bar(m, -8, 16, 1, 1.1, -10.4, -10.3, 0xb98a5c);
    crowd([[-4, -4], [0, -2], [4, -4], [8, -2], [12, -4], [-2, 3], [2, 5], [6, 3], [10, 5]]);
    carpet(m, 18, -11, 33, 13, 0x6d4f78, 'carpet');
    low(m, 33.5, -11, 33.5, 8);
    put(F.drums, 25, -8); put(F.piano, 21, -2, 1); put(F.keyboard, 30, -3, 3);
    for (let i = 0; i < 8; i++) put(F.settee(0x8d6a9f), 21.5 + (i % 4) * 2.8, 5 + Math.floor(i / 4) * 2.6, 2);
    crowd([[25, -3.5], [28, -1], [22.5, 1]]);
    for (const z of [-11.5, -3.2, 5]) {
      carpet(m, 35, z, 47, z + 7.5, 0x9d8a6a, 'carpet');
      low(m, 34.5, z + 8, 47, z + 8);
      put(F.piano, 38, z + 2.6); put(F.settee(0xc98a3a), 43.5, z + 4, 3);
    }
  } else if (level === 5) {
    carpet(m, -8, -10, 14, 13, 0xb4bcc2, 'tile');
    for (const z of [-7, -1.5, 4, 9.5]) for (const x of [-5, 0.5, 6, 11]) put(F.bench(0x3f9d86), x, z);
    put(F.robotArm, 17, -8); put(F.drone, 17, -4);
    low(m, 19.5, -11, 19.5, 8);
    for (const [i, z] of [-11.5, -3.2, 5].entries()) for (const [k, x] of [21, 34.5].entries()) {
      carpet(m, x, z, x + 12.5, z + 7.5, [0xc9ad88, 0x9aa3b2, 0xb8c7a9, 0xd1b3a1, 0xa9b7c9, 0xc7bda0][i * 2 + k], 'carpet');
      low(m, x, z + 8, x + 12.5, z + 8);
      const piece = [F.meeting(0x5c78b5), F.office(0x6a6fb0), F.lounge(0x5f7f9e, 0xe9dfcd), F.cafe(0xd9733f), F.classroom(0x5c78b5), F.meeting(0xd9733f)][i * 2 + k];
      put(piece, x + 4, z + 3.6); put(F.shelf, x + 9.8, z + 0.6); put(F.plant(), x + 11.4, z + 6);
    }
    low(m, 34, -11, 34, 8);
    crowd([[-2, 1.5], [3, -4], [8, 7], [17, 2], [25, 1], [41, -8], [29, 9], [17, 10]]);
  } else if (level === 6) {
    // a badminton court
    carpet(m, -8, -9, 14, 12, 0x3f7d62, 'carpet');
    const line = (x0: number, z0: number, x1: number, z1: number) => bar(m, Math.min(x0, x1) - 0.06, Math.max(x0, x1) + 0.06, -0.1, -0.08, Math.min(z0, z1) - 0.06, Math.max(z0, z1) + 0.06, 0xffffff);
    for (const z of [-4.5, -3.8, 1.5, 6.8, 7.5]) line(-3.7, z, 9.7, z);
    for (const x of [-3.7, 1, 5, 9.7]) line(x, -4.5, x, 7.5);
    bar(m, 2.98, 3.02, 0.6, 1.5, -4.7, 7.7, 0xf2f2f2);
    for (const z of [-4.8, 7.8]) m.tube(3, -0.1, z, 0.07, 1.65, 0x2b2f36, 8);
    crowd([[0, -1], [6.5, 4], [-1.5, 5], [7.5, -2]]);
    for (const x of [19, 26, 33, 40]) for (const z of [-7, -0.5]) { put(F.tableTennis, x, z); crowd([[x - 2.6, z], [x + 2.6, z + 0.3]]); }
    carpet(m, 16, 4.5, 47, 13, 0xc79e70, 'wood');
    for (let i = 0; i < 6; i++) put(F.cafe(0xd9733f), 18.5 + i * 5, 8.8);
  } else {
    for (const x of [0, 14, 28, 40]) { put(F.planter, x, -6); put(F.settee(0x7d8797), x, 2); put(F.plant(), x + 4, 8); }
  }
  put(F.sofa(0x2f86a8), -15.4, 2, 3); put(F.plant(), -15.6, 6.4); put(F.plant(), -15.6, -2.4);
}

// ---- the grounds --------------------------------------------------------------------------

function grounds(): Mesh {
  const m = new Mesh();
  const y = STREET;
  const { x0, z0, x1, z1 } = { x0: -78, z0: -104, x1: 138, z1: 72 };
  const edge = (d: number): Point[] => [[x0 + d, z0 + d], [x1 - d, z0 + d], [x1 - d, z1 - d], [x0 + d, z1 - d]];
  m.loft([{ poly: edge(1.6), y: y - 4 }, { poly: edge(0), y: y - 2.8 }, { poly: edge(0), y }], 0x7a6653, 'plain', { color: 0x7fa064, material: 'grass' });
  const ground = (b: Bounds, color: Color, material: Material, h = 0.12) => m.prism(rect(b), y, y + h, color, material);

  // the lower floor, with its row of small windows
  facing(m, 'front', { x0: X0 + 1, z0: Z0, x1: X1 - 1, z1: Z1 - 1.2 }, (width) => m.at(0, y, 0, 0, () => panel(m, { width, color: DARK, windows: even(width, 13, 2.4).slice(4), sill: 0.9, head: 3, to: 3.2 })));
  facing(m, 'right', { x0: X0, z0: Z0 + 1, x1: X1 - 1, z1: Z1 - 1.2 }, (width) => m.at(0, y, 0, 0, () => panel(m, { width, color: DARK, windows: even(width, 6, 2.4), sill: 0.9, head: 3, to: 3.2 })));
  facing(m, 'back', { x0: X0 + 1, z0: Z0 + 1, x1: X1 - 1, z1: Z1 }, (width) => m.at(0, y, 0, 0, () => panel(m, { width, color: DARK, to: 3.2 })));
  facing(m, 'left', { x0: X0 + 1, z0: Z0 + 1, x1: X1, z1: Z1 - 1.2 }, (width) => m.at(0, y, 0, 0, () => panel(m, { width, color: DARK, to: 3.2 })));

  // paving round the building, the road and its kerbs
  ground({ x0: X0 - 14, z0: Z0 - 9, x1: X1 + 22, z1: Z1 + 29 }, 0xd6d0c6, 'paving');
  ground({ x0, z0: 49, x1, z1: 64 }, 0x3c3e42, 'carpet', 0.06);
  ground({ x0: 74, z0: -104, x1: 86, z1: 49.2 }, 0x3c3e42, 'carpet', 0.06);
  for (const z of [47.4, 64]) ground({ x0, z0: z, x1: z > 50 ? x1 : 73, z1: z + 1.4 }, 0xd9d5cc, 'plain', 0.35);
  ground({ x0: 87, z0: 47.4, x1, z1: 48.8 }, 0xd9d5cc, 'plain', 0.35);
  for (const x of [72.6, 86]) ground({ x0: x, z0: -104, x1: x + 1.2, z1: 47.4 }, 0xd9d5cc, 'plain', 0.3);
  for (let x = x0 + 4; x < x1 - 4; x += 9) ground({ x0: x, z0: 56.2, x1: x + 4.5, z1: 56.6 }, 0xf1efe8, 'plain', 0.08);
  for (let z = -98; z < 42; z += 9) ground({ x0: 79.8, z0: z, x1: 80.2, z1: z + 4.5 }, 0xf1efe8, 'plain', 0.08);
  for (let i = 0; i < 7; i++) ground({ x0: 42 + i * 1.7, z0: 49.6, x1: 42.9 + i * 1.7, z1: 63.4 }, 0xf1efe8, 'plain', 0.08);

  // wide steps on the left, the plaza, and the last steps to the doors
  const flight = (b: Bounds, from: number, to: number, n: number) => {
    for (let i = 0; i < n; i++) m.prism(rect({ ...b, z1: b.z1 - ((b.z1 - b.z0) * i) / n }), from + ((to - from) * i) / n, from + ((to - from) * (i + 1)) / n, 0xe2ddd3, 'plain', { color: 0xd9d3c8, material: 'paving' });
  };
  flight({ x0: -42, z0: 30, x1: -2, z1: 43 }, y, -2, 7);
  m.prism([[-42, 8], [-28, 8], [-28, 24], [MAIN + 1, 24], [MAIN + 1, Z1 + 11], [2.5, Z1 + 11], [2.5, 31], [-42, 31]], y, -2, 0xe2ddd3, 'plain', { color: 0xd3cdc2, material: 'paving' });
  flight({ x0: MAIN + 1, z0: Z1 + 5, x1: 2.5, z1: Z1 + 12 }, -2, 0, 7);
  m.prism(rect({ x0: MAIN + 1, z0: Z1 - 1, x1: 2.5, z1: Z1 + 5.2 }), y, 0, 0xe2ddd3, 'plain', { color: 0xd3cdc2, material: 'paving' });
  // the long dark walls that lead up to the entrance, dipping as they go
  const wall = (line: Point[], high: number[]) => {
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i], line[i + 1]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(l / 1.5));
      m.at(a[0], 0, a[1], Math.atan2(b[1] - a[1], b[0] - a[0]), () => {
        for (let k = 0; k < n; k++) bar(m, (l * k) / n, (l * (k + 1)) / n + 0.02, y, high[i] + ((high[i + 1] - high[i]) * (k + 0.5)) / n, -0.35, 0.35, DARK, 'stucco');
      });
    }
  };
  wall([[MAIN + 0.6, Z1], [MAIN + 0.6, Z1 + 8], [-15, Z1 + 13], [-24, Z1 + 16], [-43, Z1 + 17]], [1.6, 1.4, 0.6, -0.2, -1]);
  wall([[3, Z1], [3, Z1 + 11], [8, Z1 + 14.5], [26, Z1 + 17], [X1 + 3, Z1 + 18.5]], [1.6, 1.2, 0.2, -1.2, -2.6]);

  // planters like the ones by the road, brick outside and green inside
  const planter = (x: number, z: number, w: number, d: number, trees: Point[]) => {
    m.prism(rect({ x0: x, z0: z, x1: x + w, z1: z + d }), y, y + 1.1, 0x9a5a4c, 'plain', { color: 0x7fa064, material: 'grass' });
    for (const [u, v] of trees) m.at(x + u, y + 1, z + v, u, () => F.tree(m, 1.9, Math.round(u)));
  };
  planter(56, 20, 12, 9, [[6, 4.5]]);
  planter(54, -6, 14, 8, [[3.5, 4], [10.5, 4]]);
  planter(12, 36, 26, 5, [[4, 2.5], [13, 2.5], [22, 2.5]]);

  // the open-air arena next door: a curved stand under a long roof
  const [ax, az] = [112, -34];
  for (let i = 0; i < 6; i++) arc(m, ax, az, 20 + i * 2.6, 22.6 + i * 2.6, Math.PI * 0.62, Math.PI * 1.62, () => y, () => y + 1 + i * 1.15, i % 2 ? 0xcfc8bc : 0xbdb5a8, 36);
  arc(m, ax, az, 35.6, 36.6, Math.PI * 0.6, Math.PI * 1.64, () => y, () => y + 11, 0x9b948b, 44, 'stucco');
  arc(m, ax, az, 24, 39, Math.PI * 0.6, Math.PI * 1.64, () => y + 12.6, () => y + 14.4, 0xe4dfd6, 44);
  for (let i = 0; i <= 14; i++) {
    const a = Math.PI * (0.61 + (1.02 * i) / 14);
    m.tube(ax + 37.8 * Math.cos(a), y, az + 37.8 * Math.sin(a), 0.4, 12.6, 0xd8d2c8, 8);
    if (i % 4 === 2) m.at(ax + 36.7 * Math.cos(a), y, az + 36.7 * Math.sin(a), a + Math.PI / 2, () => bar(m, -1.5, 1.5, 0, 5, -0.4, 0.4, 0xb8412f));
  }
  m.prism(ring(ax, az, 18, 40), y, y + 0.9, 0xc9a37c, 'wood');
  m.at(ax, y + 0.9, az, 0, () => [[-5, 2], [0, 0], [5, 3], [3, -5]].forEach(([u, v], i) => m.at(u, 0, v, i, () => F.person([0xe07a5f, 0x3d7ea6, 0xf2cc8f][i % 3]).draw(m), 1.9)));

  // the sports ground behind, with its running track
  const oval = (cx: number, cz: number, hx: number, r: number): Point[] => [
    ...Array.from({ length: 19 }, (_, i): Point => { const a = -Math.PI / 2 + (Math.PI * i) / 18; return [cx + hx + r * Math.cos(a), cz + r * Math.sin(a)]; }),
    ...Array.from({ length: 19 }, (_, i): Point => { const a = Math.PI / 2 + (Math.PI * i) / 18; return [cx - hx + r * Math.cos(a), cz + r * Math.sin(a)]; }),
  ];
  m.prism(oval(0, -69, 42, 28), y, y + 0.1, 0xb55b41, 'carpet');
  for (const k of [25.2, 22.4]) { m.prism(oval(0, -69, 42, k + 0.12), y, y + 0.12 + (28 - k) * 0.004, 0xefe6dc); m.prism(oval(0, -69, 42, k - 0.12), y, y + 0.14 + (28 - k) * 0.004, 0xb55b41, 'carpet'); }
  m.prism(oval(0, -69, 42, 19.6), y, y + 0.22, 0x6f9c55, 'grass');
  for (const x of [-44, 44]) { bar(m, x - 0.1, x + 0.1, y, y + 4, -72.4, -72.2, 0xffffff); bar(m, x - 0.1, x + 0.1, y, y + 4, -65.8, -65.6, 0xffffff); bar(m, x - 0.1, x + 0.1, y + 3.8, y + 4, -72.4, -65.6, 0xffffff); }

  // lamps, cars, people and trees
  const lamp = (x: number, z: number, reach: number) => {
    m.tube(x, y, z, 0.22, 13, 0x77806f, 8, 0.14);
    bar(m, Math.min(x, x + reach), Math.max(x, x + reach), y + 12.8, y + 13.05, z - 0.12, z + 0.12, 0x77806f);
    bar(m, x + reach - 0.9, x + reach + 0.9, y + 12.5, y + 12.8, z - 0.35, z + 0.35, 0xffe2a8, 'lamp');
  };
  for (const x of [-66, -30, 14, 56, 104]) lamp(x, 46, 3.5);
  for (const z of [-80, -44, -8, 26]) lamp(71, z, 3.5);
  const car = (x: number, z: number, quarter: number, color: Color) => m.at(x, y + 0.1, z, (quarter * Math.PI) / 2, () => {
    m.box(0, 0.55, 0, 8, 1.5, 3.4, color, 'plain', 0.3);
    m.box(-0.3, 2, 0, 4.4, 1.2, 3, 0x2c3742, 'window', 0.5);
    for (const u of [-2.5, 2.5]) for (const v of [-1.6, 1.6]) bar(m, u - 0.75, u + 0.75, 0, 1.4, v - 0.2, v + 0.2, 0x17181a);
    bar(m, 3.9, 4.05, 0.9, 1.4, -1.4, 1.4, 0xffefc0, 'lamp');
  });
  car(-46, 60.2, 2, 0xd8dde2); car(20, 52.8, 0, 0xb8412f); car(98, 60.2, 2, 0x3f6f9f); car(83, -30, 3, 0xe6e1d8); car(77, 12, 1, 0x4c5560);
  const people: Point[] = [[-20, 34], [-24, 26], [-12, 27], [-3, 33], [0, Z1 + 3], [-6, Z1 + 3.4], [14, 33], [36, 37], [52, 14], [62, 34], [-34, 20], [-30, 38], [60, 6]];
  people.forEach(([x, z], i) => {
    const on = z > 30 && x < -2 ? y + ((43 - z) / 13) * 2 : x < 2.5 && z > Z1 + 12 ? -2 : x < 2.5 && x > MAIN && z < Z1 + 5 ? 0 : x < -28 || (x < 0 && z > 24) ? -2 : y + 0.12;
    m.at(x, on, z, i * 1.7, () => F.person([0xe07a5f, 0x3d7ea6, 0xf2cc8f, 0x81b29a, 0x8d6a9f][i % 5]).draw(m), 1.9);
  });
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const free = (x: number, z: number) =>
    !(x > X0 - 18 && x < X1 + 26 && z > Z0 - 13 && z < 47) && !(z > 43 && z < 69) && !(x > 69 && x < 90) && !(x < 0 && x > -46 && z > 3 && z < 47) &&
    Math.hypot(x - ax, z - az) > 43 && !(x > -76 && x < 72 && z < -36);
  const grown: Point[] = [];
  for (let k = 0; k < 2500 && grown.length < 120; k++) {
    const x = x0 + 4 + random() * (x1 - x0 - 8), z = z0 + 4 + random() * (z1 - z0 - 8);
    if (!free(x, z) || grown.some((g) => Math.hypot(g[0] - x, g[1] - z) < 5)) continue;
    grown.push([x, z]);
    m.at(x, y, z, random() * 6, () => F.tree(m, 1.6 + random() * 1.1, Math.floor(random() * 4)));
  }
  return m;
}

/** Plant rooms and parapet on the roof. */
function roof(): Mesh {
  const m = new Mesh();
  const b = bodyOf(TOP - 1);
  m.prism(rect({ x0: X0, z0: Z0, x1: X1 + 0.6, z1: b.z1 }), -0.1, 0.25, WALL, 'stucco', { color: 0xbdb6aa, material: 'paving' });
  for (const [a, c] of [[[MAIN, b.z1], [b.x1, b.z1]], [[b.x1, b.z1], [b.x1, b.z0]], [[X1 + 0.6, Z0], [X0, Z0]], [[X0, Z0], [X0, Z1 - 2.4]]] as [Point, Point][]) {
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    m.at(a[0], 0, a[1], Math.atan2(c[1] - a[1], c[0] - a[0]), () => bar(m, 0, l, -0.1, 1.5, -0.6, 0, WALL, 'stucco'));
  }
  m.box(38, 0.2, -14, 14, 3.4, 8, SHADE, 'stucco');
  m.box(-10, 0.2, -13, 8, 4, 9, DARK, 'stucco');
  // solar panels
  for (let i = 0; i < 5; i++) for (let k = 0; k < 2; k++) m.box(-1 + i * 7, 0.9, -2 + k * 7, 5.6, 0.2, 3.2, 0x27466e, 'screen');
  return m;
}

/** Every part of the New SAC. Heights are above each part's own floor. */
export function sacParts(shell: Shell): Part[] {
  const parts: Part[] = [];
  const push: Record<Side, Point> = { front: [0, 1], right: [1, 0], back: [0, -1], left: [-1, 0] };
  for (const { id, index } of shell.levels) {
    for (const side of ['front', 'right', 'back', 'left'] as Side[]) parts.push({ floorId: id, instanceId: null, glass: false, mesh: skin(index, side), skin: push[side] });
    if (index < 3) parts.push({ floorId: id, instanceId: null, glass: false, mesh: cube(index), skin: [0.9, 0.9] });
    parts.push({ floorId: id, instanceId: null, glass: false, mesh: turn(index), outside: true });
    const inner = new Mesh();
    slab(inner, index);
    if (index >= 4 || shell.levels[index].note) upstairs(inner, index);
    parts.push({ floorId: id, instanceId: null, glass: false, mesh: inner }, { floorId: id, instanceId: null, glass: false, mesh: sills(index) });
  }
  parts.push({ floorId: 'roof', instanceId: null, glass: false, mesh: roof(), skin: [0, 0] });
  parts.push({ floorId: 'site', instanceId: null, glass: false, mesh: grounds(), outside: true });
  return parts;
}

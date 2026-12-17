/**
 * A building: library models placed on floors and joined at their entrances.
 *
 * Three coordinate systems meet here, and only here:
 *   file   the model's own coordinates. Locations and viewpoints are stored in these, so
 *          levelling a model or moving it in the building never shifts them inside it.
 *   local  metres from the middle of the model's floor, Y up (file -> local uses the space's
 *          measured frame, centre and scale).
 *   plan   metres in the building, seen from above: x to the right, y down the screen.
 * An instance's x, y, rotation, tilt and scale are the only thing that places it, in the plan, the
 * 3D building and the visitor's map alike. The model file is never changed.
 */
import { Quat, Vec3 } from 'playcanvas';
import { orientationOf } from '../library/convert';
import type { ModelEntry } from '../library/manifest';
import type { PoiRecord } from '../pois/model';
import { orientationQuat } from '../scene/orientation';

export type XYZ = { x: number; y: number; z: number };
export type Point = [number, number];

/** Where to stand and what to look at, in file coordinates. */
export interface View {
  position: XYZ;
  target: XYZ;
}

/** A hand-adjusted boundary in local metres: centre offset and size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  d: number;
}

export interface Start {
  instanceId: string;
  view: View | null;
}

export interface Floor {
  id: string;
  name: string;
  /** Storey height in metres. The order of the floors is their level. */
  height: number;
  /** Where the floor selector puts visitors on this floor. */
  start?: Start | null;
}

export interface Instance {
  id: string;
  modelId: string;
  floorId: string;
  name: string;
  x: number;
  y: number;
  /** Degrees, clockwise on the plan. */
  rotation: number;
  /** Degrees, to level a scan: front to back, and side to side. Absent in older buildings. */
  tiltX?: number;
  tiltZ?: number;
  scale: number;
  visible: boolean;
  locked: boolean;
  footprint: Box | null;
  /** For visitors: what this space is, and other names people use for it. */
  description?: string;
  aliases?: string[];
}

export type ConnectionType = 'door' | 'opening' | 'corridor' | 'stairs' | 'elevator';
/** A model's locations, as made in the Model Editor. */
export type Pois = (modelId: string) => PoiRecord[];

/** One side of a connection: an existing location of a placed model. */
export interface End {
  instanceId: string;
  poiId: string;
  /** How a visitor arrives here; null works it out from the room. */
  view?: View | null;
}
export interface Connection {
  id: string;
  type: ConnectionType;
  from: End;
  to: End;
  twoWay: boolean;
  /** Replaces the destination's name on the Enter button. */
  label: string;
  /** Metres from the entrance at which Enter is offered. */
  reach: number;
}

export interface Building {
  version: 1;
  id: string;
  name: string;
  description: string;
  floors: Floor[];
  instances: Instance[];
  connections: Connection[];
  start: Start | null;
  /** Other names for POIs, by `instance/poi`. The POI itself stays in the Model Editor. */
  poiAliases?: Record<string, string[]>;
  /** The outside it is shown with; absent lets its name decide (see sac.ts). */
  shell?: 'new-sac' | 'none';
  rev: number;
  createdAt?: string;
  updatedAt?: string;
}

/** What the server measured from a model's splats. */
export interface Space {
  modelId: string;
  splats: number;
  bytes: number;
  unitsPerMeter: number;
  scaleFrom: 'walkable' | 'height' | 'guess';
  center: [number, number, number];
  /** Rotation from file to viewer coordinates, row by row. */
  frame: number[];
  width: number;
  depth: number;
  height: number;
  outline: Point[][];
  image: string | null;
  points: number;
}

export const CONNECTION_TYPES: Record<ConnectionType, string> = {
  door: 'Door',
  opening: 'Open passage',
  corridor: 'Corridor',
  stairs: 'Staircase',
  elevator: 'Elevator',
};

export const PORTALS = ['Entrance', 'Exit', 'Staircase', 'Elevator'];
/** Doors, lifts and stairs, by category or by what they were called. */
export const isPortal = (p: { category: string; name: string }) => PORTALS.includes(p.category) || /\b(entrance|entry|exit|door|gate|lift|elevator|stairs?|staircase)\b/i.test(p.name);

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 13)}`;

const ORDINALS = ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
export const floorName = (level: number) => (ORDINALS[level] ? `${ORDINALS[level]} Floor` : `Floor ${level}`);

export function createBuilding(name: string, floors: number, description = ''): Building {
  return {
    version: 1,
    id: newId('building'),
    name: name.trim(),
    description: description.trim(),
    floors: Array.from({ length: floors }, (_, i) => ({ id: newId('floor'), name: floorName(i), height: 3.5 })),
    instances: [],
    connections: [],
    start: null,
    rev: 0,
  };
}

// ---- coordinates ----------------------------------------------------------------

/** Used when a model could not be measured: a plain box the user can resize. */
export function guessSpace(model: ModelEntry): Space {
  const q = orientationQuat(orientationOf(model));
  const columns = [new Vec3(1, 0, 0), new Vec3(0, 1, 0), new Vec3(0, 0, 1)].map((v) => q.transformVector(v));
  return {
    modelId: model.id, splats: 0, bytes: 0, unitsPerMeter: 1, scaleFrom: 'guess', center: [0, 0, 0],
    frame: (['x', 'y', 'z'] as const).flatMap((k) => columns.map((c) => c[k])),
    width: 8, depth: 6, height: 3, outline: [[[-4, -3], [4, -3], [4, 3], [-4, 3]]], image: null, points: 0,
  };
}

export function fileToLocal(s: Space, p: XYZ): XYZ {
  const f = s.frame;
  const u = s.unitsPerMeter;
  return {
    x: (f[0] * p.x + f[1] * p.y + f[2] * p.z - s.center[0]) / u,
    y: (f[3] * p.x + f[4] * p.y + f[5] * p.z - s.center[1]) / u,
    z: (f[6] * p.x + f[7] * p.y + f[8] * p.z - s.center[2]) / u,
  };
}

export function localToFile(s: Space, p: XYZ): XYZ {
  const f = s.frame;
  const u = s.unitsPerMeter;
  const x = p.x * u + s.center[0], y = p.y * u + s.center[1], z = p.z * u + s.center[2];
  return { x: f[0] * x + f[3] * y + f[6] * z, y: f[1] * x + f[4] * y + f[7] * z, z: f[2] * x + f[5] * y + f[8] * z };
}

export const MAX_TILT = 45;
type Tilt = Pick<Instance, 'tiltX' | 'tiltZ'>;
export const tiltQuat = (i: Tilt) => new Quat().setFromEulerAngles(i.tiltX ?? 0, 0, i.tiltZ ?? 0);

/** The tilt as a matrix, row by row. */
export function tiltMatrix(i: Tilt): number[] {
  const q = tiltQuat(i);
  const columns = [new Vec3(1, 0, 0), new Vec3(0, 1, 0), new Vec3(0, 0, 1)].map((v) => q.transformVector(v));
  return (['x', 'y', 'z'] as const).flatMap((k) => columns.map((c) => c[k]));
}

/** A model's measurements as placed: tilted about the middle of its floor, which stays put. */
export function tilted(s: Space, i: Tilt): Space {
  if (!i.tiltX && !i.tiltZ) return s;
  const t = tiltMatrix(i);
  const row = (r: number, v: number[]) => t[r * 3] * v[0] + t[r * 3 + 1] * v[1] + t[r * 3 + 2] * v[2];
  const column = (c: number) => [s.frame[c], s.frame[3 + c], s.frame[6 + c]];
  return {
    ...s,
    center: [row(0, s.center), row(1, s.center), row(2, s.center)],
    frame: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => row(r, column(c)))),
  };
}

type Placement = Pick<Instance, 'x' | 'y' | 'rotation' | 'scale'>;

export function localToPlan(i: Placement, [x, y]: Point): Point {
  const a = (i.rotation * Math.PI) / 180;
  const c = Math.cos(a) * i.scale, s = Math.sin(a) * i.scale;
  return [i.x + x * c - y * s, i.y + x * s + y * c];
}

export function planToLocal(i: Placement, [px, py]: Point): Point {
  const a = (-i.rotation * Math.PI) / 180;
  const x = (px - i.x) / i.scale, y = (py - i.y) / i.scale;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}

export const poiOnPlan = (i: Instance, s: Space, p: { position: XYZ }): Point => {
  const l = fileToLocal(tilted(s, i), p.position);
  return localToPlan(i, [l.x, l.z]);
};

export const boxOf = (i: Pick<Instance, 'footprint'>, s: Space): Box => i.footprint ?? { x: 0, y: 0, w: s.width, d: s.depth };

export const cornersOf = (b: Box): Point[] => [
  [b.x - b.w / 2, b.y - b.d / 2],
  [b.x + b.w / 2, b.y - b.d / 2],
  [b.x + b.w / 2, b.y + b.d / 2],
  [b.x - b.w / 2, b.y + b.d / 2],
];

export interface Extent {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The upright rectangle around a placed space, in plan metres. */
export function extentOf(i: Pick<Instance, 'x' | 'y' | 'rotation' | 'scale' | 'footprint'>, s: Space): Extent {
  const p = cornersOf(boxOf(i, s)).map((c) => localToPlan(i, c));
  const xs = p.map((v) => v[0]), ys = p.map((v) => v[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** For a point beyond what was scanned: the nearest point on the scan's edge. Null when it is inside. */
export function scanEdge(s: Space, [x, y]: Point): Point | null {
  let best: { at: Point; d: number } | null = null;
  for (const poly of s.outline) {
    let inside = false;
    for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
      const [ax, ay] = poly[j], [bx, by] = poly[k];
      if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
      const l = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l));
      const at: Point = [ax + (bx - ax) * t, ay + (by - ay) * t];
      const d = Math.hypot(at[0] - x, at[1] - y);
      if (!best || d < best.d) best = { at, d };
    }
    if (inside) return null;
  }
  return best?.at ?? null;
}

/** Height of a floor above the ground floor, in metres. */
export function elevationOf(b: Building, floorId: string): number {
  let height = 0;
  for (const f of b.floors) {
    if (f.id === floorId) break;
    height += f.height;
  }
  return height;
}

/**
 * Where a moved space should settle so its edges or middle line up with another space.
 * `reach` is in metres; the returned guides are the lines that matched.
 */
export function alignTo(moving: Extent, others: Extent[], reach: number): { dx: number; dy: number; x: number | null; y: number | null } {
  const best = (from: number[], to: number[]) => {
    let found: { d: number; at: number } | null = null;
    for (const a of from) {
      for (const b of to) {
        if (Math.abs(b - a) <= reach && (!found || Math.abs(b - a) < Math.abs(found.d))) found = { d: b - a, at: b };
      }
    }
    return found;
  };
  const x = best([moving.x0, (moving.x0 + moving.x1) / 2, moving.x1], others.flatMap((o) => [o.x0, (o.x0 + o.x1) / 2, o.x1]));
  const y = best([moving.y0, (moving.y0 + moving.y1) / 2, moving.y1], others.flatMap((o) => [o.y0, (o.y0 + o.y1) / 2, o.y1]));
  return { dx: x?.d ?? 0, dy: y?.d ?? 0, x: x?.at ?? null, y: y?.at ?? null };
}

// ---- looking things up ------------------------------------------------------------

export const instanceOf = (b: Building, id: string | undefined | null) => b.instances.find((i) => i.id === id);
export const poisOf = (b: Building, pois: Pois, instanceId: string) => pois(instanceOf(b, instanceId)?.modelId ?? '');
export const poiAt = (b: Building, pois: Pois, end: End) => poisOf(b, pois, end.instanceId).find((p) => p.id === end.poiId);
const same = (a: End, b: End) => a.instanceId === b.instanceId && a.poiId === b.poiId;
export const connectionsOf = (b: Building, end: End) => b.connections.filter((c) => same(c.from, end) || same(c.to, end));

export interface Way {
  connection: Connection;
  /** The entrance in this space. */
  here: End;
  there: End;
}

/** Every usable way out of a space. */
export function waysFrom(b: Building, pois: Pois, instanceId: string): Way[] {
  return b.connections.flatMap((connection) => {
    const { from, to, twoWay } = connection;
    const out: Way[] = [];
    if (from.instanceId === instanceId) out.push({ connection, here: from, there: to });
    else if (twoWay && to.instanceId === instanceId) out.push({ connection, here: to, there: from });
    return out.filter((w) => poiAt(b, pois, w.here) && poiAt(b, pois, w.there) && instanceOf(b, w.there.instanceId)?.visible);
  });
}

/** The doors to take from one space to another, fewest first. */
export function routeBetween(b: Building, pois: Pois, from: string, to: string): Way[] | null {
  const came = new Map<string, Way | null>([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    if (at === to) {
      const route: Way[] = [];
      for (let w = came.get(at); w; w = came.get(w.here.instanceId)) route.unshift(w);
      return route;
    }
    for (const way of waysFrom(b, pois, at)) {
      if (came.has(way.there.instanceId)) continue;
      came.set(way.there.instanceId, way);
      queue.push(way.there.instanceId);
    }
  }
  return null;
}

// ---- changes ------------------------------------------------------------------------

/** Where a visit to a floor begins: its own start, the building's, else its first space. */
export function startOf(b: Building, floorId: string): Start | null {
  const here = (s: Start | null | undefined) => {
    const i = s && instanceOf(b, s.instanceId);
    return i && i.visible && i.floorId === floorId ? s : null;
  };
  const first = b.instances.find((i) => i.visible && i.floorId === floorId);
  return here(b.floors.find((f) => f.id === floorId)?.start) ?? here(b.start) ?? (first ? { instanceId: first.id, view: null } : null);
}

/** Remove whatever pointed at something that is gone. */
export function tidy(b: Building): Building {
  const known = new Set(b.instances.map((i) => i.id));
  const connections = b.connections.filter((c) => known.has(c.from.instanceId) && known.has(c.to.instanceId));
  const start = b.start && b.instances.some((i) => i.id === b.start!.instanceId) ? b.start : null;
  // a floor begins in one of its own spaces
  const lost = (f: Floor) => !!f.start && !b.instances.some((i) => i.id === f.start!.instanceId && i.floorId === f.id);
  const floors = b.floors.some(lost) ? b.floors.map((f) => (lost(f) ? { ...f, start: null } : f)) : b.floors;
  return connections.length === b.connections.length && start === b.start && floors === b.floors ? b : { ...b, connections, start, floors };
}

export const changeInstance = (b: Building, id: string, patch: Partial<Instance>): Building => ({
  ...b,
  instances: b.instances.map((i) => (i.id === id ? { ...i, ...patch } : i)),
});

export function duplicateInstance(b: Building, id: string): { building: Building; id: string } | null {
  const source = instanceOf(b, id);
  if (!source) return null;
  const copy: Instance = {
    ...source,
    id: newId('space'),
    name: `${source.name.slice(0, 94)} copy`,
    x: source.x + 2,
    y: source.y + 2,
    locked: false,
  };
  return { building: { ...b, instances: [...b.instances, copy] }, id: copy.id };
}

/** Join two entrances. The same pair is never joined twice. */
export function connect(b: Building, pois: Pois, from: End, to: End, type?: ConnectionType): { building: Building; id: string } | { error: string } {
  if (from.instanceId === to.instanceId) return { error: 'Choose an entrance in a different space.' };
  const a = poiAt(b, pois, from), z = poiAt(b, pois, to);
  if (!a || !z) return { error: 'That entrance no longer exists.' };
  if (b.connections.some((c) => (same(c.from, from) && same(c.to, to)) || (same(c.from, to) && same(c.to, from)))) {
    return { error: 'These two entrances are already connected.' };
  }
  const named = (word: RegExp) => [a, z].some((p) => word.test(`${p.category} ${p.name}`));
  const vertical = instanceOf(b, from.instanceId)!.floorId !== instanceOf(b, to.instanceId)!.floorId;
  const kind = type ?? (!vertical ? 'door' : named(/\b(elevator|lift)\b/i) ? 'elevator' : 'stairs');
  const connection: Connection = { id: newId('link'), type: kind, from, to, twoWay: true, label: '', reach: 2.5 };
  return { building: { ...b, connections: [...b.connections, connection] }, id: connection.id };
}

// ---- checks before publishing ---------------------------------------------------------

export interface Issue {
  level: 'ok' | 'warn' | 'error';
  text: string;
  /** What to select to put it right. */
  instanceId?: string;
  poiId?: string;
  floorId?: string;
  connectionId?: string;
}

/** @param ready ids of library models whose files exist; null while that is unknown */
export function validate(b: Building, pois: Pois, ready: Set<string> | null): Issue[] {
  const issues: Issue[] = [];
  const add = (level: Issue['level'], text: string, at: Omit<Issue, 'level' | 'text'> = {}) => issues.push({ level, text, ...at });
  const shown = b.instances.filter((i) => i.visible);

  if (!b.instances.length) add('error', 'No spaces have been placed yet.');
  else if (!shown.length) add('error', 'Every space is hidden.');
  const broken = ready ? shown.filter((i) => !ready.has(i.modelId)) : [];
  for (const i of broken) add('error', `${i.name}: its model file is missing from the library.`, { instanceId: i.id });
  if (shown.length && ready && !broken.length) add('ok', 'All placed models have valid assets.');

  const start = b.start && instanceOf(b, b.start.instanceId);
  if (!start) add('error', 'No starting space selected.');
  else if (!start.visible) add('error', `The starting space, ${start.name}, is hidden.`, { instanceId: start.id });
  else {
    add('ok', `Starting space selected: ${start.name}.`, { instanceId: start.id });
    if (!b.start!.view) add('warn', 'No exact starting viewpoint: visitors begin at the model’s default view.', { instanceId: start.id });
  }

  const empty = b.floors.filter((f) => !shown.some((i) => i.floorId === f.id));
  for (const f of empty) add('warn', `${f.name} has no visible spaces.`, { floorId: f.id });
  if (shown.length && !empty.length) add('ok', b.floors.length === 1 ? 'The floor is configured.' : `All ${b.floors.length} floors are configured.`);

  for (const i of shown) {
    for (const p of pois(i.modelId)) {
      if (isPortal(p) && !connectionsOf(b, { instanceId: i.id, poiId: p.id }).length) {
        add('warn', `${i.name}: “${p.name}” has no destination.`, { instanceId: i.id, poiId: p.id });
      }
    }
  }
  for (const c of b.connections) {
    for (const end of [c.from, c.to]) {
      const i = instanceOf(b, end.instanceId);
      if (i && !poiAt(b, pois, end)) add('error', `${i.name}: a connected POI was deleted in the Model Editor. Connect it again.`, { instanceId: i.id, connectionId: c.id });
      if (i && !i.visible) add('warn', `A connection leads to ${i.name}, which is hidden.`, { instanceId: i.id });
    }
  }
  if (start) {
    // the floor selector leads to each floor's start
    const roots = [start.id, ...b.floors.flatMap((f) => (f.start ? [f.start.instanceId] : []))];
    for (const i of shown) {
      if (!roots.some((r) => routeBetween(b, pois, r, i.id))) add('warn', `${i.name} cannot be reached from ${start.name}.`, { instanceId: i.id });
    }
  }
  if (b.floors.length - empty.length > 1) {
    const joined = b.connections.some((c) => instanceOf(b, c.from.instanceId)?.floorId !== instanceOf(b, c.to.instanceId)?.floorId);
    if (joined) add('ok', 'Floors are joined by a connection.');
    else if (b.floors.every((f) => f.start || f.id === start?.floorId || empty.includes(f))) add('ok', 'Every floor has a start for the floor selector.');
    else add('warn', 'No staircase or elevator joins the floors.');
  }
  const count = shown.reduce((n, i) => n + pois(i.modelId).length, 0);
  if (count) add('ok', `${count} POI${count === 1 ? '' : 's'} from the Model Editor.`);
  const order = { error: 0, warn: 1, ok: 2 };
  return issues.sort((a, z) => order[a.level] - order[z.level]);
}

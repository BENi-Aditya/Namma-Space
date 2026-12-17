/**
 * Routes through a building: a graph of its POIs and configured connections, searched with
 * Dijkstra. It knows nothing about splats or rendering. Two spaces are joined only where the
 * Super Editor joined them; a missing connection is reported, never guessed.
 */
import { instanceOf, poiAt, waysFrom, type Building, type ConnectionType, type Point, type Pois, type Way } from '../building/model';
import { isRestricted, type Place } from './knowledge';

/** Where a POI is on the building plan, in metres; null while its model is not measured. */
export type Locate = (instanceId: string, poiId: string) => Point | null;

export interface Origin {
  instanceId: string;
  /** Plan position, when known. */
  at: Point | null;
}

export interface Leg {
  instanceId: string;
  /** Walk to this POI: a door to go through, or the destination. Null: anywhere in the space. */
  poiId: string | null;
  /** The connection taken at the end of this leg; null on the last. */
  way: Way | null;
}

export interface Trip {
  legs: Leg[];
  cost: number;
}

/** Passing a connection, in the same unit as walking (metres). */
const PASS: Record<ConnectionType, number> = { opening: 1, door: 2, corridor: 3, elevator: 12, stairs: 15 };
/** Crossing a space whose size is unknown. */
const UNKNOWN = 10;

const key = (instanceId: string, poiId: string) => `${instanceId}/${poiId}`;

/** Cheapest way from the origin to every door, with how it was reached. */
function explore(b: Building, pois: Pois, locate: Locate, from: Origin) {
  type Node = { instanceId: string; poiId: string | null; at: Point | null; cost: number; before: Node | null; way: Way | null };
  const settled = new Map<string, Node>();
  const open = new Map<string, Node>();
  /** Entering a space: the node its doors are walked to from. */
  const entries: Node[] = [];
  const walk = (a: Point | null, z: Point | null) => (a && z ? Math.hypot(a[0] - z[0], a[1] - z[1]) : UNKNOWN);
  const leaving = (node: Node) => {
    entries.push(node);
    for (const way of waysFrom(b, pois, node.instanceId)) {
      const doors = [poiAt(b, pois, way.here)!, poiAt(b, pois, way.there)!];
      if (doors.some(isRestricted)) continue;
      const to = key(way.there.instanceId, way.there.poiId);
      if (settled.has(to)) continue;
      const cost = node.cost + walk(node.at, locate(way.here.instanceId, way.here.poiId)) + PASS[way.connection.type];
      if (cost < (open.get(to)?.cost ?? Infinity)) {
        open.set(to, { instanceId: way.there.instanceId, poiId: way.there.poiId, at: locate(way.there.instanceId, way.there.poiId), cost, before: node, way });
      }
    }
  };
  leaving({ instanceId: from.instanceId, poiId: null, at: from.at, cost: 0, before: null, way: null });
  while (open.size) {
    const [id, node] = [...open].reduce((best, next) => (next[1].cost < best[1].cost ? next : best));
    open.delete(id);
    settled.set(id, node);
    leaving(node);
  }
  return {
    reach(instanceId: string, poiId: string | null): Trip | null {
      const goal = poiId ? locate(instanceId, poiId) : null;
      let best: { node: Node; cost: number } | null = null;
      for (const node of entries) {
        if (node.instanceId !== instanceId) continue;
        const cost = node.cost + (poiId ? walk(node.at, goal) : 0);
        if (!best || cost < best.cost) best = { node, cost };
      }
      if (!best) return null;
      const legs: Leg[] = [{ instanceId, poiId, way: null }];
      for (let n: Node = best.node; n.before; n = n.before) legs.unshift({ instanceId: n.before.instanceId, poiId: n.way!.here.poiId, way: n.way });
      return { legs, cost: best.cost };
    },
  };
}

export interface Router {
  /** Null when no configured connections lead there. */
  to(place: Pick<Place, 'instanceId' | 'poiId'>): Trip | null;
}

export function routerFrom(b: Building, pois: Pois, locate: Locate, from: Origin): Router {
  const found = explore(b, pois, locate, from);
  return { to: (place) => found.reach(place.instanceId, place.poiId) };
}

/** The route in words, one line per thing to do. */
export function describe(b: Building, pois: Pois, trip: Trip): { text: string; instanceId: string }[] {
  const floorOf = (id: string) => b.floors.find((f) => f.id === instanceOf(b, id)?.floorId);
  const name = (id: string) => instanceOf(b, id)?.name ?? '';
  const poi = (instanceId: string, poiId: string) => poiAt(b, pois, { instanceId, poiId })?.name ?? '';
  return trip.legs.flatMap((leg) => {
    const { instanceId, poiId, way } = leg;
    if (!way) return poiId ? [{ instanceId, text: `Go to ${poi(instanceId, poiId)}` }] : [];
    const there = way.there.instanceId;
    const floor = floorOf(there);
    const up = floor && floor.id !== floorOf(instanceId)?.id ? ` to ${floor.name}` : '';
    const pass = way.connection.type === 'elevator' ? `Take the lift${up}` : way.connection.type === 'stairs' ? `Take the stairs${up}` : `Go through the ${way.connection.type === 'door' ? 'door' : 'passage'}`;
    return [{ instanceId, text: `Head to ${poi(instanceId, way.here.poiId)}` }, { instanceId: there, text: `${pass}, into ${name(there)}` }];
  });
}

/** Stops in an order that keeps walking short: always the nearest one left. */
export function orderStops(b: Building, pois: Pois, locate: Locate, from: Origin, stops: Place[]): Place[] {
  const left = [...stops];
  const out: Place[] = [];
  let at = from;
  while (left.length) {
    const router = routerFrom(b, pois, locate, at);
    let best = -1, cost = Infinity;
    left.forEach((p, i) => {
      const c = p.instanceId === at.instanceId && !p.poiId ? 0 : (router.to(p)?.cost ?? Infinity);
      if (c < cost) [best, cost] = [i, c];
    });
    if (best < 0) break; // the rest cannot be reached
    const [next] = left.splice(best, 1);
    out.push(next);
    at = { instanceId: next.instanceId, at: next.poiId ? locate(next.instanceId, next.poiId) : at.instanceId === next.instanceId ? at.at : null };
  }
  return out;
}

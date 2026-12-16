/**
 * Turn-by-turn directions made from the route the navigation engine planned: the waypoint
 * positions and the heading change at each one. Nothing is written by hand per route.
 */
import { angleDelta, type Vec3Tuple } from '../utils/math';
import { flatDistance, progress } from '../navigation/route';
import { yawOfVector } from './transform';

export type Manoeuvre = 'start' | 'straight' | 'slight-left' | 'slight-right' | 'left' | 'right' | 'u-turn' | 'arrive';

export interface Instruction {
  kind: Manoeuvre;
  /** Index in the merged waypoint list where this manoeuvre happens. */
  waypoint: number;
  /** Where it happens, model space. */
  at: Vec3Tuple;
  /** Name shown to the user: a nearby location, else "Point n". */
  label: string;
  /** Walking distance from this waypoint to the next one, metres (0 at the end). */
  metres: number;
  text: string;
}

export interface Landmark {
  name: string;
  position: Vec3Tuple;
}

/** A change of heading under this is walking straight on. Degrees. */
const STRAIGHT = 25;
const SLIGHT = 50;
const SHARP = 135;
/** A landmark names a waypoint when it is this close. Metres. */
const NAMED_WITHIN = 2;
/** Waypoints closer than this are one point. Metres. */
const MERGE = 0.4;

export const manoeuvreOf = (change: number): Manoeuvre => {
  const size = Math.abs(change);
  const side = change > 0 ? 'left' : 'right';
  if (size < STRAIGHT) return 'straight';
  if (size < SLIGHT) return `slight-${side}`;
  if (size < SHARP) return side;
  return 'u-turn';
};

const SPEECH: Record<Manoeuvre, string> = {
  start: 'Start',
  straight: 'Continue straight',
  'slight-left': 'Bear left',
  'slight-right': 'Bear right',
  left: 'Turn left',
  right: 'Turn right',
  'u-turn': 'Turn around',
  arrive: 'Arrive',
};

const metresText = (m: number) => (m < 10 ? `${m.toFixed(1)} m` : `${Math.round(m)} m`);

/** Heading change at each waypoint is positive to the left, like the rest of the viewer. */
export function buildInstructions(path: Vec3Tuple[], unitsPerMeter: number, destination: string, landmarks: Landmark[] = []): Instruction[] {
  if (path.length < 2) return [];
  // merge points that sit on top of each other
  const points: Vec3Tuple[] = [path[0]];
  for (const p of path.slice(1)) if (flatDistance(points[points.length - 1], p) > MERGE * unitsPerMeter) points.push(p);
  if (points.length < 2) points.push(path[path.length - 1]);

  const yaw = (a: Vec3Tuple, b: Vec3Tuple) => yawOfVector(b[0] - a[0], b[2] - a[2]);
  const legs = points.slice(1).map((p, i) => flatDistance(points[i], p) / unitsPerMeter);

  // a bend smaller than "straight" does not start a new instruction: its leg joins the last
  const corners: { index: number; kind: Manoeuvre }[] = [{ index: 0, kind: 'start' }];
  for (let i = 1; i < points.length - 1; i++) {
    const kind = manoeuvreOf(angleDelta(yaw(points[i - 1], points[i]), yaw(points[i], points[i + 1])));
    if (kind !== 'straight') corners.push({ index: i, kind });
  }
  corners.push({ index: points.length - 1, kind: 'arrive' });

  // a waypoint takes the name of a nearby location, but never the destination's or a repeat
  const used = new Set<string>([destination]);
  const names = new Map<number, string>();
  const nameOf = (i: number, n: number) => {
    if (i === points.length - 1) return destination;
    const known = names.get(i);
    if (known) return known;
    let best: Landmark | null = null;
    let d = NAMED_WITHIN * unitsPerMeter;
    for (const l of landmarks) {
      const away = flatDistance(l.position, points[i]);
      if (away < d && !used.has(l.name)) {
        d = away;
        best = l;
      }
    }
    const name = best ? best.name : `Point ${n}`;
    used.add(name);
    names.set(i, name);
    return name;
  };

  corners.forEach((c, n) => nameOf(c.index, n + 1));
  return corners.map((c, n) => {
    const next = corners[n + 1];
    const metres = next ? legs.slice(c.index, next.index).reduce((a, b) => a + b, 0) : 0;
    const label = nameOf(c.index, n + 1);
    const target = next ? nameOf(next.index, n + 2) : '';
    let text: string;
    if (c.kind === 'arrive') text = `Arrive at ${destination}`;
    else if (c.kind === 'start') text = `Walk straight ${metresText(metres)} to ${target}`;
    else text = `${SPEECH[c.kind]}, then walk ${metresText(metres)} to ${target}`;
    return { kind: c.kind, waypoint: c.index, at: points[c.index], label, metres, text };
  });
}

export interface Guidance {
  /** The manoeuvre the user is walking towards. */
  next: Instruction | null;
  /** Direction to take at `next`, spoken as a short line. */
  headline: string;
  /** Metres to `next`. */
  toNext: number;
  /** Metres to the destination along the route. */
  remaining: number;
  /** Fraction of the planned route behind the user, 0 to 1. */
  done: number;
  /** Index of the planned segment the user is on. */
  segment: number;
  /** Metres from the route line. */
  off: number;
  arrived: boolean;
}

/** Where along the plan the user is, what comes next, and how far everything is. */
export function guidanceAt(path: Vec3Tuple[], instructions: Instruction[], feet: Vec3Tuple, unitsPerMeter: number, arrivedWithin = 1.2): Guidance {
  const empty: Guidance = { next: null, headline: '', toNext: 0, remaining: 0, done: 0, segment: 0, off: 0, arrived: false };
  if (path.length < 2 || !instructions.length) return empty;
  const at = progress(path, feet);
  const cumulative = [0];
  for (let i = 1; i < path.length; i++) cumulative.push(cumulative[i - 1] + flatDistance(path[i - 1], path[i]));
  const total = cumulative[cumulative.length - 1] || 1;
  const a = path[at.segment], b = path[at.segment + 1];
  const len = flatDistance(a, b) || 1;
  const t = Math.max(0, Math.min(1, ((feet[0] - a[0]) * (b[0] - a[0]) + (feet[2] - a[2]) * (b[2] - a[2])) / (len * len)));
  const along = cumulative[at.segment] + len * t;
  const remaining = (total - along) / unitsPerMeter;
  const arrived = flatDistance(feet, path[path.length - 1]) < arrivedWithin * unitsPerMeter;

  // the next manoeuvre is the first corner still ahead of the user along the route
  const cornerAlong = (i: Instruction) => {
    // waypoints were merged: find the path vertex closest to this instruction
    let best = 0;
    let d = Infinity;
    path.forEach((p, k) => {
      const away = flatDistance(p, i.at);
      if (away < d) {
        d = away;
        best = k;
      }
    });
    return cumulative[best];
  };
  let next = instructions[instructions.length - 1];
  for (const i of instructions) {
    if (i.kind === 'start') continue;
    if (cornerAlong(i) > along + 0.3 * unitsPerMeter) {
      next = i;
      break;
    }
  }
  const toNext = Math.max(0, (cornerAlong(next) - along) / unitsPerMeter);
  // "what to do at the next point" reads best as the instruction that follows the walk to it
  const headline = next.kind === 'arrive' ? `Arrive at ${next.label}` : `${SPEECH[next.kind]} at ${next.label}`;
  return { next, headline, toNext, remaining, done: Math.min(1, along / total), segment: at.segment, off: at.off / unitsPerMeter, arrived };
}

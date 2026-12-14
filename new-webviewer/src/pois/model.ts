/**
 * Stored locations and their categories. A record's position is in the model file's own
 * coordinates, so levelling or re-saving the model's view never moves a location.
 */
import { Quat, Vec3 } from 'playcanvas';
import type { Poi } from '../navigation/poi';
import type { Vec3Tuple } from '../utils/math';

export interface PoiRecord {
  id: string;
  name: string;
  category: string;
  description: string;
  position: { x: number; y: number; z: number };
  floorId: string;
  info: string;
  thumbnail: string | null;
  hidden: boolean;
  createdAt: string;
  updatedAt: string;
}

export const CATEGORIES: Record<string, string> = {
  Laboratory: '#4aa8ff',
  Classroom: '#35d07f',
  'Innovation Lab': '#ff9f43',
  'XR Lab': '#b58cff',
  Office: '#9fb4c7',
  'Meeting Room': '#2fd6c6',
  Cafeteria: '#ffd23f',
  Auditorium: '#ff6fa5',
  Reception: '#7ee0ff',
  Restroom: '#8d9bff',
  Staircase: '#c8a27a',
  Elevator: '#d7e36b',
  Other: '#e8eaee',
};

const EXTRA = ['#ff5470', '#6ee7a8', '#f49ac2', '#a3d977', '#ffb4a2'];

/** Custom categories get a stable colour from their name. */
export function colorOf(category: string): string {
  if (CATEGORIES[category]) return CATEGORIES[category];
  let h = 0;
  for (const c of category) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return EXTRA[h % EXTRA.length];
}

export const newPoiId = () => `poi_${crypto.randomUUID()}`;

const turn = (q: Quat, p: ArrayLike<number>): Vec3Tuple => {
  const v = q.transformVector(new Vec3(p[0], p[1], p[2]));
  return [v.x, v.y, v.z];
};

/** @param frame rotation from the model file's coordinates to the viewer's world */
export function toPoi(r: PoiRecord, frame: Quat): Poi {
  const { position, ...rest } = r;
  return { ...rest, level: 0, position: turn(frame, [position.x, position.y, position.z]) };
}

export function toRecord(p: Poi, frame: Quat): PoiRecord {
  const [x, y, z] = turn(frame.clone().invert(), p.position);
  return {
    id: p.id,
    name: p.name.trim(),
    category: p.category.trim() || 'Other',
    description: p.description ?? '',
    position: { x, y, z },
    floorId: p.floorId ?? '',
    info: p.info ?? '',
    thumbnail: p.thumbnail ?? null,
    hidden: !!p.hidden,
    createdAt: p.createdAt ?? '',
    updatedAt: p.updatedAt ?? '',
  };
}

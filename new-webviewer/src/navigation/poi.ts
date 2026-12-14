/** Points of interest: plain data, searchable, independent of rendering. No built-in data. */
import type { Vec3Tuple } from '../utils/math';

export interface Poi {
  id: string;
  name: string;
  /** Location of the thing, world space. */
  position: Vec3Tuple;
  /** Floor / storey number. */
  level: number;
  category: string;
  /** Where a visitor should end up; defaults to `position`. `yaw` faces them on arrival. */
  destination?: { position: Vec3Tuple; yaw?: number };
  description?: string;
  /** Floor name or id, as typed by the administrator. */
  floorId?: string;
  info?: string;
  /** Small data: image. */
  thumbnail?: string | null;
  /** Kept, but not shown to visitors. */
  hidden?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface PoiFile {
  version: 1;
  pois: Poi[];
}

const isPoint = (p: unknown): p is Vec3Tuple => Array.isArray(p) && p.length === 3 && p.every((v) => Number.isFinite(v));

export function parsePois(text: string): Poi[] {
  const data = JSON.parse(text) as PoiFile;
  if (data?.version !== 1 || !Array.isArray(data.pois)) throw new Error('Not a locations file (expected version 1 with pois).');
  const ids = new Set<string>();
  return data.pois.map((p, i) => {
    if (typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name) throw new Error(`Location ${i} needs an id and a name.`);
    if (ids.has(p.id)) throw new Error(`Duplicate location id "${p.id}".`);
    ids.add(p.id);
    if (!isPoint(p.position)) throw new Error(`Location "${p.name}" needs a position [x, y, z].`);
    if (p.destination && !isPoint(p.destination.position)) throw new Error(`Location "${p.name}" has an invalid destination.`);
    return { ...p, level: Number.isFinite(p.level) ? p.level : 0, category: p.category || 'other' };
  });
}

export function searchPois(pois: Poi[], query: string): Poi[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return pois;
  return pois.filter((p) => {
    const text = `${p.name} ${p.category}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

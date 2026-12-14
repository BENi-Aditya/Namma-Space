/**
 * The authored walkable data says where one can walk, but assumes a flat floor at a nominal
 * height. A reconstruction's floor is often offset or sloped, and a proxy floor that sits
 * below the visible one sends every click too far. Fit the real floor from the splats.
 */
import { percentile } from '../utils/math';
import { categoryIndex, type SpatialMesh } from './types';
import { Bvh } from './bvh';

/** y = ax * x + az * z + c (viewer space). */
export interface FloorPlane {
  ax: number;
  az: number;
  c: number;
}

export const heightOn = (p: FloorPlane, x: number, z: number) => p.ax * x + p.az * z + p.c;

const TILES = 14;

/**
 * Densest layer per floor tile, then a robust plane through those heights.
 * @param points splat centres, viewer space
 * @param nominalY the authored floor height
 * @param eye eye height above the floor, world units; sets the search band
 * @param inside is (x, z) part of the walkable area?
 */
export function fitFloorPlane(
  points: Float32Array,
  nominalY: number,
  eye: number,
  inside: (x: number, z: number) => boolean,
): FloorPlane | null {
  const low = nominalY - eye * 0.6;
  const high = nominalY + eye * 0.75;
  const band: number[] = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const stride = Math.max(1, Math.floor(points.length / 3 / 120_000));
  for (let i = 0; i < points.length; i += 3 * stride) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    if (y < low || y > high || !inside(x, z)) continue;
    band.push(x, y, z);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  if (band.length < 600) return null;

  const size = Math.max(maxX - minX, maxZ - minZ) / TILES || 1;
  const tiles = new Map<number, number[]>();
  for (let i = 0; i < band.length; i += 3) {
    const key = Math.floor((band[i] - minX) / size) * 1000 + Math.floor((band[i + 2] - minZ) / size);
    let tile = tiles.get(key);
    if (!tile) tiles.set(key, (tile = []));
    tile.push(i);
  }

  const BINS = 40;
  const width = (high - low) / BINS;
  const peaks: { x: number; y: number; z: number; w: number }[] = [];
  for (const tile of tiles.values()) {
    if (tile.length < 30) continue;
    const histogram = new Array<number>(BINS).fill(0);
    for (const i of tile) histogram[Math.min(BINS - 1, Math.floor((band[i + 1] - low) / width))]++;
    const best = histogram.indexOf(Math.max(...histogram));
    const near = tile.filter((i) => Math.abs(band[i + 1] - (low + (best + 0.5) * width)) <= width * 1.5);
    const mean = (k: number) => near.reduce((s, i) => s + band[i + k], 0) / near.length;
    peaks.push({ x: mean(0), y: mean(1), z: mean(2), w: Math.sqrt(near.length) });
  }
  if (peaks.length < 4) return null;

  // iteratively reweighted least squares: furniture tops fall out as outliers
  const median = percentile(Float32Array.from(peaks.map((p) => p.y)).sort(), 0.5);
  let plane: FloorPlane = { ax: 0, az: 0, c: median };
  for (let round = 0; round < 8; round++) {
    let sw = 0, sx = 0, sz = 0, sy = 0, sxx = 0, sxz = 0, szz = 0, sxy = 0, szy = 0;
    for (const p of peaks) {
      const r = Math.abs(p.y - heightOn(plane, p.x, p.z));
      const w = p.w / (1 + (r / (eye * 0.08)) ** 2);
      sw += w; sx += w * p.x; sz += w * p.z; sy += w * p.y;
      sxx += w * p.x * p.x; sxz += w * p.x * p.z; szz += w * p.z * p.z;
      sxy += w * p.x * p.y; szy += w * p.z * p.y;
    }
    const cxx = sxx - (sx * sx) / sw, cxz = sxz - (sx * sz) / sw, czz = szz - (sz * sz) / sw;
    const cxy = sxy - (sx * sy) / sw, czy = szy - (sz * sy) / sw;
    const det = cxx * czz - cxz * cxz;
    if (Math.abs(det) < 1e-12) break;
    const ax = (cxy * czz - czy * cxz) / det;
    const az = (czy * cxx - cxy * cxz) / det;
    plane = { ax, az, c: (sy - ax * sx - az * sz) / sw };
  }
  // a floor is never steep; a steep fit means the peaks were not the floor
  if (Math.hypot(plane.ax, plane.az) > 0.18) return { ax: 0, az: 0, c: median };
  return plane;
}

/** Move a mesh built on a flat floor at `nominalY` onto the fitted plane. */
export function tiltMesh(mesh: SpatialMesh, nominalY: number, plane: FloorPlane): SpatialMesh {
  const positions = Float32Array.from(mesh.positions);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i + 1] += heightOn(plane, positions[i], positions[i + 2]) - nominalY;
  }
  return { positions, categories: mesh.categories };
}

/** Refit a walkable mesh to the visible floor. Returns it unchanged when unsure. */
export function alignToFloor(mesh: SpatialMesh, unitsPerMeter: number, points: Float32Array): SpatialMesh {
  const floor = categoryIndex('floor');
  let nominal: number | null = null;
  for (let t = 0; t < mesh.categories.length && nominal === null; t++) {
    if (mesh.categories[t] === floor) nominal = mesh.positions[t * 9 + 1];
  }
  if (nominal === null) return mesh;
  const bvh = new Bvh(mesh.positions);
  const top = nominal + unitsPerMeter * 0.5;
  const inside = (x: number, z: number) => bvh.raycast([x, top, z], [0, -1, 0], unitsPerMeter, (t) => mesh.categories[t] === floor) !== null;
  const plane = fitFloorPlane(points, nominal, unitsPerMeter * 1.6, inside);
  return plane ? tiltMesh(mesh, nominal, plane) : mesh;
}

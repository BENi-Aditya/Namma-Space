/**
 * Convert library data to viewer space. The old viewer drew the raw PLY with the model's
 * transform M (position, rotation, scale) and treated `cameraUp` as up. The new viewer only
 * ROTATES the splats (U * R, where U turns cameraUp into +Y), so old world points p map to
 * U * (p - position) / scale.
 */
import { Quat, Vec3 } from 'playcanvas';
import type { CameraPose } from '../camera/CameraController';
import { forwardOf } from '../camera/CameraController';
import type { Poi } from '../navigation/poi';
import type { Orientation, UpAxis } from '../scene/orientation';
import { categoryIndex, type Category, type SpatialMesh } from '../spatial/types';
import { DEG, type Vec3Tuple } from '../utils/math';
import type { BoundaryGrid, LegacyViewState, ModelEntry, PoiConfig } from './manifest';

const AGENT_EYE = 1.6;

export const upAxisOf = (m: ModelEntry): UpAxis => (m.cameraUp?.[2] === 1 ? '+z' : '+y');

const upQuat = (up: UpAxis) => new Quat().setFromEulerAngles(up === '+z' ? -90 : 0, 0, 0);

/** three.js 'XYZ' Euler angles (radians) to a quaternion: Rx * Ry * Rz. */
export function quatFromXYZ(x: number, y: number, z: number): Quat {
  const axis = (ax: number, ay: number, az: number, a: number) => new Quat().setFromAxisAngle(new Vec3(ax, ay, az), a / DEG);
  return new Quat().mul2(axis(1, 0, 0, x), axis(0, 1, 0, y)).mul(axis(0, 0, 1, z));
}

export function xyzFromQuat(q: Quat): { x: number; y: number; z: number } {
  const { x, y, z, w } = q;
  const m13 = 2 * (x * z + w * y);
  const clamped = Math.max(-1, Math.min(1, m13));
  if (Math.abs(clamped) < 0.9999999) {
    return {
      x: Math.atan2(2 * (w * x - y * z), 1 - 2 * (x * x + y * y)),
      y: Math.asin(clamped),
      z: Math.atan2(2 * (w * z - x * y), 1 - 2 * (y * y + z * z)),
    };
  }
  return { x: Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z)), y: Math.asin(clamped), z: 0 };
}

export function orientationOf(m: ModelEntry): Orientation {
  const r = m.viewState?.rotation;
  const q = r ? quatFromXYZ(r.x, r.y, r.z) : new Quat();
  return { up: upAxisOf(m), tiltX: 0, tiltZ: 0, model: [q.x, q.y, q.z, q.w] };
}

export function toViewer(m: ModelEntry): (p: ArrayLike<number>) => Vec3Tuple {
  const u = upQuat(upAxisOf(m));
  const t = m.viewState?.position ?? { x: 0, y: 0, z: 0 };
  const s = m.viewState?.scale || 1;
  return (p) => {
    const v = u.transformVector(new Vec3((p[0] - t.x) / s, (p[1] - t.y) / s, (p[2] - t.z) / s));
    return [v.x, v.y, v.z];
  };
}

/** Field of view: the old value is vertical; the viewer applies fov to the longer axis. */
export const toLongAxisFov = (vertical: number, aspect: number) =>
  aspect > 1 ? (2 * Math.atan(Math.tan((vertical * DEG) / 2) * aspect)) / DEG : vertical;
export const toVerticalFov = (fov: number, aspect: number) =>
  aspect > 1 ? (2 * Math.atan(Math.tan((fov * DEG) / 2) / aspect)) / DEG : fov;

export function startPose(m: ModelEntry, aspect: number): CameraPose | null {
  const camera = m.viewState?.camera;
  if (!camera) return null;
  const map = toViewer(m);
  const eye = map(camera.position);
  const target = map(camera.target);
  const d = target.map((v, i) => v - eye[i]);
  const length = Math.hypot(...d);
  if (!(length > 1e-9)) return null;
  return {
    position: eye,
    yaw: Math.atan2(-d[0], -d[2]) / DEG,
    pitch: Math.asin(d[1] / length) / DEG,
    fov: Math.min(105, toLongAxisFov(camera.fov, aspect)),
  };
}

/** Write a viewer pose back in the library's saved-view format (used by /api/view-state). */
export function toViewState(m: ModelEntry, pose: CameraPose, orientation: Orientation, crop: CropPercent, aspect: number): LegacyViewState {
  const u = upQuat(upAxisOf(m));
  const inverseU = u.clone().invert();
  const t = m.viewState?.position ?? { x: 0, y: 0, z: 0 };
  const s = m.viewState?.scale || 1;
  const back = (p: ArrayLike<number>) => {
    const v = inverseU.transformVector(new Vec3(p[0], p[1], p[2]));
    return [v.x * s + t.x, v.y * s + t.y, v.z * s + t.z];
  };
  const f = forwardOf(pose.yaw, pose.pitch);
  const look = new Quat().setFromEulerAngles(pose.pitch, pose.yaw, 0);
  const quaternion = new Quat().mul2(inverseU, look);

  // fold any levelling done in the viewer into the model rotation
  const tilt = new Quat().setFromEulerAngles(orientation.tiltX, 0, orientation.tiltZ);
  const base = orientation.model ? new Quat(...orientation.model) : new Quat();
  const rotation = xyzFromQuat(new Quat().mul2(inverseU, tilt).mul(u).mul(base));

  return {
    display: { grid: false, speed: '7', light: '1.2' },
    material: { color: '#d4d4d8', roughness: '0.4', metalness: '0.1', wireframe: false },
    ...m.viewState,
    modelId: m.id,
    version: 1,
    assetType: m.defaultAsset ?? 'gaussian',
    position: t,
    scale: s,
    rotation,
    crop: { ...crop, enabled: true, showHelper: false },
    camera: {
      position: back(pose.position),
      target: back(pose.position.map((v, i) => v + f[i])),
      quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
      fov: toVerticalFov(pose.fov, aspect),
      near: 0.01,
      far: 1000,
      zoom: 1,
    },
  };
}

export type CropPercent = Record<'xMin' | 'xMax' | 'yMin' | 'yMax' | 'zMin' | 'zMax', string>;
export const NO_CROP: CropPercent = { xMin: '0', xMax: '100', yMin: '0', yMax: '100', zMin: '0', zMax: '100' };

export function cropOf(m: ModelEntry): CropPercent {
  const c = m.viewState?.crop;
  return c && c.enabled ? { xMin: c.xMin, xMax: c.xMax, yMin: c.yMin, yMax: c.yMax, zMin: c.zMin, zMax: c.zMax } : NO_CROP;
}

/**
 * The old viewer cropped splats against a nominal box in file coordinates, not their real
 * bounds: the manifest's `bounds`, else 30 units a side. Saved percentages refer to it.
 */
export function cropFrame(m: ModelEntry): { min: Vec3Tuple; max: Vec3Tuple } {
  const size = m.bounds ?? [30, 30, 30];
  return { min: size.map((v) => -v / 2) as Vec3Tuple, max: size.map((v) => v / 2) as Vec3Tuple };
}

/** Crop percentages -> a box in file coordinates, or null when nothing is cropped. */
export function cropBox(crop: CropPercent, min: Vec3Tuple, max: Vec3Tuple): { min: Vec3Tuple; max: Vec3Tuple } | null {
  if (Object.entries(NO_CROP).every(([k, v]) => Number(crop[k as keyof CropPercent]) === Number(v))) return null;
  const axis = (i: number, a: string, b: string) => {
    const lo = Math.min(Number(a), Number(b)) / 100;
    const hi = Math.max(Number(a), Number(b)) / 100;
    return [min[i] + (max[i] - min[i]) * lo, min[i] + (max[i] - min[i]) * hi];
  };
  const x = axis(0, crop.xMin, crop.xMax);
  const y = axis(1, crop.yMin, crop.yMax);
  const z = axis(2, crop.zMin, crop.zMax);
  return { min: [x[0], y[0], z[0]], max: [x[1], y[1], z[1]] };
}

/** Old walkable grid -> floor, walls at its edges, and a ceiling. */
export function geometryFromGrid(m: ModelEntry, grid: BoundaryGrid): { mesh: SpatialMesh; unitsPerMeter: number } {
  const bytes = Uint8Array.from(atob(grid.walkableBits), (c) => c.charCodeAt(0));
  const walkable = (r: number, c: number) => {
    if (r < 0 || c < 0 || r >= grid.rows || c >= grid.cols) return false;
    const bit = r * grid.cols + c;
    return ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1) === 1;
  };
  const scale = m.viewState?.scale || 1;
  // the grid was authored with its own eye height, which fixes the real-world scale
  const unitsPerMeter = (grid.eyeHeightMin + grid.eyeHeightMax) / 2 / AGENT_EYE / scale;
  const map = toViewer(m);
  const floor = grid.floorZ;
  const top = floor + 3 * unitsPerMeter * scale;
  const raw = grid.heights ? Uint8Array.from(atob(grid.heights), (c) => c.charCodeAt(0)) : null;
  const offsets = raw ? new Int16Array(raw.buffer) : null;
  const level = (r: number, c: number) => floor + (offsets ? offsets[r * grid.cols + c] * grid.heightStep! : 0);
  const rise = 3 * unitsPerMeter * scale;

  const positions: number[] = [];
  const categories: number[] = [];
  const quad = (category: Category, a: number[], b: number[], c: number[], d: number[]) => {
    for (const tri of [[a, b, c], [a, c, d]]) {
      for (const p of tri) positions.push(...map(p));
      categories.push(categoryIndex(category));
    }
  };
  const x = (c: number) => grid.origin[0] + c * grid.cellSize;
  const y = (r: number) => grid.origin[1] + r * grid.cellSize;

  // floor and ceiling: one strip per run of cells
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      if (!walkable(r, c)) continue;
      let end = c;
      while (walkable(r, end + 1) && level(r, end + 1) === level(r, c)) end++;
      // a stepped floor has no single ceiling height, and needs none
      const layers: [Category, number][] = offsets ? [['floor', level(r, c)]] : [['floor', floor], ['ceiling', top]];
      for (const [category, z] of layers) {
        quad(category, [x(c), y(r), z], [x(end + 1), y(r), z], [x(end + 1), y(r + 1), z], [x(c), y(r + 1), z]);
      }
      c = end;
    }
  }
  // a stepped floor gets a wall on each open edge, at that cell's own height
  if (offsets) {
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        if (!walkable(r, c)) continue;
        const z = level(r, c);
        const edge = (a: number[], b: number[]) => quad('wall', [...a, z], [...b, z], [...b, z + rise], [...a, z + rise]);
        if (!walkable(r - 1, c)) edge([x(c), y(r)], [x(c + 1), y(r)]);
        if (!walkable(r + 1, c)) edge([x(c), y(r + 1)], [x(c + 1), y(r + 1)]);
        if (!walkable(r, c - 1)) edge([x(c), y(r)], [x(c), y(r + 1)]);
        if (!walkable(r, c + 1)) edge([x(c + 1), y(r)], [x(c + 1), y(r + 1)]);
      }
    }
    return { mesh: { positions: new Float32Array(positions), categories: new Uint8Array(categories) }, unitsPerMeter };
  }
  // walls: merged edges between walkable and blocked cells
  const wall = (a: number[], b: number[]) => quad('wall', [...a, floor], [...b, floor], [...b, top], [...a, top]);
  for (let r = 0; r <= grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const edge = () => walkable(r, c) !== walkable(r - 1, c);
      if (!edge()) continue;
      const start = c;
      while (c + 1 < grid.cols && walkable(r, c + 1) !== walkable(r - 1, c + 1)) c++;
      wall([x(start), y(r)], [x(c + 1), y(r)]);
    }
  }
  for (let c = 0; c <= grid.cols; c++) {
    for (let r = 0; r < grid.rows; r++) {
      if (walkable(r, c) === walkable(r, c - 1)) continue;
      const start = r;
      while (r + 1 < grid.rows && walkable(r + 1, c) !== walkable(r + 1, c - 1)) r++;
      wall([x(c), y(start)], [x(c), y(r + 1)]);
    }
  }
  return { mesh: { positions: new Float32Array(positions), categories: new Uint8Array(categories) }, unitsPerMeter };
}

export function poisOf(m: ModelEntry, config: PoiConfig): Poi[] {
  const map = toViewer(m);
  return (config.pois ?? []).map((p) => ({ id: p.id, name: p.name, level: 0, category: m.name, position: map(p.position) }));
}

/** Shortest route through a hand-authored waypoint graph, in viewer space. */
export function graphRoute(m: ModelEntry, graph: NonNullable<PoiConfig['navGraph']>, from: Vec3Tuple, targetId: string): Vec3Tuple[] | null {
  if (!graph.nodes[targetId]) return null;
  const map = toViewer(m);
  const nodes = new Map(Object.entries(graph.nodes).map(([id, p]) => [id, map(p)]));
  const distance = (a: Vec3Tuple, b: Vec3Tuple) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const cost = new Map<string, number>();
  const previous = new Map<string, string>();
  let start = '';
  for (const [id, p] of nodes) if (!start || distance(from, p) < distance(from, nodes.get(start)!)) start = id;
  cost.set(start, 0);
  const open = new Set(nodes.keys());
  while (open.size) {
    let current = '';
    for (const id of open) if (cost.has(id) && (!current || cost.get(id)! < cost.get(current)!)) current = id;
    if (!current) return null;
    open.delete(current);
    if (current === targetId) break;
    for (const [a, b] of graph.edges ?? []) {
      const next = a === current ? b : b === current ? a : null;
      if (!next || !open.has(next) || !nodes.has(next)) continue;
      const total = cost.get(current)! + distance(nodes.get(current)!, nodes.get(next)!);
      if (total < (cost.get(next) ?? Infinity)) {
        cost.set(next, total);
        previous.set(next, current);
      }
    }
  }
  if (!cost.has(targetId)) return null;
  const route = [nodes.get(targetId)!];
  for (let id = targetId; previous.has(id); id = previous.get(id)!) route.unshift(nodes.get(previous.get(id)!)!);
  return route;
}

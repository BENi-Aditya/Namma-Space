/** The Namma Space model library (apps/viewer/models.json) and its saved-view format. */
export interface LegacyViewState {
  modelId?: string;
  camera?: { position: number[]; quaternion: number[]; target: number[]; fov: number; near: number; far: number; zoom: number };
  rotation?: { x: number; y: number; z: number };
  position?: { x: number; y: number; z: number };
  scale?: number;
  crop?: Record<'xMin' | 'xMax' | 'yMin' | 'yMax' | 'zMin' | 'zMax', string> & { enabled: boolean; showHelper?: boolean };
  [key: string]: unknown;
}

export interface ModelEntry {
  id: string;
  name: string;
  method?: string;
  splat?: string;
  pointcloud?: string;
  defaultAsset?: string;
  cameraUp?: number[];
  /** Nominal size used by saved crop percentages. */
  bounds?: [number, number, number];
  boundaryConfig?: string;
  poiConfig?: string;
  viewState?: LegacyViewState;
}

export interface Manifest {
  latest?: string;
  models: ModelEntry[];
}

/** The old walkable grid: bit-packed cells in the model's world X/Y, Z up. */
export interface BoundaryGrid {
  floorZ: number;
  eyeHeightMin: number;
  eyeHeightMax: number;
  cellSize: number;
  origin: [number, number];
  cols: number;
  rows: number;
  walkableBits: string;
  /** Stepped floors: int16 per cell, in `heightStep` units above `floorZ` (base64). */
  heights?: string;
  heightStep?: number;
  /** Metres; narrower than usual where the free lanes are tight. */
  bodyRadius?: number;
  navPoints?: { x: number; y: number }[];
}

export interface PoiConfig {
  pois?: { id: string; name: string; position: [number, number, number] }[];
  navGraph?: { nodes: Record<string, [number, number, number]>; edges?: [string, string][] };
}

export const assetOf = (m: ModelEntry) =>
  (m.defaultAsset === 'pointcloud' ? m.pointcloud : m.splat) ?? m.splat ?? m.pointcloud ?? null;

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

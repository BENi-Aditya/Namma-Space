/** Fetch a library model: its splat file and everything saved alongside it. */
import { geometryFromGrid, poisOf } from './convert';
import { assetOf, fetchJson, type BoundaryGrid, type Manifest, type ModelEntry, type PoiConfig } from './manifest';
import { HiddenFinder, type HiddenSplats } from '../cleanup/hidden';
import type { Poi } from '../navigation/poi';
import type { PoiRecord } from '../pois/model';
import type { SpatialMesh } from '../spatial/types';

export interface LibraryScene {
  model: ModelEntry;
  geometry: { mesh: SpatialMesh; unitsPerMeter: number; name: string; stepped?: boolean; bodyRadius?: number } | null;
  pois: Poi[];
  navGraph: PoiConfig['navGraph'] | null;
  /** Authored places to stand, in the library's own coordinates. */
  navPoints: [number, number, number][];
  /** Locations saved for this model, or null when none have been saved yet. */
  saved?: PoiRecord[] | null;
  /** Why the saved locations could not be read; editing is then off. */
  savedError?: string;
  /** Room names approved in the Model Editor, in the model file's coordinates. */
  rooms?: { name: string; position: { x: number; y: number } }[];
  /** Outer blobs an approved Automate version hides in the overview. */
  hidden?: HiddenSplats | null;
  /** Where those blobs are, once the model is downloaded. */
  blobs?: Float32Array | null;
}

/** What was approved in the Model Editor; absent means the built-in setup. */
interface ApprovedSetup {
  boundary?: string;
  hidden?: string;
  runId?: string;
  rooms?: LibraryScene['rooms'];
}

/** The model's saved locations: null when there is no file yet. */
async function savedPois(id: string, signal?: AbortSignal): Promise<PoiRecord[] | null> {
  const response = await fetch(`pois/${encodeURIComponent(id)}.json`, { cache: 'no-store', signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as { pois?: PoiRecord[] };
  if (!Array.isArray(data.pois)) throw new Error('not a locations file');
  return data.pois;
}

export interface LibraryPoi {
  modelId: string;
  modelName: string;
  poiId: string;
  name: string;
}

export async function loadManifest(): Promise<Manifest | null> {
  try {
    return await fetchJson<Manifest>('models.json');
  } catch {
    return null;
  }
}

/**
 * A viewer server started before blob removal existed saves an approval without it. The
 * review still records that it was accepted, so use the run's own result.
 */
async function acceptedBlobs(id: string, approved: ApprovedSetup | null, signal?: AbortSignal): Promise<string | undefined> {
  if (!approved?.runId || approved.hidden || !/^[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$/.test(approved.runId)) return undefined;
  const run = `spatial/${encodeURIComponent(id)}/runs/${approved.runId}`;
  const review = await fetch(`${run}/review.json`, { cache: 'no-store', signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return review?.accept?.cleanup === 'accept' ? `${run}/hidden.json` : undefined;
}

/** @param preview a hidden-splats file of an Automate run that is not approved yet */
export async function loadScene(model: ModelEntry, signal?: AbortSignal, preview?: string): Promise<LibraryScene> {
  const optional = async <T>(path: string | undefined) => {
    if (!path) return null;
    try {
      return await fetchJson<T>(path, signal);
    } catch (err) {
      console.warn(`Could not load ${path}:`, err);
      return null;
    }
  };
  let savedError: string | undefined;
  const approved = await fetch(`spatial/${encodeURIComponent(model.id)}/approved.json`, { cache: 'no-store', signal })
    .then((r) => (r.ok ? (r.json() as Promise<ApprovedSetup>) : null))
    .catch(() => null);
  // approved in this browser by Automate on a site with no server
  let mine: { boundary?: BoundaryGrid; hidden?: HiddenSplats; rooms?: LibraryScene['rooms'] } | null = null;
  try {
    mine = JSON.parse(localStorage.getItem(`namma.spatial:${model.id}`) ?? 'null');
  } catch {
    // unreadable or unavailable: use what is published
  }
  const [grid, locations, saved, hidden] = await Promise.all([
    mine?.boundary ? Promise.resolve(mine.boundary) : optional<BoundaryGrid>(approved?.boundary ?? model.boundaryConfig),
    optional<PoiConfig>(model.poiConfig),
    savedPois(model.id, signal).catch((err) => {
      console.warn('Could not load the saved locations:', err);
      savedError = 'The saved locations could not be loaded. Reload the page before editing.';
      return null;
    }),
    mine?.hidden ? Promise.resolve(mine.hidden) : optional<HiddenSplats>(preview ?? approved?.hidden ?? (await acceptedBlobs(model.id, approved, signal))),
  ]);
  return {
    model,
    hidden,
    saved,
    savedError,
    rooms: mine?.rooms ?? approved?.rooms,
    geometry: grid ? { ...geometryFromGrid(model, grid), name: `${model.name} walkable area`, stepped: !!grid.heights, bodyRadius: grid.bodyRadius } : null,
    pois: locations ? poisOf(model, locations) : [],
    navGraph: locations?.navGraph ?? null,
    navPoints: [
      ...(grid?.navPoints ?? []).map((p): [number, number, number] => [p.x, p.y, grid!.floorZ]),
      ...Object.values(locations?.navGraph?.nodes ?? {}),
    ],
  };
}

/** @param hidden outer blobs to look out for; their positions come back with the file */
export async function downloadModel(model: ModelEntry, onProgress: (percent: number) => void, signal: AbortSignal, hidden?: HiddenSplats | null): Promise<{ file: File; blobs: Float32Array | null }> {
  const asset = assetOf(model);
  if (!asset) throw new Error(`"${model.name}" has no viewable export.`);
  // a large download can be dropped once by a busy machine; try again before giving up
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(asset, { signal });
    } catch (err) {
      if (signal.aborted || attempt > 1) {
        throw new Error('The viewer server is not responding. Running locally? Start start-viewer.ps1, then reload this page.', { cause: err });
      }
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`The model file is missing (HTTP ${response.status}): ${asset}`);
    const total = Number(response.headers.get('content-length')) || 0;
    let received = 0;
    try {
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      const finder = hidden ? new HiddenFinder(hidden, total) : null;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        finder?.push(value);
        chunks.push(value);
        received += value.byteLength;
        if (total) onProgress(Math.round((received / total) * 100));
      }
      if (total && received < total) throw new Error('incomplete');
      return { file: new File(chunks, `${model.id}.ply`), blobs: finder?.positions() ?? null };
    } catch (err) {
      if (signal.aborted || attempt > 1) {
        const size = Math.round((total || received) / 1e6);
        throw new Error(`The download of this ${size} MB model was interrupted. Low disk space or memory can cause this: free some up, close other tabs and reload.`, { cause: err });
      }
    }
  }
}

/** Locations of every model, so search can jump between spaces. */
export async function locationIndex(manifest: Manifest): Promise<LibraryPoi[]> {
  const lists = await Promise.all(
    manifest.models.map(async (m) => {
      try {
        const saved = await savedPois(m.id);
        if (saved) return saved.filter((p) => !p.hidden).map((p) => ({ modelId: m.id, modelName: m.name, poiId: p.id, name: p.name }));
        if (!m.poiConfig) return [];
        const config = await fetchJson<PoiConfig>(m.poiConfig);
        return (config.pois ?? []).map((p) => ({ modelId: m.id, modelName: m.name, poiId: p.id, name: p.name }));
      } catch {
        return [];
      }
    }),
  );
  return lists.flat();
}

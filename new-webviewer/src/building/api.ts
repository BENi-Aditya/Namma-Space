/**
 * Buildings are kept by the local studio server (apps/viewer/buildings). Without it, or with a
 * server started before the Super Editor existed, they stay in this browser.
 */
import { HiddenFinder } from '../cleanup/hidden';
import { orientationOf } from '../library/convert';
import { downloadModel, loadScene } from '../library/loadModel';
import { assetOf, fetchJson, type Manifest, type ModelEntry } from '../library/manifest';
import { toRecord, type PoiRecord } from '../pois/model';
import { orientationQuat } from '../scene/orientation';
import { guessSpace, type Building, type Space } from './model';

export interface BuildingSummary {
  id: string;
  name: string;
  description: string;
  floors: number;
  spaces: number;
  models: string[];
  updatedAt: string;
  rev: number;
  publishedAt: string | null;
  publishedRev: number | null;
  /** Only in this browser. */
  local?: boolean;
}

/** The building changed elsewhere since it was read. */
export class ConflictError extends Error {}

let token: string | null = null;

async function studioToken(fresh: boolean): Promise<string | null> {
  if (token && !fresh) return token;
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    token = response.ok ? ((await response.json()).token ?? null) : null;
  } catch {
    token = null;
  }
  return token;
}

export async function send<T>(body: object): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const key = await studioToken(attempt > 0);
    const response = key
      ? await fetch('/api/buildings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Namma-Token': key },
          body: JSON.stringify(body),
        }).catch(() => null)
      : null;
    if (!response) throw new Error('The viewer server is not responding.');
    // the token changes when the server restarts
    if (response.status === 403 && !attempt) continue;
    const data = await response.json().catch(() => null);
    if (response.status === 409) throw new ConflictError(data?.error);
    if (!response.ok) throw new Error(data?.error ?? `The server refused the change (HTTP ${response.status}).`);
    return data as T;
  }
}

// ---- this browser's copy ----------------------------------------------------------

const PREFIX = 'rr.building:';
interface LocalCopy {
  building: Building;
  /** Not on the server yet. */
  dirty: boolean;
}

export function readLocal(id: string): LocalCopy | null {
  try {
    return JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null');
  } catch {
    return null;
  }
}

export function writeLocal(building: Building, dirty: boolean): boolean {
  try {
    localStorage.setItem(PREFIX + building.id, JSON.stringify({ building, dirty }));
    return true;
  } catch {
    return false;
  }
}

export function removeLocal(id: string) {
  try {
    localStorage.removeItem(PREFIX + id);
  } catch {
    // storage unavailable
  }
}

function localCopies(): LocalCopy[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).flatMap((k) => readLocal(k.slice(PREFIX.length)) ?? []);
  } catch {
    return [];
  }
}

// ---- reading ------------------------------------------------------------------------

/** Every building, and whether a server is there to keep them. */
export async function listBuildings(): Promise<{ server: boolean; buildings: BuildingSummary[] }> {
  let remote: BuildingSummary[] | null = null;
  try {
    remote = (await fetchJson<{ buildings: BuildingSummary[] }>('/api/buildings')).buildings;
  } catch {
    // no server, or one without buildings
  }
  const buildings = [...(remote ?? [])];
  for (const { building: b } of localCopies()) {
    // one that was on the server and is gone from there was deleted
    if (buildings.some((r) => r.id === b.id) || (remote && b.rev > 0)) continue;
    buildings.push({
      id: b.id, name: b.name, description: b.description, floors: b.floors.length, spaces: b.instances.length,
      models: [...new Set(b.instances.map((i) => i.modelId))], updatedAt: b.updatedAt ?? '', rev: b.rev, publishedAt: null, publishedRev: null, local: true,
    });
  }
  return { server: !!remote, buildings };
}

/** The draft to edit: the server's, or this browser's when it has changes the server lacks. */
export async function openDraft(id: string): Promise<{ building: Building; dirty: boolean }> {
  const mine = readLocal(id);
  const saved = await fetchJson<Building>(`/api/building?id=${encodeURIComponent(id)}`).catch(() => null);
  if (saved && !(mine?.dirty && mine.building.rev === saved.rev)) return { building: saved, dirty: false };
  if (mine) return { building: mine.building, dirty: mine.dirty };
  throw new Error('This building could not be found.');
}

/** What visitors see; `draft` is the editor's preview. */
export async function openForVisit(id: string, draft: boolean): Promise<Building> {
  if (draft) return (await openDraft(id)).building;
  return fetchJson<Building>(`buildings/published/${encodeURIComponent(id)}.json`).catch(() => {
    throw new Error('This building has not been published.');
  });
}

/** The library, and which of its models can really be opened. */
export async function loadLibrary(): Promise<{ models: ModelEntry[]; ready: Set<string> }> {
  try {
    const data = await fetchJson<{ models: (ModelEntry & { ready?: boolean })[] }>('/api/models');
    return { models: data.models, ready: new Set(data.models.filter((m) => m.ready).map((m) => m.id)) };
  } catch {
    const data = await fetchJson<Manifest>('models.json');
    const found = await Promise.all(
      data.models.map(async (m) => {
        const asset = assetOf(m);
        return !!asset && (await fetch(asset, { method: 'HEAD' }).then((r) => r.ok, () => false));
      }),
    );
    return { models: data.models, ready: new Set(data.models.filter((_, i) => found[i]).map((m) => m.id)) };
  }
}

const spaces = new Map<string, Promise<Space>>();
export function loadSpace(model: ModelEntry): Promise<Space> {
  let found = spaces.get(model.id);
  if (!found) {
    found = fetchJson<Space>(`/api/space?model=${encodeURIComponent(model.id)}`)
      .catch(() => fetchJson<Space>(`buildings/spaces/${encodeURIComponent(model.id)}.json`))
      .catch((err) => {
        console.warn(`${model.name} could not be measured:`, err);
        return guessSpace(model);
      });
    spaces.set(model.id, found);
  }
  return found;
}

const clouds = new Map<string, Promise<ArrayBuffer | null>>();
/** The light point cloud used where many models are shown at once. */
export function loadCloud(modelId: string): Promise<ArrayBuffer | null> {
  let found = clouds.get(modelId);
  if (!found) {
    found = fetch(`buildings/spaces/${encodeURIComponent(modelId)}.pts`).then((r) => (r.ok ? r.arrayBuffer() : null), () => null);
    clouds.set(modelId, found);
  }
  return found;
}

/** The POIs made in the Model Editor: read every time, so they are never out of date. */
export async function loadPois(model: ModelEntry): Promise<PoiRecord[]> {
  const scene = await loadScene(model);
  let records = scene.saved ?? scene.pois.map((p) => toRecord({ ...p, category: 'Other' }, orientationQuat(orientationOf(model))));
  if (!(await studioToken(false))) {
    // without a server the Model Editor keeps its changes in this browser
    try {
      records = JSON.parse(localStorage.getItem(`namma.pois:${model.id}`) ?? 'null')?.pois ?? records;
    } catch {
      // unreadable: what is published
    }
  }
  return records.filter((p) => !p.hidden);
}

// ---- full models --------------------------------------------------------------------

/**
 * Models are hundreds of megabytes. Streaming one to the browser's private disk storage needs
 * almost no memory, and going back through a door opens it again without a download.
 */
async function storedModel(url: string, name: string, onProgress: (percent: number) => void, signal: AbortSignal): Promise<File> {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('building-models', { create: true });
  const head = await fetch(url, { method: 'HEAD', signal });
  const size = Number(head.headers.get('content-length'));
  if (!head.ok || !size) throw new Error('No size for this model');
  const version = `${size}-${Date.parse(head.headers.get('last-modified') ?? '') || 0}`;
  const key = `${name}~${version}`;
  const folder = await root.getDirectoryHandle(key, { create: true });
  const existing = await folder.getFileHandle(`${name}.ply`).then((h) => h.getFile(), () => null);
  if (existing?.size === size) return existing;

  // make room: other models go, starting with whatever the browser lists first
  const { quota = 0, usage = 0 } = await navigator.storage.estimate();
  let room = quota - usage;
  for await (const [other, handle] of root as unknown as AsyncIterable<[string, FileSystemDirectoryHandle]>) {
    const stale = other.startsWith(`${name}~`);
    if (other === key || (room > size * 1.2 && !stale)) continue;
    for await (const file of (handle as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values()) room += (await file.getFile()).size;
    await root.removeEntry(other, { recursive: true }).catch(() => {});
  }
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`The model file is missing (HTTP ${response.status}).`);
  const handle = await folder.getFileHandle(`${name}.ply`, { create: true });
  let received = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      received += chunk.byteLength;
      onProgress(Math.round((received / size) * 100));
      out.enqueue(chunk);
    },
  });
  // nothing is kept unless all of it arrived: the writer only replaces the file when it closes
  await response.body.pipeThrough(count).pipeTo(await handle.createWritable(), { signal });
  const file = await handle.getFile();
  if (file.size !== size) throw new Error('The download was interrupted.');
  return file;
}

/** The full splat file and everything saved with the model. */
export async function loadFull(model: ModelEntry, onProgress: (percent: number) => void, signal: AbortSignal) {
  const scene = await loadScene(model, signal);
  const asset = assetOf(model);
  try {
    if (!asset) throw new Error(`"${model.name}" has no viewable export.`);
    const file = await storedModel(asset, model.id, onProgress, signal);
    let blobs: Float32Array | null = null;
    if (scene.hidden) {
      const finder = new HiddenFinder(scene.hidden, file.size);
      const reader = file.stream().getReader();
      for (let part = await reader.read(); !part.done; part = await reader.read()) finder.push(part.value);
      blobs = finder.positions();
    }
    return { file, scene: { ...scene, blobs } };
  } catch (err) {
    if (signal.aborted) throw err;
    // private windows and older browsers have no such storage: download as the viewer does
    console.warn('Could not keep the model on disk:', err);
    const { file, blobs } = await downloadModel(model, onProgress, signal, scene.hidden);
    return { file, scene: { ...scene, blobs } };
  }
}

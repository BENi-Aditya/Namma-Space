/**
 * Where locations are kept. A library model on the local studio server is written to
 * apps/viewer/pois/<model>.json; a file opened from disk only has this browser.
 */
import type { PoiRecord } from './model';

export interface PoiStore {
  kind: 'server' | 'browser';
  /** Create or update by id. `base` is the updatedAt that was edited (null for a new one). */
  save(record: PoiRecord, base: string | null, current: PoiRecord[]): Promise<PoiRecord[]>;
  remove(id: string, current: PoiRecord[]): Promise<PoiRecord[]>;
}

export function serverStore(modelId: string, token: string): PoiStore {
  const send = async (body: object) => {
    let response: Response;
    try {
      response = await fetch('/api/pois', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Namma-Token': token },
        body: JSON.stringify({ modelId, ...body }),
      });
    } catch {
      throw new Error('The viewer server is not responding. Nothing was saved; try again.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.pois) throw new Error(data?.error ?? `The server refused the change (HTTP ${response.status}).`);
    return data.pois as PoiRecord[];
  };
  // `seed` matters only the first time, when the model has no saved file yet
  return {
    kind: 'server',
    save: (poi, baseUpdatedAt, current) => send({ op: 'save', poi, baseUpdatedAt, seed: current }),
    remove: (id, current) => send({ op: 'delete', id, seed: current }),
  };
}

export function browserStore(key: string): PoiStore {
  const write = async (pois: PoiRecord[]) => {
    try {
      localStorage.setItem(key, JSON.stringify({ version: 2, pois }));
    } catch {
      throw new Error('This browser would not store the change (storage is full or blocked).');
    }
    return pois;
  };
  return {
    kind: 'browser',
    save: (record, _base, current) => {
      const now = new Date().toISOString();
      const old = current.find((p) => p.id === record.id);
      const next = { ...record, createdAt: old?.createdAt || now, updatedAt: now };
      return write(old ? current.map((p) => (p.id === record.id ? next : p)) : [...current, next]);
    },
    remove: (id, current) => write(current.filter((p) => p.id !== id)),
  };
}

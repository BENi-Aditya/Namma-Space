/**
 * The SAGA features stored next to a model (scripts/saga/bundle.py writes them):
 *   <model folder>/saga/meta.json    count, dim, scale gate, fingerprint
 *   <model folder>/saga/features.i8  count x 32 signed bytes, one unit row per Gaussian, file order
 */
import { DIM } from './segment';

export const FORMAT = 'namma-saga-features-1';
export const SAMPLES = 256;

export interface SagaMeta {
  format: typeof FORMAT;
  count: number;
  dim: number;
  gate: { weight: number[]; bias: number[] };
  scaleDefault: number;
  /** SHA-256 of the positions of `SAMPLES` rows of the model these were made for. */
  fingerprint: string;
}

export function parseMeta(data: unknown): SagaMeta {
  const m = data as Partial<SagaMeta> | null;
  const numbers = (a: unknown): a is number[] => Array.isArray(a) && a.length === DIM && a.every((v) => typeof v === 'number' && Number.isFinite(v));
  if (!m || m.format !== FORMAT || m.dim !== DIM || !Number.isSafeInteger(m.count) || (m.count as number) <= 0) throw new Error('These are not Namma Space AI features.');
  if (!numbers(m.gate?.weight) || !numbers(m.gate?.bias)) throw new Error('The AI features have no scale gate.');
  if (typeof m.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(m.fingerprint)) throw new Error('The AI features carry no fingerprint.');
  return { ...(m as SagaMeta), scaleDefault: typeof m.scaleDefault === 'number' ? m.scaleDefault : 0.5 };
}

/** Where a model's features are, from its splat file's address (relative to the page). */
export function bundleUrls(splat: string) {
  const folder = splat.slice(0, splat.lastIndexOf('/') + 1) + 'saga/';
  return { meta: folder + 'meta.json', features: folder + 'features.i8' };
}

/** Rows looked at to recognise a model: evenly spread over the file. */
export function sampleRows(count: number, samples = SAMPLES): number[] {
  const k = Math.min(samples, count);
  return k === 1 ? [0] : Array.from({ length: k }, (_, j) => Math.floor((j * (count - 1)) / (k - 1)));
}

/** SHA-256 over the x, y, z of the sampled rows, as float32 bytes: the same value as bundle.py. */
export async function fingerprintOf(x: Float32Array, y: Float32Array, z: Float32Array): Promise<string> {
  const rows = sampleRows(x.length);
  const bytes = new Float32Array(rows.length * 3);
  rows.forEach((row, j) => bytes.set([x[row], y[row], z[row]], j * 3));
  const digest = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The model's features, or null when none were made for it. Throws when they are broken. */
export async function probeBundle(splat: string, signal?: AbortSignal): Promise<SagaMeta | null> {
  const response = await fetch(bundleUrls(splat).meta, { cache: 'no-store', signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`The AI features could not be read (HTTP ${response.status}).`);
  // a server that answers every address with its home page is not holding features
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('text/html')) return null;
  return parseMeta(await response.json());
}

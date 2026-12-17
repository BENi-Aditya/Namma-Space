/// <reference lib="webworker" />
/**
 * Holds a model's SAGA features (in the viewer's splat order) and answers clicks: which Gaussians
 * does this prompt, at this scale and threshold, select. The features are tens of megabytes, so
 * they are sent here once and only small messages travel afterwards.
 */
import { readVertices } from '../cleanup/cleanPly';
import { fingerprintOf, type SagaMeta } from './bundle';
import { engineToFile, fileToEngine } from './order';
import { choose, DIM, gatesAt, inverseNorms, queryFrom, scores } from './segment';

export interface PrepareRequest {
  type: 'prepare';
  file: Blob;
  engine: { x: Float32Array; y: Float32Array; z: Float32Array };
  featuresUrl: string;
  meta: SagaMeta;
}
export interface Prompt {
  rows: Uint32Array;
  weights: Float32Array;
  positive: boolean;
}
export interface SelectRequest {
  type: 'select';
  /** Changes whenever the prompts or the scale do; a threshold-only change reuses the scores. */
  version: number;
  scale: number;
  threshold: number;
  prompts: Prompt[];
  /** Rows that are already gone and cannot be selected. */
  hidden: Uint8Array | null;
}
export type AiRequest = PrepareRequest | SelectRequest;
export type AiReply =
  | { type: 'progress'; fraction: number; stage: string }
  | { type: 'ready'; engineToFile: Uint32Array }
  | { type: 'selected'; rows: Uint32Array; usable: number }
  | { type: 'error'; message: string };

let features: Int8Array | null = null;
let meta: SagaMeta | null = null;
let cache: { version: number; scale: number; positive: Float32Array | null; negative: Float32Array | null; usable: number } | null = null;
let norms: { scale: number; values: Float32Array } | null = null;

const post = (m: AiReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

async function prepare(req: PrepareRequest) {
  features = null;
  cache = null;
  norms = null;
  meta = req.meta;
  const layout = await readVertices(req.file);
  const { count } = layout;
  if (count !== meta.count) throw new Error(`These AI features are for ${meta.count.toLocaleString()} splats but this model has ${count.toLocaleString()}.`);
  if (req.engine.x.length !== count) throw new Error('The viewer and the file disagree on how many splats there are.');

  // positions of the file, in its own order
  post({ type: 'progress', fraction: 0, stage: 'Reading the model' });
  const file = { x: new Float32Array(count), y: new Float32Array(count), z: new Float32Array(count) };
  const offsets = ['x', 'y', 'z'].map(layout.offset);
  const perSlice = Math.max(1, Math.floor((16 * 1024 * 1024) / layout.stride));
  for (let first = 0; first < count; first += perSlice) {
    const n = Math.min(perSlice, count - first);
    const start = layout.headerBytes + first * layout.stride;
    const view = new DataView(await req.file.slice(start, start + n * layout.stride).arrayBuffer());
    for (let k = 0; k < n; k++) {
      file.x[first + k] = view.getFloat32(k * layout.stride + offsets[0], true);
      file.y[first + k] = view.getFloat32(k * layout.stride + offsets[1], true);
      file.z[first + k] = view.getFloat32(k * layout.stride + offsets[2], true);
    }
    post({ type: 'progress', fraction: 0.15 * ((first + n) / count), stage: 'Reading the model' });
  }
  if ((await fingerprintOf(file.x, file.y, file.z)) !== meta.fingerprint) {
    throw new Error('These AI features were made for a different export of this scene. Prepare them again for this file.');
  }
  post({ type: 'progress', fraction: 0.2, stage: 'Matching the splats' });
  const toEngine = fileToEngine(req.engine, file);

  // stream the features in, putting each row where the viewer keeps that splat
  const response = await fetch(req.featuresUrl, { cache: 'no-store' });
  if (!response.ok || !response.body) throw new Error(`The AI features file is missing (HTTP ${response.status}).`);
  const out = new Int8Array(count * DIM);
  const reader = response.body.getReader();
  let row = 0;
  let held = new Uint8Array(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    let data = value;
    if (held.length) {
      data = new Uint8Array(held.length + value.length);
      data.set(held);
      data.set(value, held.length);
    }
    const whole = Math.floor(data.length / DIM);
    if (row + whole > count) throw new Error('The AI features file is larger than the model.');
    for (let k = 0; k < whole; k++, row++) out.set(new Int8Array(data.buffer, data.byteOffset + k * DIM, DIM), toEngine[row] * DIM);
    held = data.slice(whole * DIM);
    post({ type: 'progress', fraction: 0.25 + 0.75 * (row / count), stage: 'Loading AI features' });
  }
  if (row !== count || held.length) throw new Error('The AI features file is incomplete. Copy it again.');
  features = out;
  const back = engineToFile(toEngine);
  post({ type: 'ready', engineToFile: back }, [back.buffer]);
}

function select(req: SelectRequest) {
  if (!features || !meta) throw new Error('The AI features are not loaded.');
  const count = features.length / DIM;
  const gate = gatesAt(meta.gate.weight, meta.gate.bias, req.scale);
  if (!cache || cache.version !== req.version || cache.scale !== req.scale) {
    if (!norms || norms.scale !== req.scale) norms = { scale: req.scale, values: inverseNorms(features, count, gate) };
    const queries = { true: [] as Float32Array[], false: [] as Float32Array[] };
    for (const p of req.prompts) {
      const q = queryFrom(features, p.rows, p.weights, gate);
      if (q) queries[String(p.positive) as 'true' | 'false'].push(q);
    }
    cache = {
      version: req.version,
      scale: req.scale,
      usable: queries.true.length,
      positive: queries.true.length ? scores(features, count, gate, norms.values, queries.true) : null,
      negative: queries.false.length ? scores(features, count, gate, norms.values, queries.false) : null,
    };
  }
  const rows = cache.positive ? choose(cache.positive, cache.negative, req.threshold, req.hidden) : new Uint32Array(0);
  post({ type: 'selected', rows, usable: cache.usable }, [rows.buffer]);
}

self.onmessage = async (e: MessageEvent<AiRequest>) => {
  try {
    if (e.data.type === 'prepare') await prepare(e.data);
    else select(e.data);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

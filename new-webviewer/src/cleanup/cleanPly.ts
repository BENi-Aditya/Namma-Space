/**
 * Non-destructive PLY cleanup: reads the original, writes a NEW Blob that contains the kept
 * vertex records byte for byte. The source file is never modified.
 */
import { parsePlyHeader } from '../scene/plyHeader';
import { classify, REASONS, type CleanupOptions } from './filters';

export interface CleanupResult {
  total: number;
  kept: number;
  removed: Record<string, number>;
  /** World positions of a sample of removed splats, for previewing. */
  removedSample: Float32Array;
  /** The cleaned file. */
  blob: Blob;
}

const SLICE = 16 * 1024 * 1024;
const PREVIEW_POINTS = 6000;

export async function cleanPly(
  file: Blob,
  options: CleanupOptions,
  /** Quaternion (x, y, z, w) taking file coordinates to world. */
  rotation: [number, number, number, number],
  onProgress?: (fraction: number) => void,
): Promise<CleanupResult> {
  const info = parsePlyHeader(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), file.size);
  if (info.variant !== 'gaussian' || info.elements.length !== 1) {
    throw new Error('Cleanup supports uncompressed Gaussian .ply files only.');
  }
  const vertex = info.elements[0];
  const { stride, count } = vertex;
  const at = (name: string) => vertex.properties.find((p) => p.name === name)!.offset;
  const offsets = ['x', 'y', 'z', 'opacity', 'scale_0', 'scale_1', 'scale_2'].map(at);

  const positions = new Float32Array(count * 3);
  const opacity = new Float32Array(count);
  const size = new Float32Array(count);
  const perSlice = Math.max(1, Math.floor(SLICE / stride));
  const [qx, qy, qz, qw] = rotation;
  const read = async (first: number) => {
    const n = Math.min(perSlice, count - first);
    const start = info.headerBytes + first * stride;
    return new Uint8Array(await file.slice(start, start + n * stride).arrayBuffer());
  };

  for (let first = 0; first < count; first += perSlice) {
    const bytes = await read(first);
    const view = new DataView(bytes.buffer);
    for (let k = 0; k < bytes.length / stride; k++) {
      const [x, y, z, o, s0, s1, s2] = offsets.map((off) => view.getFloat32(k * stride + off, true));
      const i = first + k;
      const tx = 2 * (qy * z - qz * y);
      const ty = 2 * (qz * x - qx * z);
      const tz = 2 * (qx * y - qy * x);
      positions[i * 3] = x + qw * tx + qy * tz - qz * ty;
      positions[i * 3 + 1] = y + qw * ty + qz * tx - qx * tz;
      positions[i * 3 + 2] = z + qw * tz + qx * ty - qy * tx;
      opacity[i] = 1 / (1 + Math.exp(-o));
      size[i] = Math.exp(Math.max(s0, s1, s2));
    }
    onProgress?.((0.5 * Math.min(first + perSlice, count)) / count);
  }

  const reasons = classify({ positions, opacity, size }, options);
  const removed: Record<string, number> = {};
  let kept = 0;
  for (const r of reasons) {
    if (r === 0) kept++;
    else removed[REASONS[r]] = (removed[REASONS[r]] ?? 0) + 1;
  }
  if (kept === 0) throw new Error('These settings would remove every Gaussian.');

  const sample: number[] = [];
  const step = Math.max(1, Math.floor((count - kept) / PREVIEW_POINTS));
  let seen = 0;
  for (let i = 0; i < count; i++) {
    if (reasons[i] && seen++ % step === 0) sample.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  }

  const headerText = new TextDecoder('latin1').decode(new Uint8Array(await file.slice(0, info.headerBytes).arrayBuffer()));
  const header = headerText.replace(/element vertex \d+/, `element vertex ${kept}`);
  const parts: BlobPart[] = [header];
  for (let first = 0; first < count; first += perSlice) {
    const bytes = await read(first);
    const out = new Uint8Array(bytes.length);
    let used = 0;
    for (let k = 0; k < bytes.length / stride; k++) {
      if (reasons[first + k]) continue;
      out.set(bytes.subarray(k * stride, (k + 1) * stride), used);
      used += stride;
    }
    // a Blob per slice lets the browser page large results out of the JS heap
    parts.push(new Blob([out.subarray(0, used)]));
    onProgress?.(0.5 + (0.5 * Math.min(first + perSlice, count)) / count);
  }

  return { total: count, kept, removed, removedSample: new Float32Array(sample), blob: new Blob(parts) };
}

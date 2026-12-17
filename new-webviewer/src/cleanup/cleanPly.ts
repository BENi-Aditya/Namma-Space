/**
 * Non-destructive PLY cleanup: reads the original, writes a NEW Blob that contains the kept
 * vertex records byte for byte. The source file is never modified.
 */
import { photoVertices } from './counter';
import { correctedDC } from './refine';
import { fileToEngine } from '../aiclean/order';
export interface Refinement {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  amount: Uint8Array;
  photo?: Int8Array;
  patch?: Uint8ClampedArray;
}
import { parsePlyHeader } from '../scene/plyHeader';
import { eraseStroke, type EraseStroke } from './eraser';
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

export interface VertexLayout {
  headerBytes: number;
  stride: number;
  count: number;
  offset(name: string): number;
}

/** Where the vertex records of an uncompressed splat file are. */
export async function readVertices(file: Blob): Promise<VertexLayout> {
  const info = parsePlyHeader(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), file.size);
  if (info.variant !== 'gaussian' || info.elements.length !== 1) {
    throw new Error('Cleanup supports uncompressed Gaussian .ply files only.');
  }
  const { stride, count, properties } = info.elements[0];
  return { headerBytes: info.headerBytes, stride, count, offset: (name) => properties.find((p) => p.name === name)!.offset };
}

/** A new file holding, byte for byte, the records that are not marked in `removed`. */
export async function copyWithout(file: Blob, layout: VertexLayout, removed: Uint8Array, onProgress?: (fraction: number) => void, amount?: Uint8Array, photo?: Int8Array, patch?: Uint8ClampedArray): Promise<Blob> {
  const { headerBytes, stride, count } = layout;
  const perSlice = Math.max(1, Math.floor(SLICE / stride));
  let kept = 0;
  for (const r of removed) if (!r) kept++;
  if (kept === 0) throw new Error('This would remove every Gaussian.');
  const headerText = new TextDecoder('latin1').decode(new Uint8Array(await file.slice(0, headerBytes).arrayBuffer()));
  const extra = patch && photoVertices(patch,stride,layout.offset);
  if(extra) kept+=extra.byteLength/stride;
  const parts: BlobPart[] = [headerText.replace(/element vertex \d+/, `element vertex ${kept}`)];
  for (let first = 0; first < count; first += perSlice) {
    const n = Math.min(perSlice, count - first);
    const start = headerBytes + first * stride;
    const bytes = new Uint8Array(await file.slice(start, start + n * stride).arrayBuffer());
    const out = new Uint8Array(bytes.length);
    const view = new DataView(bytes.buffer);
    const scales = amount ? ['scale_0', 'scale_1', 'scale_2'].map(layout.offset) : [];
    const dc = photo ? ['f_dc_0','f_dc_1','f_dc_2'].map(layout.offset) : [];
    let used = 0;
    for (let k = 0; k < n; k++) {
      if (removed[first + k]) continue;
      if (amount?.[first + k]) for (const offset of scales) {
        const at = k * stride + offset;
        view.setFloat32(at, view.getFloat32(at, true) - amount[first + k] / 1000, true);
      }
      if (photo && amount?.[first+k]) for (let c=0; c<3; c++) {
        const at = k*stride + dc[c];
        view.setFloat32(at, correctedDC(view.getFloat32(at,true),photo[(first+k)*3+c],amount[first+k]),true);
      }
      out.set(bytes.subarray(k * stride, (k + 1) * stride), used);
      used += stride;
    }
    // a Blob per slice lets the browser page large results out of the JS heap
    parts.push(new Blob([out.subarray(0, used)]));
    onProgress?.(Math.min(first + perSlice, count) / count);
  }
  if(extra) parts.push(extra);
  return new Blob(parts);
}

/** Which splats of the file the strokes erase, as base64 bits in file order (see hidden.ts). */
export async function erasedBits(
  file: Blob,
  rotation: [number, number, number, number],
  strokes: EraseStroke[],
  onProgress?: (fraction: number) => void,
): Promise<{ count: number; removed: number; bits: string }> {
  const layout = await readVertices(file);
  const { headerBytes, stride, count } = layout;
  const offsets = ['x', 'y', 'z', 'scale_0', 'scale_1', 'scale_2'].map(layout.offset);
  const columns = offsets.map(() => new Float32Array(count));
  const perSlice = Math.max(1, Math.floor(SLICE / stride));
  for (let first = 0; first < count; first += perSlice) {
    const n = Math.min(perSlice, count - first);
    const start = headerBytes + first * stride;
    const view = new DataView(await file.slice(start, start + n * stride).arrayBuffer());
    for (let k = 0; k < n; k++) for (let c = 0; c < 6; c++) columns[c][first + k] = view.getFloat32(k * stride + offsets[c], true);
    onProgress?.((first + n) / count);
  }
  const [x, y, z, s0, s1, s2] = columns;
  const erased = new Uint8Array(count);
  let removed = 0;
  for (const stroke of strokes) removed += eraseStroke({ x, y, z, s0, s1, s2 }, rotation, stroke, erased);
  const bytes = new Uint8Array(Math.ceil(count / 8));
  for (let i = 0; i < count; i++) if (erased[i]) bytes[i >> 3] |= 128 >> (i & 7);
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { count, removed, bits: btoa(text) };
}

export async function cleanPly(
  file: Blob,
  options: CleanupOptions,
  /** Quaternion (x, y, z, w) taking file coordinates to world. */
  rotation: [number, number, number, number],
  onProgress?: (fraction: number) => void,
  /** Eraser strokes to apply as well. */
  strokes: EraseStroke[] = [],
  /** Splats of the file (its own order) to remove as well: 1 removes. */
  alsoRemove?: Uint8Array,
  refinement?: Refinement,
): Promise<CleanupResult> {
  const layout = await readVertices(file);
  const { stride, count } = layout;
  const offsets = ['x', 'y', 'z', 'opacity', 'scale_0', 'scale_1', 'scale_2'].map(layout.offset);

  const positions = new Float32Array(count * 3);
  const opacity = new Float32Array(count);
  const size = new Float32Array(count);
  // the eraser works in file coordinates, exactly as the engine holds them
  const raw = strokes.length || refinement ? Array.from({ length: 6 }, () => new Float32Array(count)) : null;
  const perSlice = Math.max(1, Math.floor(SLICE / stride));
  const [qx, qy, qz, qw] = rotation;
  const read = async (first: number) => {
    const n = Math.min(perSlice, count - first);
    const start = layout.headerBytes + first * stride;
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
      if (raw) [x, y, z, s0, s1, s2].forEach((v, c) => (raw[c][i] = v));
    }
    onProgress?.((0.5 * Math.min(first + perSlice, count)) / count);
  }

  const reasons = classify({ positions, opacity, size }, options);
  if (raw) {
    const erased = new Uint8Array(count);
    for (const stroke of strokes) eraseStroke({ x: raw[0], y: raw[1], z: raw[2], s0: raw[3], s1: raw[4], s2: raw[5] }, rotation, stroke, erased);
    for (let i = 0; i < count; i++) if (erased[i]) reasons[i] = 5;
  }
  if (alsoRemove) {
    if (alsoRemove.length !== count) throw new Error('The erased splats are not those of this file.');
    for (let i = 0; i < count; i++) if (alsoRemove[i]) reasons[i] = 5;
  }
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

  let photo: Int8Array | undefined;
  let amount: Uint8Array | undefined;
  if (refinement && raw) {
    const order = fileToEngine(refinement, { x: raw[0], y: raw[1], z: raw[2] });
    if (refinement.photo) {
      photo = new Int8Array(count*3);
      for (let i=0; i<count; i++) for (let c=0; c<3; c++) photo[i*3+c] = refinement.photo[order[i]*3+c];
    }
    amount = Uint8Array.from(order, i => refinement.amount[i]);
  }
  const blob = await copyWithout(file, layout, reasons, (f) => onProgress?.(0.5 + 0.5 * f), amount, photo, refinement?.patch);
  return { total: count, kept, removed, removedSample: new Float32Array(sample), blob };
}

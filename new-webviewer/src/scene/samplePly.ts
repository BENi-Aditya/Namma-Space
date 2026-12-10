import { parsePlyHeader, SceneError, type PlyInfo } from './plyHeader';

export interface PlyAnalysis {
  info: PlyInfo;
  /** xyz triples (file space) of a sample of reasonably opaque splats. */
  samples: Float32Array;
  /** Fraction of sampled splats with NaN / infinite positions. */
  invalidFraction: number;
}

const HEADER_PROBE = 64 * 1024;
const MAX_SAMPLES = 200_000;
const SLICE_BYTES = 16 * 1024 * 1024;
const MIN_OPACITY = 0.3;

const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

/** Validate a PLY and sample splat positions, reading the file in slices. */
export async function analysePly(file: Blob, onProgress?: (fraction: number) => void): Promise<PlyAnalysis> {
  const head = new Uint8Array(await file.slice(0, HEADER_PROBE).arrayBuffer());
  const info = parsePlyHeader(head, file.size);

  const vertexIndex = info.elements.findIndex((e) => e.name === 'vertex');
  const vertex = info.elements[vertexIndex];
  let vertexStart = info.headerBytes;
  for (let i = 0; i < vertexIndex; i++) vertexStart += info.elements[i].count * info.elements[i].stride;

  const offsetOf = (name: string) => vertex.properties.find((p) => p.name === name)!.offset;
  const step = Math.max(1, Math.floor(vertex.count / MAX_SAMPLES));
  const out = new Float32Array(Math.ceil(vertex.count / step) * 3);
  let used = 0;
  let invalid = 0;
  let seen = 0;

  // compressed PLY: positions are 11-10-11 bit values inside per-256-splat chunk bounds
  let chunks: DataView | null = null;
  const chunkElement = info.elements[0];
  const chunkOffsets: number[] = [];
  if (info.variant === 'compressed') {
    chunks = new DataView(
      await file.slice(info.headerBytes, info.headerBytes + chunkElement.count * chunkElement.stride).arrayBuffer(),
    );
    for (const n of ['min_x', 'min_y', 'min_z', 'max_x', 'max_y', 'max_z']) {
      chunkOffsets.push(chunkElement.properties.find((p) => p.name === n)!.offset);
    }
  }

  const perSlice = Math.max(1, Math.floor(SLICE_BYTES / vertex.stride));
  for (let first = 0; first < vertex.count; first += perSlice) {
    const count = Math.min(perSlice, vertex.count - first);
    const start = vertexStart + first * vertex.stride;
    const view = new DataView(await file.slice(start, start + count * vertex.stride).arrayBuffer());

    for (let i = Math.ceil(first / step) * step; i < first + count; i += step) {
      const at = (i - first) * vertex.stride;
      let x: number, y: number, z: number, opacity: number;
      if (chunks) {
        const packed = view.getUint32(at + offsetOf('packed_position'), true);
        const base = Math.floor(i / 256) * chunkElement.stride;
        const bound = (k: number) => chunks!.getFloat32(base + chunkOffsets[k], true);
        const t = [(packed >>> 21) / 2047, ((packed >>> 11) & 1023) / 1023, (packed & 2047) / 2047];
        [x, y, z] = t.map((v, k) => bound(k) + (bound(k + 3) - bound(k)) * v);
        opacity = (view.getUint32(at + offsetOf('packed_color'), true) & 255) / 255;
      } else {
        x = view.getFloat32(at + offsetOf('x'), true);
        y = view.getFloat32(at + offsetOf('y'), true);
        z = view.getFloat32(at + offsetOf('z'), true);
        opacity = sigmoid(view.getFloat32(at + offsetOf('opacity'), true));
      }
      seen++;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        invalid++;
      } else if (opacity >= MIN_OPACITY) {
        out[used++] = x;
        out[used++] = y;
        out[used++] = z;
      }
    }
    onProgress?.((first + count) / vertex.count);
  }

  const invalidFraction = seen ? invalid / seen : 0;
  if (invalidFraction > 0.5) {
    throw new SceneError('Most splat positions are NaN or infinite. The training run or export is corrupt.');
  }
  return { info, samples: out.slice(0, used), invalidFraction };
}

/**
 * Blobs outside the building, found by Automate: a bit per splat, in file order. They are
 * hidden in the overview only. Walking inside, plain walls and glossy floors are partly made
 * of splats behind their surface, so removing those there leaves grey patches.
 */
import { parsePlyHeader } from '../scene/plyHeader';

export interface HiddenSplats {
  /** Splats in the file the bits were made for. */
  count: number;
  removed: number;
  /** Base64, first splat in the highest bit (numpy.packbits). */
  bits: string;
}

/**
 * Notes where the hidden splats are while a model downloads. The engine reorders splats, so
 * they are found again by position. The download itself passes through unchanged.
 */
export class HiddenFinder {
  private bytes: Uint8Array;
  private held: Uint8Array = new Uint8Array(0);
  private stride = 0;
  private offsets: number[] = [];
  private next = 0;
  private state: 'header' | 'records' | 'off' = 'header';
  private found: number[] = [];

  /** @param size bytes of the whole file */
  constructor(private hidden: HiddenSplats, private size: number) {
    this.bytes = Uint8Array.from(atob(hidden.bits), (c) => c.charCodeAt(0));
  }

  push(chunk: Uint8Array) {
    if (this.state === 'off') return;
    let data = chunk;
    if (this.held.length) {
      data = new Uint8Array(this.held.length + chunk.length);
      data.set(this.held);
      data.set(chunk, this.held.length);
    }
    if (this.state === 'header') {
      if (!/end_header\r?\n/.test(new TextDecoder('latin1').decode(data.subarray(0, 65536)))) {
        this.held = data.slice();
        if (data.length > 65536) this.state = 'off';
        return;
      }
      try {
        const info = parsePlyHeader(data.slice(0, 65536), this.size);
        const vertex = info.elements[0];
        // a model replaced since the blobs were found no longer matches: show it as it is
        if (info.variant !== 'gaussian' || info.elements.length !== 1 || vertex.count !== this.hidden.count) throw new Error('another version of this model');
        this.stride = vertex.stride;
        this.offsets = ['x', 'y', 'z'].map((name) => vertex.properties.find((p) => p.name === name)!.offset);
        data = data.subarray(info.headerBytes);
        this.state = 'records';
      } catch (err) {
        console.warn('The saved blob removal was ignored:', err);
        this.state = 'off';
        return;
      }
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const whole = Math.floor(data.length / this.stride);
    for (let k = 0; k < whole; k++, this.next++) {
      if (((this.bytes[this.next >> 3] >> (7 - (this.next & 7))) & 1) === 1) {
        for (const offset of this.offsets) this.found.push(view.getFloat32(k * this.stride + offset, true));
      }
    }
    this.held = data.slice(whole * this.stride);
  }

  /** x, y, z of every hidden splat, in file coordinates. */
  positions(): Float32Array {
    return new Float32Array(this.found);
  }
}

/** Which of the engine's splats are at the given positions. */
export function indicesAt(positions: Float32Array, x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>, count: number): Uint32Array {
  const first = new Set<number>();
  const all = new Set<string>();
  for (let i = 0; i < positions.length; i += 3) {
    first.add(positions[i]);
    all.add(`${positions[i]},${positions[i + 1]},${positions[i + 2]}`);
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    // the text is only worth building for the few splats that share an x
    if (first.has(x[i]) && all.has(`${x[i]},${y[i]},${z[i]}`)) out.push(i);
  }
  return new Uint32Array(out);
}

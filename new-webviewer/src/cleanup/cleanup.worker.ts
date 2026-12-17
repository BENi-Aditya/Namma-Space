/// <reference lib="webworker" />
import { cleanPly, erasedBits, type CleanupResult } from './cleanPly';
import type { EraseStroke } from './eraser';
import type { CleanupOptions } from './filters';

export interface CleanupRequest {
  file: Blob;
  options: CleanupOptions;
  rotation: [number, number, number, number];
  strokes?: EraseStroke[];
  /** Splats to leave out as well, one byte per splat of the file. */
  removed?: Uint8Array;
  /** Only work out which splats the strokes erase; make no copy of the file. */
  refinement?: import("./cleanPly").Refinement;
  bitsOnly?: boolean;
}
export type CleanupReply =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; result: CleanupResult }
  | { type: 'bits'; erased: { count: number; removed: number; bits: string } }
  | { type: 'error'; message: string };

self.onmessage = async (e: MessageEvent<CleanupRequest>) => {
  const post = (m: CleanupReply) => self.postMessage(m);
  try {
    const { file, options, rotation, strokes, bitsOnly, removed } = e.data;
    if (bitsOnly) return post({ type: 'bits', erased: await erasedBits(file, rotation, strokes ?? [], (fraction) => post({ type: 'progress', fraction })) });
    post({ type: 'done', result: await cleanPly(file, options, rotation, (fraction) => post({ type: 'progress', fraction }), strokes, removed, e.data.refinement) });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

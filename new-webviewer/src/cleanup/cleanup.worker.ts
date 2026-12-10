/// <reference lib="webworker" />
import { cleanPly, type CleanupResult } from './cleanPly';
import type { CleanupOptions } from './filters';

export interface CleanupRequest {
  file: Blob;
  options: CleanupOptions;
  rotation: [number, number, number, number];
}
export type CleanupReply =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; result: CleanupResult }
  | { type: 'error'; message: string };

self.onmessage = async (e: MessageEvent<CleanupRequest>) => {
  const post = (m: CleanupReply) => self.postMessage(m);
  try {
    const { file, options, rotation } = e.data;
    post({ type: 'done', result: await cleanPly(file, options, rotation, (fraction) => post({ type: 'progress', fraction })) });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

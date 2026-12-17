import type { CleanupResult } from './cleanPly';
import type { CleanupReply, CleanupRequest } from './cleanup.worker';
import type { EraseStroke, Quaternion } from './eraser';

function inWorker<T>(request: CleanupRequest, take: (reply: CleanupReply) => T | undefined, onProgress: (f: number) => void, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./cleanup.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      finish();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', abort);
    worker.onerror = (e) => {
      finish();
      reject(new Error(`Cleanup failed: ${e.message}`));
    };
    worker.onmessage = (e: MessageEvent<CleanupReply>) => {
      if (e.data.type === 'progress') return onProgress(e.data.fraction);
      finish();
      const result = take(e.data);
      if (result !== undefined) resolve(result);
      else reject(new Error(e.data.type === 'error' ? e.data.message : 'Cleanup gave no result.'));
    };
    worker.postMessage(request);
  });
}

export const runCleanup = (request: CleanupRequest, onProgress: (f: number) => void, signal: AbortSignal): Promise<CleanupResult> =>
  inWorker(request, (reply) => (reply.type === 'done' ? reply.result : undefined), onProgress, signal);

export const runEraser = (file: Blob, rotation: Quaternion, strokes: EraseStroke[], onProgress: (f: number) => void, signal: AbortSignal) =>
  inWorker(
    { file, rotation, strokes, bitsOnly: true, options: { minOpacity: 0, maxSize: 0, clusterVoxel: 0, minCluster: 0, region: null } },
    (reply) => (reply.type === 'bits' ? reply.erased : undefined),
    onProgress,
    signal,
  );

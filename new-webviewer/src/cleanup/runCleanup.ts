import type { CleanupResult } from './cleanPly';
import type { CleanupReply, CleanupRequest } from './cleanup.worker';

export function runCleanup(request: CleanupRequest, onProgress: (f: number) => void, signal: AbortSignal): Promise<CleanupResult> {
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
      if (e.data.type === 'done') resolve(e.data.result);
      else reject(new Error(e.data.message));
    };
    worker.postMessage(request);
  });
}

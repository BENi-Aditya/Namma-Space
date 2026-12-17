/** The page's side of ai.worker.ts: one worker per model, requests answered in order. */
import type { SagaMeta } from './bundle';
import type { AiReply, Prompt } from './ai.worker';

export class AiWorker {
  private worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
  private waiting: { accept(r: AiReply): boolean; resolve(v: unknown): void; reject(e: Error): void; progress?(f: number, stage: string): void } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor() {
    this.worker.onmessage = (e: MessageEvent<AiReply>) => {
      const w = this.waiting;
      if (!w) return;
      if (e.data.type === 'progress') return w.progress?.(e.data.fraction, e.data.stage);
      if (e.data.type === 'error') return w.reject(new Error(e.data.message));
      if (w.accept(e.data)) w.resolve(e.data);
    };
    this.worker.onerror = (e) => this.waiting?.reject(new Error(`AI Clean failed: ${e.message}`));
  }

  private ask<T extends AiReply>(message: unknown, accept: (r: AiReply) => r is T, progress?: (f: number, stage: string) => void): Promise<T> {
    // one request at a time: the worker keeps a single answer in flight
    const run = () =>
      new Promise<T>((resolve, reject) => {
        this.waiting = { accept, resolve: resolve as (v: unknown) => void, reject, progress };
        this.worker.postMessage(message);
      }).finally(() => (this.waiting = null));
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Load the features and find where the viewer keeps each splat. Returns file row of every engine row. */
  async prepare(file: Blob, engine: { x: Float32Array; y: Float32Array; z: Float32Array }, featuresUrl: string, meta: SagaMeta, progress: (f: number, stage: string) => void) {
    const done = await this.ask(
      { type: 'prepare', file, engine, featuresUrl: new URL(featuresUrl, location.href).href, meta },
      (r): r is Extract<AiReply, { type: 'ready' }> => r.type === 'ready',
      progress,
    );
    return done.engineToFile;
  }

  async select(version: number, scale: number, threshold: number, prompts: Prompt[], hidden: Uint8Array | null) {
    const done = await this.ask(
      { type: 'select', version, scale, threshold, prompts, hidden },
      (r): r is Extract<AiReply, { type: 'selected' }> => r.type === 'selected',
    );
    return { rows: done.rows, usable: done.usable };
  }

  dispose() {
    this.worker.terminate();
    this.waiting?.reject(new DOMException('Aborted', 'AbortError'));
  }
}

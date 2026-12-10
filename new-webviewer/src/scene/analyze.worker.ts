/// <reference lib="webworker" />
import { analysePly, type PlyAnalysis } from './samplePly';

export type WorkerReply =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; result: PlyAnalysis }
  | { type: 'error'; message: string };

self.onmessage = async (e: MessageEvent<Blob>) => {
  const post = (m: WorkerReply, transfer: Transferable[] = []) => self.postMessage(m, { transfer });
  try {
    const result = await analysePly(e.data, (fraction) => post({ type: 'progress', fraction }));
    post({ type: 'done', result }, [result.samples.buffer]);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

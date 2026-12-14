import type { WorkerReply } from './analyze.worker';
import { SceneError } from './plyHeader';
import { pointCloudToSplats } from './pointCloud';
import type { PlyAnalysis } from './samplePly';

export type SceneFormat = 'ply' | 'compressed.ply' | 'sog' | 'spz';

export interface PreparedScene {
  file: File;
  format: SceneFormat;
  /** Null for container formats we do not pre-analyse (SOG, SPZ). */
  analysis: PlyAnalysis | null;
}

export const ACCEPTED_EXTENSIONS = '.ply,.sog,.spz';

export function formatFromName(name: string): SceneFormat | null {
  const n = name.toLowerCase();
  if (n.endsWith('.compressed.ply')) return 'compressed.ply';
  if (n.endsWith('.ply')) return 'ply';
  if (n.endsWith('.sog')) return 'sog';
  if (n.endsWith('.spz')) return 'spz';
  return null;
}

function analyseInWorker(file: Blob, onProgress: (f: number) => void, signal: AbortSignal): Promise<PlyAnalysis> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./analyze.worker.ts', import.meta.url), { type: 'module' });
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
      reject(new SceneError(`Scene analysis failed: ${e.message}`));
    };
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      if (e.data.type === 'progress') return onProgress(e.data.fraction);
      finish();
      if (e.data.type === 'done') resolve(e.data.result);
      else reject(new SceneError(e.data.message));
    };
    worker.postMessage(file);
  });
}

async function checkSignature(file: File, format: SceneFormat) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const zip = head[0] === 0x50 && head[1] === 0x4b;
  const gzip = head[0] === 0x1f && head[1] === 0x8b;
  const ngsp = head[0] === 0x4e && head[1] === 0x47 && head[2] === 0x53 && head[3] === 0x50;
  if (format === 'sog' && !zip) throw new SceneError('This .sog file is not a valid SOG bundle (ZIP signature missing).');
  if (format === 'spz' && !gzip && !ngsp) throw new SceneError('This .spz file has an unrecognised signature.');
}

/** Validate a file (and analyse it, for PLY) before anything touches the GPU. */
export async function prepareScene(
  file: File,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<PreparedScene> {
  let format = formatFromName(file.name);
  if (!format) throw new SceneError(`"${file.name}" is not a supported scene file. Use .ply, .compressed.ply, .sog or .spz.`);
  if (file.size === 0) throw new SceneError('The file is empty.');

  if (format === 'sog' || format === 'spz') {
    await checkSignature(file, format);
    return { file, format, analysis: null };
  }
  // coloured point clouds are shown as small round splats
  const converted = await pointCloudToSplats(file);
  if (converted) file = new File([converted], file.name);
  const analysis = await analyseInWorker(file, onProgress, signal);
  format = analysis.info.variant === 'compressed' ? 'compressed.ply' : 'ply';
  return { file, format, analysis };
}

/**
 * AI Clean: pick an object with a click, see exactly which splats SAGA says belong to it,
 * then erase, restore, undo or export. Knows nothing about the renderer or React: the viewer
 * session lends it what it needs through `AiHost`, and the panel reads `getSnapshot()`.
 */
import { AiWorker } from './aiWorker';
import { bundleUrls, probeBundle } from './bundle';
import { EditStack } from './edits';
import { gaussiansAtPixel, type FileCamera, type GaussianColumns } from './pixel';

export interface EngineSplats extends GaussianColumns {
  count: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
}

export interface AiHost {
  /** The model's splat file address when it comes from the library. */
  splat(): string | null;
  file(): Blob | null;
  engine(): EngineSplats | null;
  /** The camera as it is now, in the splat file's coordinates. */
  camera(width: number, height: number): FileCamera;
  /** Rows the eraser brush has removed (engine order). */
  erased(): Uint8Array | null;
  /** Rows under a painted path (engine order); nothing is changed. */
  brush(path: number[], radius: number, width: number, height: number): Uint8Array | null;
  /** The visible set changed: redraw. */
  refresh(): void;
  /** Tint these rows (null clears). */
  highlight(rows: Uint32Array | null): void;
  notice(text: string): void;
}

export type AiStatus = 'idle' | 'checking' | 'unavailable' | 'loading' | 'ready' | 'error';

export interface AiState {
  status: AiStatus;
  message: string | null;
  progress: number;
  stage: string;
  scale: number;
  threshold: number;
  /** Clicks that add to the selection, and clicks that take away. */
  adds: number;
  subtracts: number;
  selected: number;
  busy: boolean;
  /** The selection is hidden, to see what is left, without erasing it. */
  previewing: boolean;
  /** Everything AI Clean erased is shown again, to compare with the original. */
  comparing: boolean;
  ops: { id: number; label: string; count: number; active: boolean }[];
  canUndo: boolean;
  canRedo: boolean;
  erased: number;
}

/** SAGA's own default of a cosine of 0.75, on its (cosine + 1) / 2 scale. */
export const DEFAULT_THRESHOLD = 0.875;

const IDLE: AiState = {
  status: 'idle', message: null, progress: 0, stage: '', scale: 0.5, threshold: DEFAULT_THRESHOLD,
  adds: 0, subtracts: 0, selected: 0, busy: false, previewing: false, comparing: false,
  ops: [], canUndo: false, canRedo: false, erased: 0,
};

interface Prompt {
  rows: Uint32Array;
  weights: Float32Array;
  positive: boolean;
}

export class AiClean {
  private state: AiState = IDLE;
  private listeners = new Set<() => void>();
  private worker: AiWorker | null = null;
  private toFile: Uint32Array | null = null;
  private loading: Promise<void> | null = null;
  private prompts: Prompt[] = [];
  private version = 0;
  private chosen: Uint32Array = new Uint32Array(0);
  /** Rows added by the brush. */
  private painted: Uint8Array | null = null;
  private selection: Uint32Array = new Uint32Array(0);
  private edits = new EditStack();
  private running = false;
  private again = false;
  private generation = 0;

  constructor(private host: AiHost) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<AiState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private syncEdits() {
    this.set({
      ops: this.edits.ops.map((o) => ({ id: o.id, label: o.label, count: o.rows.length, active: o.active })),
      canUndo: this.edits.canUndo,
      canRedo: this.edits.canRedo,
      erased: this.edits.erased,
    });
  }

  // ---- loading ----------------------------------------------------------------

  /** Look for the model's features and, if there are some, load them. Safe to call again. */
  open(): Promise<void> {
    if (this.loading) return this.loading;
    const { status } = this.state;
    if (status === 'ready' || status === 'unavailable') return Promise.resolve();
    this.loading = this.load().finally(() => (this.loading = null));
    return this.loading;
  }

  private async load() {
    const splat = this.host.splat();
    const file = this.host.file();
    const engine = this.host.engine();
    if (!splat || !file || !engine) {
      return this.set({ status: 'unavailable', message: 'AI Clean works on uncompressed Gaussian models from the library.' });
    }
    const generation = this.generation;
    this.set({ status: 'checking', message: null, progress: 0, stage: 'Looking for AI features' });
    try {
      const meta = await probeBundle(splat);
      if (generation !== this.generation) return;
      if (!meta) return this.set({ status: 'unavailable', message: null });
      if (meta.count !== engine.count) {
        return this.set({ status: 'error', message: `These AI features are for ${meta.count.toLocaleString()} splats but the model has ${engine.count.toLocaleString()}. Prepare them again for this model.` });
      }
      this.set({ status: 'loading', scale: meta.scaleDefault, stage: 'Loading AI features', progress: 0 });
      this.worker?.dispose();
      this.worker = new AiWorker();
      const toFile = await this.worker.prepare(
        file,
        { x: engine.x, y: engine.y, z: engine.z },
        bundleUrls(splat).features,
        meta,
        (progress, stage) => generation === this.generation && this.set({ progress, stage }),
      );
      if (generation !== this.generation) return;
      this.toFile = toFile;
      this.set({ status: 'ready', message: null, progress: 1 });
    } catch (err) {
      if (generation !== this.generation) return;
      this.worker?.dispose();
      this.worker = null;
      this.set({ status: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }

  // ---- selecting --------------------------------------------------------------

  /** Rows that cannot be selected or clicked: gone already. */
  private gone(): Uint8Array | null {
    const engine = this.host.engine();
    if (!engine) return null;
    const out = new Uint8Array(engine.count);
    const brushed = this.host.erased();
    if (brushed) out.set(brushed);
    this.edits.mask(engine.count, out);
    return out;
  }

  /** A click on the picture at (x, y), in a picture `width` x `height` pixels. */
  prompt(x: number, y: number, width: number, height: number, positive: boolean) {
    const engine = this.host.engine();
    if (this.state.status !== 'ready' || !engine) return;
    const hit = gaussiansAtPixel(engine, engine.count, this.host.camera(width, height), x, y, this.gone());
    if (!hit.rows.length) return this.host.notice('Nothing to select there. Click on a surface.');
    this.prompts.push({ rows: hit.rows, weights: hit.weights, positive });
    this.version++;
    this.set({ previewing: false, adds: this.prompts.filter((p) => p.positive).length, subtracts: this.prompts.filter((p) => !p.positive).length });
    this.schedule();
  }

  /** Take back the last click. */
  undoPrompt() {
    if (!this.prompts.pop()) return;
    this.version++;
    this.set({ adds: this.prompts.filter((p) => p.positive).length, subtracts: this.prompts.filter((p) => !p.positive).length });
    this.schedule();
  }

  /** Add what a brush stroke covers to the selection, by hand. */
  paint(path: number[], radius: number, width: number, height: number) {
    const engine = this.host.engine();
    if (!engine || this.state.status !== 'ready') return;
    const under = this.host.brush(path, radius, width, height);
    if (!under) return;
    const gone = this.gone();
    this.painted ??= new Uint8Array(engine.count);
    let any = false;
    for (let i = 0; i < under.length; i++) {
      if (under[i] && !(gone && gone[i])) {
        this.painted[i] = 1;
        any = true;
      }
    }
    if (!any) return this.host.notice('Nothing to select there.');
    this.set({ previewing: false });
    this.merge();
  }

  setScale(scale: number) {
    this.version++;
    this.set({ scale });
    this.schedule();
  }

  setThreshold(threshold: number) {
    this.set({ threshold });
    this.schedule();
  }

  clearSelection() {
    this.prompts = [];
    this.painted = null;
    this.chosen = new Uint32Array(0);
    this.version++;
    this.set({ adds: 0, subtracts: 0, previewing: false });
    this.merge();
  }

  /** One run at a time; changes made meanwhile are picked up by one more run. */
  private schedule() {
    if (this.running) {
      this.again = true;
      return;
    }
    void this.run();
  }

  private async run() {
    const worker = this.worker;
    if (!worker || this.state.status !== 'ready') return;
    this.running = true;
    this.set({ busy: true });
    const generation = this.generation;
    try {
      do {
        this.again = false;
        const { scale, threshold } = this.state;
        const { rows } = await worker.select(this.version, scale, threshold, this.prompts, this.gone());
        if (generation !== this.generation) return;
        this.chosen = rows;
        this.merge();
      } while (this.again);
    } catch (err) {
      if (generation === this.generation && !(err instanceof DOMException)) this.host.notice(`AI Clean could not select that: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.running = false;
      if (generation === this.generation) this.set({ busy: false });
    }
  }

  /** The chosen rows and the brushed ones, as one list. */
  private merge() {
    const engine = this.host.engine();
    if (!engine) return;
    let rows: Uint32Array = this.chosen;
    if (this.painted) {
      const mark = this.painted.slice();
      for (const row of this.chosen) mark[row] = 1;
      let n = 0;
      for (let i = 0; i < mark.length; i++) if (mark[i]) n++;
      rows = new Uint32Array(n);
      for (let i = 0, at = 0; i < mark.length; i++) if (mark[i]) rows[at++] = i;
    }
    this.selection = rows;
    this.set({ selected: rows.length });
    this.show();
  }

  private show() {
    // while previewing, the selection is already off the screen: nothing to tint
    this.host.highlight(this.state.previewing || !this.selection.length ? null : this.selection);
    this.host.refresh();
  }

  // ---- changing the model -------------------------------------------------------

  /** Erase what is selected. It stays in the list, so it can be restored. */
  eraseSelection() {
    if (!this.selection.length) return;
    const n = this.edits.ops.length + 1;
    this.edits.erase(`Erase ${n}`, this.selection);
    this.prompts = [];
    this.painted = null;
    this.chosen = new Uint32Array(0);
    this.selection = new Uint32Array(0);
    this.version++;
    this.set({ adds: 0, subtracts: 0, selected: 0, previewing: false });
    this.syncEdits();
    this.show();
  }

  undo() {
    if (this.edits.undo()) this.afterEdit();
  }

  redo() {
    if (this.edits.redo()) this.afterEdit();
  }

  /** Switch one erase off or on. */
  toggle(id: number) {
    if (this.edits.toggle(id)) this.afterEdit();
  }

  restoreAll() {
    if (this.edits.restoreAll()) this.afterEdit();
  }

  private afterEdit() {
    // what can be selected has changed
    this.version++;
    this.syncEdits();
    if (this.prompts.length) this.schedule();
    this.show();
  }

  setPreview(on: boolean) {
    if (on === this.state.previewing) return;
    this.set({ previewing: on, comparing: false });
    this.show();
  }

  setCompare(on: boolean) {
    if (on === this.state.comparing) return;
    this.set({ comparing: on, previewing: false });
    this.show();
  }

  // ---- what the viewer needs -----------------------------------------------------

  /** Mark in `hide` (engine order) every row AI Clean takes off the screen. */
  hideInto(hide: Uint8Array) {
    if (!this.state.comparing) this.edits.mask(hide.length, hide);
    if (this.state.previewing && !this.state.comparing) for (const row of this.selection) hide[row] = 1;
  }

  get hasRemovals() {
    return this.edits.erased > 0;
  }

  /** One byte per splat of the model file (its own order): 1 where AI Clean erased it. */
  fileMask(): Uint8Array | null {
    if (!this.toFile || !this.hasRemovals) return null;
    const out = new Uint8Array(this.toFile.length);
    for (const op of this.edits.ops) if (op.active) for (const row of op.rows) out[this.toFile[row]] = 1;
    return out;
  }

  /** A new model, or an erased brush, invalidates everything. */
  reset() {
    this.generation++;
    this.worker?.dispose();
    this.worker = null;
    this.toFile = null;
    this.loading = null;
    this.prompts = [];
    this.painted = null;
    this.chosen = new Uint32Array(0);
    this.selection = new Uint32Array(0);
    this.edits.clear();
    this.running = false;
    this.again = false;
    this.version++;
    this.state = IDLE;
    this.listeners.forEach((l) => l());
  }
}

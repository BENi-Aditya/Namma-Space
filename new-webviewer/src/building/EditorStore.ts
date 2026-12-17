/**
 * The open building: edits, undo history, selection and saving. Every change goes through
 * `edit`, is written to this browser at once, and to the studio server a moment later.
 */
import { useSyncExternalStore } from 'react';
import type { ModelEntry } from '../library/manifest';
import type { PoiRecord } from '../pois/model';
import { portrait } from './scene3d';
import { ConflictError, loadLibrary, loadPois, loadSpace, readLocal, send, writeLocal } from './api';
import {
  connect, duplicateInstance, guessSpace, instanceOf, newId, poiAt, tidy,
  type Building, type End, type Instance, type Space,
} from './model';

export type Mode = 'plan' | '3d' | 'overview';
export type Tool = 'select' | 'connect';
export type Selection =
  | { kind: 'instance'; id: string }
  | ({ kind: 'poi' } & End)
  | { kind: 'connection'; id: string }
  | null;
export type SaveState = 'saved' | 'waiting' | 'saving' | 'browser' | 'error' | 'conflict';

/** The full-screen 3D view of one space, for choosing a viewpoint. */
export interface Studio {
  instanceId: string;
  /** The building's first view, or how to arrive on one side of a connection. */
  purpose: 'start' | 'floor' | 'arrival';
  connectionId?: string;
}

export interface EditorState {
  building: Building;
  floorId: string;
  mode: Mode;
  tool: Tool;
  selection: Selection;
  /** The first entrance chosen with the connect tool. */
  connectFrom: End | null;
  studio: Studio | null;
  save: SaveState;
  saveError: string;
  canUndo: boolean;
  canRedo: boolean;
  message: { text: string; error: boolean } | null;
  models: ModelEntry[];
  ready: Set<string> | null;
  spaces: ReadonlyMap<string, Space>;
  /** Made in the Model Editor, by model. */
  pois: ReadonlyMap<string, PoiRecord[]>;
  published: { at: string; rev: number } | null;
}

const HISTORY = 100;

export class EditorStore {
  private state: EditorState;
  private listeners = new Set<() => void>();
  private past: Building[] = [];
  private future: Building[] = [];
  /** Changes with the same key (one drag, one text field) undo together. */
  private lastKey: string | null = null;
  private timer = 0;
  private writing: Promise<void> | null = null;
  private messageTimer = 0;

  constructor(building: Building, private server: boolean, dirty: boolean, published: EditorState['published']) {
    this.state = {
      building, floorId: building.floors[0].id, mode: 'plan', tool: 'select', selection: null, connectFrom: null, studio: null,
      save: server ? 'saved' : 'browser', saveError: '', canUndo: false, canRedo: false, message: null, models: [], ready: null, spaces: new Map(), pois: new Map(), published,
    };
    if (dirty && server) this.schedule(0);
    void this.loadModels();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  get = () => this.state;
  set(patch: Partial<EditorState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  get hasServer() {
    return this.server;
  }

  // ---- library --------------------------------------------------------------

  private async loadModels() {
    try {
      const { models, ready } = await loadLibrary();
      this.set({ models, ready });
      // what is on screen first, then the rest of the library, one at a time
      const placed = new Set(this.state.building.instances.map((i) => i.modelId));
      const order = [...models].filter((m) => ready.has(m.id)).sort((a, b) => Number(placed.has(b.id)) - Number(placed.has(a.id)));
      await this.refreshPois();
      for (const model of order) {
        const space = await loadSpace(model);
        this.set({ spaces: new Map(this.state.spaces).set(model.id, space) });
      }
    } catch (err) {
      this.tell(`The model library could not be loaded. ${err instanceof Error ? err.message : err}`, true);
    }
  }

  /** Read the POIs again, e.g. after coming back from the Model Editor. */
  refreshPois = async () => {
    const { models, ready } = this.state;
    const lists = await Promise.all(models.filter((m) => ready?.has(m.id)).map(async (m) => {
      const list = await loadPois(m).catch(() => this.state.pois.get(m.id) ?? []);
      return [m.id, list] as const;
    }));
    this.set({ pois: new Map(lists) });
  };

  pois = (modelId: string): PoiRecord[] => this.state.pois.get(modelId) ?? [];

  model = (id: string) => this.state.models.find((m) => m.id === id);
  /** Measured size of a model, or a placeholder until that is known. */
  space = (modelId: string): Space => this.state.spaces.get(modelId) ?? guessSpace(this.model(modelId) ?? { id: modelId, name: modelId });

  // ---- messages -------------------------------------------------------------

  tell(text: string, error = false) {
    clearTimeout(this.messageTimer);
    this.set({ message: { text, error } });
    this.messageTimer = window.setTimeout(() => this.set({ message: null }), error ? 7000 : 3500);
  }

  // ---- editing --------------------------------------------------------------

  edit(change: (b: Building) => Building, key: string | null = null) {
    const before = this.state.building;
    const building = tidy(change(before));
    if (building === before) return;
    if (!key || key !== this.lastKey) {
      this.past = [...this.past.slice(1 - HISTORY), before];
      this.future = [];
    }
    this.lastKey = key;
    this.apply(building);
  }

  /** The next change starts a new undo step, whatever its key. */
  endGesture() {
    this.lastKey = null;
  }

  private apply(building: Building) {
    const { selection, floorId, connectFrom } = this.state;
    const alive =
      !selection ? true
      : selection.kind === 'instance' ? !!instanceOf(building, selection.id)
      : selection.kind === 'poi' ? !!poiAt(building, this.pois, selection)
      : building.connections.some((c) => c.id === selection.id);
    this.set({
      building,
      selection: alive ? selection : null,
      connectFrom: connectFrom && poiAt(building, this.pois, connectFrom) ? connectFrom : null,
      floorId: building.floors.some((f) => f.id === floorId) ? floorId : building.floors[0].id,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    });
    this.schedule();
  }

  undo() {
    const previous = this.past.pop();
    if (!previous) return;
    this.future.push(this.state.building);
    this.lastKey = null;
    this.apply({ ...previous, rev: this.state.building.rev });
  }

  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.state.building);
    this.lastKey = null;
    this.apply({ ...next, rev: this.state.building.rev });
  }

  // ---- saving ---------------------------------------------------------------

  private schedule(delay = 700) {
    const kept = writeLocal(this.state.building, this.server);
    if (!this.server) {
      this.set(kept ? { save: 'browser' } : { save: 'error', saveError: 'This browser would not store the building (storage is full or blocked).' });
      return;
    }
    if (this.state.save === 'conflict') return;
    this.set({ save: 'waiting' });
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.saveNow(), delay);
  }

  /** Write to the server now. Resolves true once everything on screen is stored. */
  async saveNow(force = false): Promise<boolean> {
    clearTimeout(this.timer);
    if (!this.server) return writeLocal(this.state.building, false);
    while (this.writing) await this.writing;
    if (this.state.save === 'saved') return true;
    const sent = this.state.building;
    this.set({ save: 'saving', saveError: '' });
    let ok = false;
    this.writing = (async () => {
      try {
        const { rev } = await send<{ rev: number }>({ op: 'save', building: sent, baseRev: sent.rev, force });
        const now = this.state.building;
        const current = now === sent;
        const building = { ...now, rev };
        writeLocal(building, !current);
        this.set({ building, save: current ? 'saved' : 'waiting' });
        ok = current;
      } catch (err) {
        const conflict = err instanceof ConflictError;
        this.set({ save: conflict ? 'conflict' : 'error', saveError: err instanceof Error ? err.message : String(err) });
      }
    })();
    await this.writing;
    this.writing = null;
    // something changed while that was on its way
    if (this.state.save === 'waiting') return this.saveNow();
    return ok;
  }

  /** Leave without losing anything: the browser copy is always current. */
  close() {
    clearTimeout(this.timer);
    clearTimeout(this.messageTimer);
    if (this.server && ['waiting', 'error'].includes(this.state.save) && readLocal(this.state.building.id)?.dirty) void this.saveNow();
  }

  // ---- commands -------------------------------------------------------------

  select(selection: Selection) {
    this.endGesture();
    const patch: Partial<EditorState> = { selection };
    const id = selection && (selection.kind === 'instance' ? selection.id : selection.kind === 'poi' ? selection.instanceId : null);
    const instance = id ? instanceOf(this.state.building, id) : null;
    if (instance) patch.floorId = instance.floorId;
    this.set(patch);
  }

  setTool(tool: Tool) {
    this.set({ tool, connectFrom: null, ...(tool === 'select' ? {} : { mode: 'plan' as const }) });
  }

  /** Place a library model on the current floor. Its POIs come with the model. */
  place(modelId: string, x: number, y: number) {
    const model = this.model(modelId);
    if (!model) return;
    const { building, floorId } = this.state;
    const twins = building.instances.filter((i) => i.modelId === modelId).length;
    const instance: Instance = {
      id: newId('space'), modelId, floorId, name: (twins ? `${model.name} ${twins + 1}` : model.name).slice(0, 100),
      x, y, rotation: 0, tiltX: 0, tiltZ: 0, scale: 1, visible: true, locked: false, footprint: null,
    };
    this.edit((b) => ({
      ...b,
      instances: [...b.instances, instance],
      // the first space is where a visit begins until another is chosen
      start: b.start ?? { instanceId: instance.id, view: null },
    }));
    this.select({ kind: 'instance', id: instance.id });
  }

  duplicate(id: string) {
    const made = duplicateInstance(this.state.building, id);
    if (!made) return;
    this.edit(() => made.building);
    this.select({ kind: 'instance', id: made.id });
  }

  remove(selection: Selection = this.state.selection) {
    if (!selection) return;
    if (selection.kind === 'instance') {
      const instance = instanceOf(this.state.building, selection.id);
      if (!instance) return;
      if (instance.locked) return this.tell(`${instance.name} is locked. Unlock it before deleting.`, true);
      this.edit((b) => ({ ...b, instances: b.instances.filter((i) => i.id !== selection.id) }));
      this.tell(`Removed ${instance.name}. The library model is untouched.`);
    } else if (selection.kind === 'poi') {
      this.tell('POIs are edited in the Model Editor. Use Edit POIs.', true);
    } else this.edit((b) => ({ ...b, connections: b.connections.filter((c) => c.id !== selection.id) }));
  }

  /** Swap the reconstruction, keeping the place. The new model has its own POIs, so its connections go. */
  replaceModel(id: string, modelId: string) {
    const model = this.model(modelId);
    if (!model) return;
    this.edit((b) => ({
      ...b,
      instances: b.instances.map((i) => (i.id === id ? { ...i, modelId, name: model.name.slice(0, 100), footprint: null, tiltX: 0, tiltZ: 0 } : i)),
      connections: b.connections.filter((c) => c.from.instanceId !== id && c.to.instanceId !== id),
      start: b.start?.instanceId === id ? { instanceId: id, view: null } : b.start,
      floors: b.floors.map((f) => (f.start?.instanceId === id ? { ...f, start: { instanceId: id, view: null } } : f)),
    }));
  }

  connect(from: End, to: End): boolean {
    const made = connect(this.state.building, this.pois, from, to);
    if ('error' in made) {
      this.tell(made.error, true);
      return false;
    }
    this.edit(() => made.building);
    this.set({ selection: { kind: 'connection', id: made.id }, connectFrom: null });
    this.tell(`Connected ${instanceOf(made.building, from.instanceId)!.name} and ${instanceOf(made.building, to.instanceId)!.name}.`);
    return true;
  }

  /** An entrance was clicked with the connect tool. */
  pickEnd(end: End) {
    const { connectFrom } = this.state;
    if (!connectFrom) this.set({ connectFrom: end, selection: { kind: 'poi', ...end } });
    else if (connectFrom.instanceId === end.instanceId && connectFrom.poiId === end.poiId) this.set({ connectFrom: null });
    else if (this.connect(connectFrom, end)) this.set({ tool: 'select' });
  }

  async publish(): Promise<boolean> {
    if (!(await this.saveNow())) {
      this.tell('The building has to be saved before it can be published.', true);
      return false;
    }
    try {
      const done = await send<{ publishedAt: string; publishedRev: number }>({ op: 'publish', id: this.state.building.id, picture: portrait(this.state.building, this.space, this.pois) });
      this.set({ published: { at: done.publishedAt, rev: done.publishedRev } });
      return true;
    } catch (err) {
      this.tell(err instanceof Error ? err.message : String(err), true);
      return false;
    }
  }

  async unpublish() {
    try {
      await send({ op: 'unpublish', id: this.state.building.id });
      this.set({ published: null });
      this.tell('Visitors can no longer open this building.');
    } catch (err) {
      this.tell(err instanceof Error ? err.message : String(err), true);
    }
  }
}

export const useEditor = (store: EditorStore) => useSyncExternalStore(store.subscribe, store.get);

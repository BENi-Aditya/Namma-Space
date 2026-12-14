/** All POI state: the saved list, filters, selection and the one unsaved draft. */
import { Quat } from 'playcanvas';
import type { Poi } from '../navigation/poi';
import type { Vec3Tuple } from '../utils/math';
import { newPoiId, toPoi, toRecord, type PoiRecord } from './model';
import type { PoiStore } from './store';

export interface PoiDraft {
  poi: Poi;
  isNew: boolean;
  /** The next click in the scene sets the position. */
  picking: boolean;
  /** A position has been chosen. */
  placed: boolean;
  /** updatedAt of the version being edited. */
  base: string | null;
}

export interface PoiState {
  /** Saved locations in viewer space (hidden ones only for editors). */
  pois: Poi[];
  access: 'server' | 'browser' | 'readonly';
  busy: boolean;
  error: string | null;
  notice: string | null;
  showMarkers: boolean;
  /** Category filter; empty shows all. */
  category: string;
  selected: string | null;
  draft: PoiDraft | null;
}

const EMPTY: PoiState = {
  pois: [],
  access: 'readonly',
  busy: false,
  error: null,
  notice: null,
  showMarkers: true,
  category: '',
  selected: null,
  draft: null,
};

export class PoiController {
  private state = EMPTY;
  private records: PoiRecord[] = [];
  private store: PoiStore | null = null;
  private frame = new Quat();
  private listeners = new Set<() => void>();
  /** Bumped when another model is opened, so late saves are ignored. */
  private generation = 0;

  /** @param onList told the locations visitors can see, whenever they change */
  constructor(private onList: (pois: Poi[]) => void = () => {}) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  get = () => this.state;

  private set(patch: Partial<PoiState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private publish() {
    const all = this.records.map((r) => toPoi(r, this.frame));
    const pois = this.store ? all : all.filter((p) => !p.hidden);
    this.set({ pois });
    this.onList(pois.filter((p) => !p.hidden));
  }

  open(records: PoiRecord[], store: PoiStore | null, frame: Quat, error: string | null = null) {
    this.generation++;
    this.records = records;
    this.store = store;
    this.frame = frame.clone();
    this.state = { ...EMPTY, showMarkers: this.state.showMarkers, access: store?.kind ?? 'readonly', error };
    this.publish();
  }

  close() {
    this.open([], null, new Quat());
  }

  /** The model was re-levelled. */
  setFrame(frame: Quat) {
    this.frame = frame.clone();
    this.set({ draft: null });
    this.publish();
  }

  /** Markers to draw: filtered, with the draft standing in for the location being edited. */
  visible(): Poi[] {
    const { pois, category, draft, showMarkers } = this.state;
    const list = showMarkers ? pois.filter((p) => !p.hidden && (!category || p.category === category) && p.id !== draft?.poi.id) : [];
    return draft?.placed ? [...list, draft.poi] : list;
  }

  setShowMarkers(showMarkers: boolean) {
    this.set({ showMarkers });
  }
  setCategory(category: string) {
    this.set({ category });
  }
  select(selected: string | null) {
    // an open form is never silently discarded
    if (!this.state.draft) this.set({ selected, error: null, notice: null });
  }
  dismissMessage() {
    this.set({ error: null, notice: null });
  }

  startAdd() {
    if (!this.store || this.state.busy) return;
    const poi: Poi = { id: newPoiId(), name: '', category: 'Other', level: 0, position: [0, 0, 0], description: '', floorId: '', info: '', thumbnail: null };
    this.set({ draft: { poi, isNew: true, picking: true, placed: false, base: null }, selected: null, error: null, notice: null });
  }

  edit(id: string) {
    const poi = this.state.pois.find((p) => p.id === id);
    if (!this.store || !poi || this.state.busy) return;
    const copy: Poi = { ...poi, position: [...poi.position] };
    this.set({ draft: { poi: copy, isNew: false, picking: false, placed: true, base: poi.updatedAt ?? '' }, selected: id, error: null, notice: null });
  }

  /** Change the unsaved copy only. */
  change(patch: Partial<Poi>) {
    const { draft } = this.state;
    if (draft) this.set({ draft: { ...draft, poi: { ...draft.poi, ...patch } } });
  }

  setPicking(picking: boolean) {
    const { draft } = this.state;
    if (draft) this.set({ draft: { ...draft, picking }, error: null });
  }

  get picking() {
    return !!this.state.draft?.picking;
  }

  /** A clicked point in the scene, or null when nothing valid was under the cursor. */
  place(point: Vec3Tuple | null) {
    const { draft } = this.state;
    if (!draft?.picking) return;
    if (!point) return this.set({ error: 'Nothing to attach to there. Click on a surface inside the space.' });
    // a new marker can be re-clicked until it is right; a move is one click
    this.set({ draft: { ...draft, placed: true, picking: draft.isNew, poi: { ...draft.poi, position: point } }, error: null });
  }

  cancel() {
    if (!this.state.busy) this.set({ draft: null, error: null });
  }

  private async write(action: (store: PoiStore) => Promise<PoiRecord[]>, done: () => Partial<PoiState>) {
    const { store, generation } = this;
    if (!store || this.state.busy) return false;
    this.set({ busy: true, error: null, notice: null });
    try {
      const records = await action(store);
      if (generation !== this.generation) return false;
      this.records = records;
      this.set({ busy: false, ...done() });
      this.publish();
      return true;
    } catch (err) {
      if (generation !== this.generation) return false;
      // the draft stays, so nothing typed is lost
      this.set({ busy: false, error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }

  async save() {
    const { draft } = this.state;
    if (!draft || !draft.placed) return false;
    if (!draft.poi.name.trim()) {
      this.set({ error: 'Give the location a name.' });
      return false;
    }
    const record = toRecord(draft.poi, this.frame);
    return this.write(
      (store) => store.save(record, draft.base, this.records),
      () => ({ draft: null, selected: record.id, notice: `Saved “${record.name}”.` }),
    );
  }

  async remove(id: string) {
    const name = this.state.pois.find((p) => p.id === id)?.name;
    return this.write(
      (store) => store.remove(id, this.records),
      () => ({ draft: null, selected: null, notice: `Deleted “${name}”.` }),
    );
  }

  async setHidden(id: string, hidden: boolean) {
    const record = this.records.find((r) => r.id === id);
    if (!record) return false;
    return this.write(
      (store) => store.save({ ...record, hidden }, record.updatedAt, this.records),
      () => ({}),
    );
  }

  /** Add locations from an exported file, one by one. */
  async importAll(pois: Poi[]) {
    for (const poi of pois) {
      const old = this.records.find((r) => r.id === poi.id);
      const record = toRecord(poi, this.frame);
      if (!(await this.write((store) => store.save(record, old?.updatedAt ?? null, this.records), () => ({})))) return;
    }
    this.set({ notice: `Imported ${pois.length} location${pois.length === 1 ? '' : 's'}.` });
  }
}

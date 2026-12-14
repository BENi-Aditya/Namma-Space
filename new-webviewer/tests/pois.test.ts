/** POI records, the draft workflow and saving. */
import { Quat } from 'playcanvas';
import { describe, expect, it } from 'vitest';
import { PoiController } from '../src/pois/controller';
import { toPoi, toRecord, type PoiRecord } from '../src/pois/model';
import type { PoiStore } from '../src/pois/store';

const record = (id: string, patch: Partial<PoiRecord> = {}): PoiRecord => ({
  id, name: id, category: 'Office', description: '', position: { x: 1, y: 2, z: 3 },
  floorId: '', info: '', thumbnail: null, hidden: false, createdAt: 't0', updatedAt: 't0', ...patch,
});

/** An in-memory store that can be made to fail. */
function memory() {
  const state = { fail: false, writes: 0 };
  const store: PoiStore = {
    kind: 'server',
    async save(next, _base, current) {
      if (state.fail) throw new Error('offline');
      state.writes++;
      return current.some((p) => p.id === next.id) ? current.map((p) => (p.id === next.id ? next : p)) : [...current, next];
    },
    async remove(id, current) {
      return current.filter((p) => p.id !== id);
    },
  };
  return { store, state };
}

const open = (records = [record('a'), record('b')]) => {
  const { store, state } = memory();
  const controller = new PoiController();
  controller.open(records, store, new Quat());
  return { controller, state };
};

describe('coordinates', () => {
  it('survive a round trip and do not move when the model is re-levelled', () => {
    const before = new Quat().setFromEulerAngles(-90, 0, 0);
    const after = new Quat().setFromEulerAngles(-90, 30, 0);
    const stored = toRecord(toPoi(record('a'), before), before);
    expect(stored.position.x).toBeCloseTo(1);
    expect(stored.position.y).toBeCloseTo(2);
    expect(stored.position.z).toBeCloseTo(3);
    const moved = toRecord(toPoi(stored, after), after);
    expect(moved.position.z).toBeCloseTo(3);
  });
});

describe('creating', () => {
  it('asks for a spot, previews it, and saves it once', async () => {
    const { controller, state } = open([]);
    controller.startAdd();
    expect(controller.picking).toBe(true);
    expect(controller.visible()).toHaveLength(0);
    controller.place([4, 5, 6]);
    expect(controller.visible()[0].position).toEqual([4, 5, 6]);
    controller.change({ name: ' XR Lab ', category: 'XR Lab' });
    const both = [controller.save(), controller.save()];
    await Promise.all(both);
    expect(state.writes).toBe(1);
    expect(controller.get().pois).toHaveLength(1);
    expect(controller.get().pois[0]).toMatchObject({ name: 'XR Lab', position: [4, 5, 6] });
  });

  it('can be cancelled, refuses a miss and requires a name', async () => {
    const { controller, state } = open([]);
    controller.startAdd();
    controller.place(null);
    expect(controller.get().error).toBeTruthy();
    controller.place([1, 1, 1]);
    expect(await controller.save()).toBe(false);
    controller.cancel();
    expect(controller.get().draft).toBeNull();
    expect(state.writes).toBe(0);
  });
});

describe('editing', () => {
  it('leaves the saved list alone until saved, and only changes that one', async () => {
    const { controller } = open();
    controller.edit('a');
    controller.change({ name: 'Renamed' });
    controller.setPicking(true);
    controller.place([9, 9, 9]);
    expect(controller.get().pois[0]).toMatchObject({ name: 'a', position: [1, 2, 3] });
    controller.cancel();
    expect(controller.get().pois[0].name).toBe('a');
    controller.edit('a');
    controller.change({ name: 'Renamed' });
    await controller.save();
    expect(controller.get().pois.map((p) => p.name)).toEqual(['Renamed', 'b']);
    await controller.remove('a');
    expect(controller.get().pois.map((p) => p.id)).toEqual(['b']);
  });

  it('keeps what was typed when saving fails', async () => {
    const { controller, state } = open();
    state.fail = true;
    controller.edit('a');
    controller.change({ name: 'Kept' });
    expect(await controller.save()).toBe(false);
    expect(controller.get().draft?.poi.name).toBe('Kept');
    expect(controller.get().error).toBe('offline');
    expect(controller.get().busy).toBe(false);
  });
});

describe('what is shown', () => {
  it('filters by category and hides hidden or all markers', () => {
    const { controller } = open([record('a'), record('b', { category: 'Cafeteria' }), record('c', { hidden: true })]);
    expect(controller.visible().map((p) => p.id)).toEqual(['a', 'b']);
    controller.setCategory('Cafeteria');
    expect(controller.visible().map((p) => p.id)).toEqual(['b']);
    controller.setShowMarkers(false);
    expect(controller.visible()).toHaveLength(0);
  });

  it('gives visitors no hidden locations and no editing', () => {
    const controller = new PoiController();
    controller.open([record('a'), record('c', { hidden: true })], null, new Quat());
    expect(controller.get().pois.map((p) => p.id)).toEqual(['a']);
    controller.startAdd();
    controller.edit('a');
    expect(controller.get().draft).toBeNull();
  });
});

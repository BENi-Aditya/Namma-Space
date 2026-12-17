import { Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';
import {
  alignTo, connect, createBuilding, duplicateInstance, elevationOf, extentOf, fileToLocal, floorName, guessSpace, isPortal, localToFile, localToPlan,
  planToLocal, poiOnPlan, routeBetween, scanEdge, startOf, tidy, tilted, tiltQuat, validate, waysFrom, type Building, type Instance, type Space,
} from '../src/building/model';
import { tiltScene } from '../src/building/tilt';
import { orientationOf } from '../src/library/convert';
import type { ModelEntry } from '../src/library/manifest';
import type { PoiRecord } from '../src/pois/model';
import { orientationQuat } from '../src/scene/orientation';

const model = { id: 'm', name: 'M', cameraUp: [0, 0, 1], viewState: { rotation: { x: 0.2, y: -0.1, z: 0.4 } } } as ModelEntry;
const space: Space = { ...guessSpace(model), unitsPerMeter: 0.06, center: [0.3, -0.1, 0.2], width: 10, depth: 6 };
const place = (id: string, floorId: string, patch: Partial<Instance> = {}): Instance => ({
  id, modelId: id, floorId, name: id, x: 0, y: 0, rotation: 0, scale: 1, visible: true, locked: false, footprint: null, ...patch,
});
const poi = (id: string, name = id, category = 'Other') => ({ id, name, category, position: { x: 0.1, y: 0.2, z: 0.3 } }) as PoiRecord;
/** Every model has an entrance and a lift, as made in the Model Editor. */
const pois = () => [poi('door', 'Main Entrance'), poi('lift', 'Lift Area 1')];

function three(): Building {
  const b = createBuilding('Campus', 2);
  const [ground, first] = b.floors;
  b.instances = [place('lobby', ground.id), place('kitchen', ground.id, { x: 20 }), place('hall', first.id)];
  b.start = { instanceId: 'lobby', view: null };
  return b;
}
const joined = (b: Building, from: [string, string], to: [string, string]) => {
  const made = connect(b, pois, { instanceId: from[0], poiId: from[1] }, { instanceId: to[0], poiId: to[1] });
  if ('error' in made) throw new Error(made.error);
  return made.building;
};

describe('placing a model', () => {
  it('uses the same rotation from file to scene as the viewer', () => {
    const q = orientationQuat(orientationOf(model));
    const p = { x: 0.5, y: -1.2, z: 0.7 };
    const v = q.transformVector(new Vec3(p.x, p.y, p.z));
    const l = fileToLocal(space, p);
    expect(l.x).toBeCloseTo((v.x - 0.3) / 0.06, 5);
    expect(l.y).toBeCloseTo((v.y + 0.1) / 0.06, 5);
    expect(l.z).toBeCloseTo((v.z - 0.2) / 0.06, 5);
  });

  it('goes to the plan and back without moving', () => {
    const i = place('a', 'f', { x: 12, y: -4, rotation: 37, scale: 1.4 });
    const [x, y] = planToLocal(i, localToPlan(i, [2, 3]));
    expect([x, y]).toEqual([expect.closeTo(2), expect.closeTo(3)]);
    const back = localToFile(space, fileToLocal(space, { x: 1, y: 2, z: 3 }));
    expect(back.x).toBeCloseTo(1);
    expect(back.z).toBeCloseTo(3);
  });

  it('turns clockwise on the plan, and measures the turned room', () => {
    expect(localToPlan(place('a', 'f', { rotation: 90 }), [1, 0])).toEqual([expect.closeTo(0), expect.closeTo(1)]);
    const e = extentOf(place('a', 'f', { rotation: 90 }), space);
    expect(e.x1 - e.x0).toBeCloseTo(6);
    expect(e.y1 - e.y0).toBeCloseTo(10);
  });

  it('moves a POI with its model', () => {
    const a = poiOnPlan(place('a', 'f'), space, poi('p'));
    const b = poiOnPlan(place('a', 'f', { x: 5, y: 7 }), space, poi('p'));
    expect([b[0] - a[0], b[1] - a[1]]).toEqual([expect.closeTo(5), expect.closeTo(7)]);
  });

  it('snaps edges together only within reach', () => {
    const other = { x0: 10, y0: 0, x1: 20, y1: 5 };
    expect(alignTo({ x0: 0.2, y0: 40, x1: 9.8, y1: 45 }, [other], 0.5)).toMatchObject({ dx: expect.closeTo(0.2), x: 10, y: null });
    expect(alignTo({ x0: -5, y0: 40, x1: 4, y1: 45 }, [other], 0.5)).toMatchObject({ dx: 0, x: null });
  });

  it('finds the edge of the scan for a POI beyond it', () => {
    const s: Space = { ...space, outline: [[[-5, -3], [5, -3], [5, 3], [-5, 3]]] };
    expect(scanEdge(s, [0, 0])).toBeNull();
    expect(scanEdge(s, [8, 1])).toEqual([expect.closeTo(5), expect.closeTo(1)]);
  });
});

describe('tilting a model', () => {
  const tilt = { tiltX: 12, tiltZ: -7 };

  it('turns about the middle of its floor', () => {
    const s = tilted(space, tilt);
    const middle = localToFile(space, { x: 0, y: 0, z: 0 });
    const l = fileToLocal(s, middle);
    expect(Math.hypot(l.x, l.y, l.z)).toBeCloseTo(0, 6);
    // a quarter of the way: raising the right side by a left/right tilt
    const right = fileToLocal(tilted(space, { tiltZ: 30 }), localToFile(space, { x: 2, y: 0, z: 0 }));
    expect([right.x, right.y]).toEqual([expect.closeTo(2 * Math.cos(Math.PI / 6)), expect.closeTo(1)]);
  });

  it('opens the full model exactly as the 3D building shows it', () => {
    for (const m of [model, { id: 'plain', name: 'No view saved', cameraUp: [0, 0, 1] } as ModelEntry]) {
      const measured = { ...space, frame: guessSpace(m).frame };
      const mesh = { positions: new Float32Array([1, 2, 3]), categories: new Uint8Array([0]) };
      const scene = tiltScene({ model: m, geometry: { mesh, unitsPerMeter: 1, name: '' }, pois: [], navGraph: null, navPoints: [] }, measured, tilt);
      const p = { x: 0.4, y: -0.9, z: 0.2 };
      const v = orientationQuat(orientationOf(scene.model)).transformVector(new Vec3(p.x, p.y, p.z));
      const s = tilted(measured, tilt);
      const l = fileToLocal(s, p);
      expect([v.x, v.y, v.z].map((c, k) => (c - s.center[k]) / s.unitsPerMeter)).toEqual([expect.closeTo(l.x, 3), expect.closeTo(l.y, 3), expect.closeTo(l.z, 3)]);
      // the walkable floor turns with the picture
      const floor = tiltQuat(tilt).transformVector(new Vec3(1, 2, 3));
      expect([...scene.geometry!.mesh.positions]).toEqual([expect.closeTo(floor.x, 4), expect.closeTo(floor.y, 4), expect.closeTo(floor.z, 4)]);
    }
  });

  it('changes nothing at zero, as in buildings saved before', () => {
    expect(tilted(space, {})).toBe(space);
  });
});

describe('floors', () => {
  it('are named and stacked', () => {
    const b = createBuilding(' Campus ', 3);
    expect(b.name).toBe('Campus');
    expect(b.floors.map((f) => f.name)).toEqual(['Ground Floor', 'First Floor', 'Second Floor']);
    expect(floorName(14)).toBe('Floor 14');
    expect(elevationOf(b, b.floors[2].id)).toBe(7);
  });
});

describe('starting on a floor', () => {
  it('uses its own start, then the building start, then its first space', () => {
    const b = three();
    const [ground, first] = b.floors;
    expect(startOf(b, ground.id)?.instanceId).toBe('lobby');
    expect(startOf(b, first.id)).toEqual({ instanceId: 'hall', view: null });
    first.start = { instanceId: 'hall', view: null };
    expect(validate(b, pois, null).some((i) => i.text.startsWith('hall cannot be reached'))).toBe(false);
    // a space that moved to another floor no longer starts this one
    expect(tidy({ ...b, instances: b.instances.map((i) => ({ ...i, floorId: ground.id })) }).floors[1].start).toBeNull();
  });
});

describe('connections', () => {
  it('join existing POIs, once', () => {
    const b = joined(three(), ['lobby', 'door'], ['kitchen', 'door']);
    expect(b.connections[0]).toMatchObject({ type: 'door', twoWay: true });
    expect(connect(b, pois, b.connections[0].to, b.connections[0].from)).toHaveProperty('error');
    expect(connect(b, pois, { instanceId: 'lobby', poiId: 'door' }, { instanceId: 'lobby', poiId: 'lift' })).toHaveProperty('error');
    expect(connect(b, pois, { instanceId: 'lobby', poiId: 'gone' }, { instanceId: 'hall', poiId: 'door' })).toHaveProperty('error');
  });

  it('know lifts and stairs only between floors', () => {
    expect(joined(three(), ['lobby', 'lift'], ['hall', 'lift']).connections[0].type).toBe('elevator');
    expect(joined(three(), ['lobby', 'door'], ['hall', 'door']).connections[0].type).toBe('stairs');
    expect(joined(three(), ['lobby', 'lift'], ['kitchen', 'door']).connections[0].type).toBe('door');
  });

  it('lead both ways unless told otherwise, and never into a hidden space', () => {
    const b = joined(joined(three(), ['lobby', 'door'], ['kitchen', 'door']), ['kitchen', 'lift'], ['hall', 'lift']);
    expect(routeBetween(b, pois, 'lobby', 'hall')!.map((w) => w.there.instanceId)).toEqual(['kitchen', 'hall']);
    expect(waysFrom(b, pois, 'hall')).toHaveLength(1);
    const oneWay = { ...b, connections: b.connections.map((c) => ({ ...c, twoWay: false })) };
    expect(waysFrom(oneWay, pois, 'hall')).toHaveLength(0);
    const hidden = { ...b, instances: b.instances.map((i) => (i.id === 'kitchen' ? { ...i, visible: false } : i)) };
    expect(routeBetween(hidden, pois, 'lobby', 'hall')).toBeNull();
  });

  it('go when their space goes, and a copy starts with none', () => {
    const b = joined(three(), ['lobby', 'door'], ['kitchen', 'door']);
    expect(tidy({ ...b, instances: b.instances.filter((i) => i.id !== 'lobby') })).toMatchObject({ connections: [], start: null });
    const copy = duplicateInstance(b, 'kitchen')!;
    expect(copy.building.instances).toHaveLength(4);
    expect(waysFrom(copy.building, pois, copy.id)).toHaveLength(0);
  });

  it('recognise doors by name, as existing POIs have no category for them', () => {
    expect(['SST lab entrance', 'Lift Area 2', 'Fire exit'].map((name) => isPortal(poi('x', name)))).toEqual([true, true, true]);
    expect(isPortal(poi('x', 'Outdoor Seating'))).toBe(false);
  });
});

describe('checks before publishing', () => {
  const ready = new Set(['lobby', 'kitchen', 'hall']);
  const texts = (b: Building, list = pois, files = ready) => validate(b, list, files).filter((i) => i.level !== 'ok').map((i) => `${i.level}: ${i.text}`);

  it('stop an empty building', () => {
    expect(texts(createBuilding('x', 1)).filter((t) => t.startsWith('error'))).toHaveLength(2);
  });

  it('report what is not joined', () => {
    const b = joined(three(), ['lobby', 'door'], ['kitchen', 'door']);
    const found = texts(b);
    expect(found).toContain('warn: hall cannot be reached from lobby.');
    expect(found).toContain('warn: No staircase or elevator joins the floors.');
    expect(found.some((t) => t.startsWith('error'))).toBe(false);
  });

  it('notice a POI deleted in the Model Editor, and a missing model', () => {
    const b = joined(three(), ['lobby', 'door'], ['kitchen', 'door']);
    expect(texts(b, (() => [poi('lift', 'Lift')]) as typeof pois).some((t) => t.startsWith('error: lobby: a connected POI was deleted'))).toBe(true);
    expect(texts(b, pois, new Set(['lobby', 'hall']))).toContain('error: kitchen: its model file is missing from the library.');
  });
});

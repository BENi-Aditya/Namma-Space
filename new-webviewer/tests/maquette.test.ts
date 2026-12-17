import { describe, expect, it } from 'vitest';
import { buildMaquette } from '../src/building/maquette';
import { STRIDE } from '../src/building/mesh';
import { createBuilding, guessSpace, poiOnPlan, type Instance, type Point, type Space } from '../src/building/model';
import { areaOf, grow, inside, nearestOn, roomShape, triangles, turn } from '../src/building/shape';
import type { ModelEntry } from '../src/library/manifest';
import type { PoiRecord } from '../src/pois/model';

const box = (w: number, d: number): Point[] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
/** A scan's edge: points along the walls, jittering, with a few spikes. */
const ragged = (poly: Point[]): Point[] => poly.flatMap(([x, y], i) => {
  const [a, b] = poly[(i + 1) % poly.length];
  return Array.from({ length: 12 }, (_, k): Point => {
    const t = k / 12, off = k === 5 ? 1.4 : Math.sin(k * 2.7 + i) * 0.2, l = Math.hypot(a - x, b - y);
    return [x + (a - x) * t + ((b - y) / l) * off, y + (b - y) * t - ((a - x) / l) * off];
  });
});

describe('clean room shapes', () => {
  it('turns a ragged scan of a turned rectangle into four walls', () => {
    const { poly, angle } = roomShape([ragged(box(14, 9)).map((p) => turn(p, 0.3))]);
    expect(poly).toHaveLength(4);
    expect(angle).toBeCloseTo(0.3, 1);
    expect(Math.abs(areaOf(poly))).toBeGreaterThan(110);
    expect(Math.abs(areaOf(poly))).toBeLessThan(150);
  });

  it('keeps the corner of an L-shaped room, with square walls', () => {
    const { poly } = roomShape([ragged([[0, 0], [20, 0], [20, 6], [7, 6], [7, 18], [0, 18]])]);
    expect(poly.length).toBeGreaterThanOrEqual(6);
    expect(inside(poly, 15, 14) || inside(poly, 3, 3)).toBe(true);
    poly.forEach(([x, y], i) => {
      const [a, b] = poly[(i + 1) % poly.length];
      expect(Math.min(Math.abs(a - x), Math.abs(b - y))).toBeLessThan(0.02);
    });
  });

  it('puts the narrow end of a fan-shaped hall at the top', () => {
    const { poly } = roomShape([ragged([[-14, 8], [-4, -9], [4, -9], [14, 8], [0, 11]]).map((p) => turn(p, 1))], true);
    const ys = poly.map((p) => p[1]);
    const wide = (y: number) => [...Array(200)].filter((_, i) => inside(poly, -20 + i * 0.2, y)).length;
    expect(wide(Math.min(...ys) + 1)).toBeLessThan(wide(Math.max(...ys) - 4));
  });

  it('cuts any simple shape into triangles of the same area', () => {
    const poly: Point[] = [[0, 0], [20, 0], [20, 6], [7, 6], [7, 18], [0, 18]];
    const t = triangles(poly);
    let area = 0;
    for (let i = 0; i < t.length; i += 3) area += Math.abs(areaOf([poly[t[i]], poly[t[i + 1]], poly[t[i + 2]]]));
    expect(area).toBeCloseTo(areaOf(poly));
    expect(areaOf(grow(box(10, 10), 1))).toBeCloseTo(144);
  });
});

describe('the designed model', () => {
  const model = (id: string) => ({ id, name: id, cameraUp: [0, 1, 0] }) as unknown as ModelEntry;
  const space = (id: string): Space => ({ ...guessSpace(model(id)), width: 14, depth: 10, outline: [ragged(box(14, 10))], points: 1 });
  const place = (id: string, name: string, floorId: string, x: number): Instance => ({ id, modelId: id, floorId, name, x, y: 0, rotation: 0, scale: 1, visible: true, locked: false, footprint: null });
  const poi = (id: string, name: string, x: number, z: number) => ({ id, name, category: 'Other', position: { x, y: 0, z } }) as PoiRecord;
  const pois = (id: string) => ({ desk: [poi('r', 'Reception', -3, 0), poi('d', 'Lab door', 7, 0), poi('l', 'Lift Area', -7, 0)], lab: [poi('e', 'Entrance', -7, 0), poi('a', 'Robotics Lab', 2, 2)], hall: [poi('e1', 'Entrance E1', -7, 0)] })[id] ?? [];
  const b = createBuilding('Campus', 2);
  const [ground, first] = b.floors;
  b.instances = [place('desk', 'Reception', ground.id, 0), place('lab', 'Robotics Lab', ground.id, 24), place('hall', 'Seminar Hall', first.id, 4)];
  const end = (instanceId: string, poiId: string) => ({ instanceId, poiId, view: null });
  b.connections = [
    { id: 'c', type: 'door', from: end('desk', 'd'), to: end('lab', 'e'), twoWay: true, label: '', reach: 2.5 },
    { id: 'l', type: 'elevator', from: end('desk', 'l'), to: end('hall', 'e1'), twoWay: true, label: '', reach: 2.5 },
  ];
  const made = buildMaquette(b, space, pois);

  it('has every visible room where the plan has it', () => {
    expect(made.rooms.map((r) => r.instanceId)).toEqual(['desk', 'lab', 'hall']);
    const lab = made.rooms[1].poly;
    expect(inside(lab, 24, 0)).toBe(true);
    expect(inside(lab, 0, 0)).toBe(false);
    const hidden = buildMaquette({ ...b, instances: b.instances.map((i) => (i.id === 'lab' ? { ...i, visible: false } : i)) }, space, pois);
    expect(hidden.rooms).toHaveLength(2);
  });

  it('draws corridors and lifts only for configured connections', () => {
    expect(made.paths.filter((p) => p.floorId === ground.id)).toHaveLength(1);
    const [line] = made.paths;
    const door = poiOnPlan(b.instances[0], space('desk'), pois('desk')[1]);
    expect(nearestOn(made.rooms[0].poly, line.points[0]).d).toBeLessThan(0.1);
    expect(Math.hypot(line.points[0][0] - door[0], line.points[0][1] - door[1])).toBeLessThan(1.5);
    expect(made.shafts).toHaveLength(1);
    expect([made.shafts[0].from, made.shafts[0].to]).toEqual([ground.id, first.id]);
    const none = buildMaquette({ ...b, connections: [] }, space, pois);
    expect(none.paths).toHaveLength(0);
    expect(none.shafts).toHaveLength(0);
  });

  it('keeps furniture inside its room and looks the same every time', () => {
    for (const r of made.rooms) {
      expect(r.items.length).toBeGreaterThan(0);
      for (const item of r.items) for (const [x, y] of item) expect(inside(r.poly, x, y) || nearestOn(r.poly, [x, y]).d < 0.3).toBe(true);
    }
    const again = buildMaquette(b, space, pois);
    expect(again.parts.map((p) => p.mesh.count)).toEqual(made.parts.map((p) => p.mesh.count));
  });

  it('holds only finite numbers', () => {
    for (const { mesh } of made.parts) {
      const bytes = mesh.bytes();
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < mesh.count; i++) for (const k of [0, 4, 8]) if (!Number.isFinite(view.getFloat32(i * STRIDE + k, true))) throw new Error(`vertex ${i}`);
    }
  });

  it('survives an empty building and an unknown kind of room', () => {
    expect(buildMaquette(createBuilding('New', 1), space, pois).rooms).toHaveLength(0);
    expect(buildMaquette({ ...b, connections: [], instances: [place('x', 'Zxqv', ground.id, 0)] }, (id) => guessSpace(model(id)), () => []).rooms).toHaveLength(1);
  });
});

describe('the New SAC', () => {
  const model = (id: string) => ({ id, name: id, cameraUp: [0, 1, 0] }) as unknown as ModelEntry;
  const space = (id: string): Space => ({ ...guessSpace(model(id)), width: 14, depth: 10, outline: [box(14, 10)], points: 1 });
  const poi = (id: string, name: string, x: number) => ({ id, name, category: 'Other', position: { x, y: 0, z: 0 } }) as PoiRecord;
  const pois = () => [poi('in', 'Entrance', -7), poi('lift', 'Lift Area', 7)];
  const b = createBuilding('New SAC', 3);
  b.instances = b.floors.map((f, i): Instance => ({ id: `r${i}`, modelId: `m${i}`, floorId: f.id, name: ['Reception', 'Lab', 'Living Room'][i], x: 12, y: 0, rotation: 0, scale: 1, visible: true, locked: false, footprint: null }));
  const end = (instanceId: string, poiId: string) => ({ instanceId, poiId, view: null });
  b.connections = [1, 2].map((n) => ({ id: `c${n}`, type: 'elevator' as const, from: end('r0', n === 1 ? 'lift' : 'in'), to: end(`r${n}`, 'in'), twoWay: true, label: '', reach: 2.5 }));
  const made = buildMaquette(b, space, pois);

  it('is worn by name, and can be taken off or put on by hand', () => {
    expect(made.shell).not.toBeNull();
    expect(buildMaquette({ ...b, name: 'Campus' }, space, pois).shell).toBeNull();
    expect(buildMaquette({ ...b, name: 'Campus', shell: 'new-sac' }, space, pois).shell).not.toBeNull();
    expect(buildMaquette({ ...b, shell: 'none' }, space, pois).shell).toBeNull();
  });

  it('keeps the floors of the building and adds the rest of the tower', () => {
    const { levels } = made.shell!;
    expect(levels).toHaveLength(7);
    expect(levels.slice(0, 3).map((l) => l.id)).toEqual(b.floors.map((f) => f.id));
    expect(levels.slice(0, 3).every((l) => l.note === null)).toBe(true);
    expect(levels.slice(3).every((l) => !!l.note)).toBe(true);
    expect(new Set(levels.map((l) => l.id)).size).toBe(7);
    for (const l of levels) expect(made.parts.filter((p) => p.floorId === l.id && p.skin).length).toBeGreaterThanOrEqual(4);
  });

  it('joins every floor with one lift', () => {
    expect(made.shafts).toHaveLength(1);
    expect(made.shafts[0].to).toBe(b.floors[2].id);
    const [x, z] = made.shell!.core;
    for (const f of b.floors) expect(made.paths.filter((p) => p.floorId === f.id).some((p) => p.points.some(([u, v]) => Math.hypot(u - x, v - z) < 0.3))).toBe(true);
  });

  it('holds only finite numbers', () => {
    for (const { mesh, floorId } of made.parts) {
      const bytes = mesh.bytes();
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < mesh.count; i++) for (const k of [0, 4, 8]) if (!Number.isFinite(view.getFloat32(i * STRIDE + k, true))) throw new Error(`${floorId} ${i}`);
    }
  });
});

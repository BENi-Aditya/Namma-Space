/** Routes through the two-room demo plan, live guidance, and the saved Innovation Lab locations. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { geometryFromGrid, orientationOf } from '../src/library/convert';
import { buildNavGrid, cellAt, isWalkable, type NavGrid } from '../src/navigation/navgrid';
import { Navigator, type NavContext } from '../src/navigation/navigator';
import type { Poi } from '../src/navigation/poi';
import { planRoute, routeLength, turnOf } from '../src/navigation/route';
import { toPoi } from '../src/pois/model';
import { orientationQuat } from '../src/scene/orientation';
import { CollisionWorld } from '../src/spatial/collision';
import { parseFloorPlan, planToMesh } from '../src/spatial/plan';
import { fitView, planTransform } from '../src/spatial/planView';
import type { Vec3Tuple } from '../src/utils/math';

const plan = parseFloorPlan(readFileSync('public/demo/rooms.spatial.json').toString());
const grid = buildNavGrid(new CollisionWorld(planToMesh(plan), 1));

/** Every sampled point of the route lies on walkable floor. */
function walkable(g: NavGrid, route: Vec3Tuple[]) {
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / (g.cell * 0.5));
    for (let s = 0; s <= steps; s++) {
      const t = s / Math.max(steps, 1);
      if (!isWalkable(g, cellAt(g, a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t))) return false;
    }
  }
  return true;
}

const points = (result: ReturnType<typeof planRoute>) => {
  if ('error' in result) throw new Error(result.error);
  return result.points;
};

describe('route planning', () => {
  it('goes through the doorway into the next room, never through the wall', () => {
    const route = points(planRoute(grid, [1, 0, 0.6], [9, 1.2, 0.6], 1));
    expect(walkable(grid, route)).toBe(true);
    // the straight line is 8 m but crosses the dividing wall
    expect(routeLength(route)).toBeGreaterThan(8.5);
    expect(route[route.length - 1][0]).toBeCloseTo(9, 0);
  });

  it('explains an unreachable destination', () => {
    const closed = buildNavGrid(new CollisionWorld(planToMesh({ ...plan, shapes: plan.shapes.filter((s) => s.type !== 'door') }), 1));
    expect(planRoute(closed, [1, 0, 1], [9, 0, 1], 1)).toEqual({ error: expect.stringContaining('No valid walkable route') });
    expect(planRoute(grid, [1, 0, 1], [40, 0, 40], 1)).toEqual({ error: expect.stringContaining('No valid walkable route') });
    expect(planRoute(grid, [1, 0, 1], [9, 9, 1], 1)).toEqual({ error: expect.stringContaining('another level') });
  });

  it('goes round furniture when there is a way', () => {
    const covered = (x: number, z: number) => x > 2 && x < 2.6 && z > 0.6 && z < 1.4;
    const avoid = (k: number) => covered(grid.originX + ((k % grid.width) + 0.5) * grid.cell, grid.originZ + (Math.floor(k / grid.width) + 0.5) * grid.cell);
    const inside = (route: Vec3Tuple[]) =>
      route.slice(1).some((b, i) => Array.from({ length: 101 }, (_, s) => s / 100).some((t) => avoid(cellAt(grid, route[i][0] + (b[0] - route[i][0]) * t, route[i][2] + (b[2] - route[i][2]) * t))));
    expect(inside(points(planRoute(grid, [1, 0, 1], [4.5, 0, 1], 1)))).toBe(true);
    const route = points(planRoute(grid, [1, 0, 1], [4.5, 0, 1], 1, avoid));
    expect(inside(route)).toBe(false);
    expect(walkable(grid, route)).toBe(true);
  });

  it('says which way to turn from the view direction', () => {
    const route: Vec3Tuple[] = [[0, 0, 0], [0, 0, -5]];
    expect(turnOf(route, 0, 1).text).toBe('Go straight');
    expect(turnOf(route, -90, 1).text).toBe('Turn left');
    expect(turnOf(route, 90, 1).text).toBe('Turn right');
    expect(turnOf(route, 180, 1).text).toBe('Turn around');
  });
});

describe('live guidance', () => {
  const poi: Poi = { id: 'p', name: 'Lab', category: 'Other', level: 0, position: [9, 1, 0.6] };
  const context: NavContext = { grid, unitsPerMeter: 1, feet: [1, 0, 0.6], yaw: 270 };
  const list = [poi];
  const navigator = new Navigator(() => context, (id) => list.find((p) => p.id === id));

  it('previews, counts down, replans off route and announces arrival', () => {
    navigator.choose('p');
    expect(navigator.get().status).toBe('ready');
    const total = navigator.get().metres;
    navigator.start();
    const path = navigator.get().route;
    context.feet = [(path[0][0] + path[1][0]) / 2, 0, (path[0][2] + path[1][2]) / 2];
    navigator.update();
    expect(navigator.get().metres).toBeLessThan(total);
    // wander somewhere else entirely: the route starts from there
    context.feet = [1, 0, 4.4];
    navigator.update();
    expect(navigator.get().route[0]).toEqual([1, expect.any(Number), 4.4]);
    expect(walkable(grid, navigator.get().route)).toBe(true);
    context.feet = [8.8, 0, 0.6];
    navigator.update();
    expect(navigator.get().status).toBe('arrived');
    expect(navigator.get().message).toBe('You have arrived at Lab.');
  });

  it('does nothing while nothing changes, and ends if the destination is deleted', () => {
    context.feet = [1, 0, 0.6];
    navigator.choose('p');
    let calls = 0;
    const stop = navigator.subscribe(() => calls++);
    for (let i = 0; i < 20; i++) navigator.update();
    expect(calls).toBe(0);
    list.length = 0;
    navigator.update();
    expect(navigator.get().status).toBe('idle');
    stop();
  });
});

describe('floor plan mapping', () => {
  it('round-trips world x/z and fits the whole floor', () => {
    const view = fitView([0, 0], [11, 5], 200, 250);
    const { toScreen, toWorld } = planTransform(view, 200, 250);
    const [x, y] = toScreen([11, 5]);
    expect(x).toBeLessThanOrEqual(200);
    expect(toWorld(x, y)[0]).toBeCloseTo(11);
    expect(toWorld(x, y)[1]).toBeCloseTo(5);
  });
});

const saved = '../apps/viewer/pois/img2988.json';

describe.skipIf(!existsSync(saved))('saved Innovation Lab locations (read only)', () => {
  it('are all reachable from the first one by a walkable route', () => {
    const json = (p: string) => JSON.parse(readFileSync(`../apps/viewer/${p}`, 'utf8'));
    const model = json('models.json').models.find((m: { id: string }) => m.id === 'img2988');
    const { mesh, unitsPerMeter } = geometryFromGrid(model, json(model.boundaryConfig));
    const lab = buildNavGrid(new CollisionWorld(mesh, unitsPerMeter, { radius: 0.1, eyeHeight: 1.6, stepHeight: 0.35 }));
    const frame = orientationQuat(orientationOf(model));
    const pois = json('pois/img2988.json').pois.map((r: Parameters<typeof toPoi>[0]) => toPoi(r, frame));
    const floor = lab.floor.find((v) => !Number.isNaN(v))!;
    const first: Vec3Tuple = [pois[0].position[0], floor, pois[0].position[2]];
    for (const p of pois.slice(1)) {
      const route = points(planRoute(lab, first, p.position, unitsPerMeter));
      expect(walkable(lab, route), p.name).toBe(true);
    }
  });
});

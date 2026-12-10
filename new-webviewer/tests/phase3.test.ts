/** SYNTHETIC two-room building (npm run make-test-scene). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CameraController } from '../src/camera/CameraController';
import { NavigationController } from '../src/engine/NavigationController';
import { PathFollower } from '../src/navigation/follower';
import { buildNavGrid, cellAt, isWalkable } from '../src/navigation/navgrid';
import { findPath } from '../src/navigation/pathfinding';
import { parsePois, searchPois } from '../src/navigation/poi';
import { CollisionWorld, WalkConstraint } from '../src/spatial/collision';
import { parseGlb } from '../src/spatial/glb';
import { parseFloorPlan, planToMesh } from '../src/spatial/plan';
import type { SpatialMesh } from '../src/spatial/types';
import type { Vec3Tuple } from '../src/utils/math';

const file = (n: string) => readFileSync(`public/demo/${n}`);
const glbMesh = () => {
  const b = file('rooms.collision.glb');
  return parseGlb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).mesh;
};
const sources: [string, () => SpatialMesh][] = [
  ['GLB mesh', glbMesh],
  ['floor plan', () => planToMesh(parseFloorPlan(file('rooms.spatial.json').toString()))],
];

describe.each(sources)('navigation over %s', (_name, mesh) => {
  const world = new CollisionWorld(mesh(), 1);
  const grid = buildNavGrid(world);
  const cell = (x: number, z: number) => cellAt(grid, x, z);

  const setup = (x: number, z: number) => {
    const camera = new CameraController();
    const paths: (Vec3Tuple[] | null)[] = [];
    const navigation = new NavigationController(camera, { onPath: (p) => paths.push(p), onMarker: () => {} });
    navigation.setWorld(world);
    camera.jumpTo({ position: [x, 1.6, z], yaw: 0, pitch: 0, fov: 80 });
    camera.setConstraint(new WalkConstraint(world), true);
    return { camera, navigation, paths };
  };
  const walk = (camera: CameraController, navigation: NavigationController, hz: number) => {
    const trail: Vec3Tuple[] = [];
    for (let i = 0; i < hz * 40 && navigation.moving; i++) {
      camera.update(1 / hz);
      trail.push(camera.getPose().position);
    }
    for (let i = 0; i < hz; i++) camera.update(1 / hz);
    return trail;
  };

  it('marks obstacles, restricted areas and walls as unwalkable', () => {
    expect(isWalkable(grid, cell(1, 1))).toBe(true);
    expect(isWalkable(grid, cell(2.75, 2.5))).toBe(false); // table
    expect(isWalkable(grid, cell(9.8, 1))).toBe(false); // restricted
    expect(isWalkable(grid, cell(6.1, 1))).toBe(false); // dividing wall
    expect(isWalkable(grid, cell(6.1, 2.6))).toBe(true); // door
  });

  it('routes between rooms through the door', () => {
    const path = findPath(grid, cell(1, 1), cell(10, 4))!;
    const crossing = path.findIndex((p) => p[0] > 6.1);
    const [a, b] = [path[crossing - 1], path[crossing]];
    const z = a[2] + ((b[2] - a[2]) * (6.1 - a[0])) / (b[0] - a[0]);
    expect(z).toBeGreaterThan(2.2);
    expect(z).toBeLessThan(3.0);
  });

  it.each([30, 144])('walks the whole route at %i Hz without jumps or collisions', (hz) => {
    const { camera, navigation } = setup(1, 1);
    expect(navigation.travelTo([10, 0, 4])).toBe('moving');
    const trail = walk(camera, navigation, hz);
    const end = camera.getPose().position;
    expect(end[0]).toBeCloseTo(10, 1);
    expect(end[2]).toBeCloseTo(4, 1);
    let maxSpeed = 0;
    for (let i = 1; i < trail.length; i++) {
      const [x, y, z] = trail[i];
      maxSpeed = Math.max(maxSpeed, Math.hypot(x - trail[i - 1][0], z - trail[i - 1][2]) * hz);
      expect(y).toBeCloseTo(1.6, 3);
      expect(world.overlaps([x, y, z], 0.2)).toBe(false);
    }
    expect(maxSpeed).toBeLessThanOrEqual(1.4 * 1.05);
  });

  it('walks around the table rather than through it', () => {
    const { camera, navigation } = setup(1, 2.5);
    expect(navigation.travelTo([5, 0, 2.5])).toBe('moving');
    for (const [x, , z] of walk(camera, navigation, 60)) {
      expect(x > 1.8 && x < 3.7 && z > 1.3 && z < 3.7).toBe(false);
    }
    expect(camera.getPose().position[0]).toBeCloseTo(5, 1);
  });

  it('rejects invalid destinations without moving', () => {
    const { camera, navigation } = setup(1, 1);
    for (const target of [[2.75, 0, 2.5], [9.8, 0, 1], [6.1, 0, 1], [20, 0, 20]] as Vec3Tuple[]) {
      expect(navigation.travelTo(target)).toBe('blocked');
    }
    for (let i = 0; i < 60; i++) camera.update(1 / 60);
    expect(camera.getPose().position).toEqual([1, 1.6, 1]);
  });

  it('click on the floor walks there; click on a wall or ceiling does not', () => {
    const { camera, navigation } = setup(1, 4);
    camera.jumpTo({ position: [1, 1.6, 4], yaw: 270, pitch: -35, fov: 80 }); // look toward +x, down
    expect(navigation.click(400, 300, 800, 600)).toBe('moving');
    walk(camera, navigation, 60);
    expect(camera.getPose().position[0]).toBeCloseTo(1 + 1.6 / Math.tan((35 * Math.PI) / 180), 1);
    camera.jumpTo({ position: [1, 1.6, 4], yaw: 270, pitch: 60, fov: 80 });
    expect(navigation.click(400, 300, 800, 600)).toBe('not-floor');
    camera.jumpTo({ position: [1, 1.6, 4], yaw: 90, pitch: 0, fov: 80 });
    expect(navigation.click(400, 300, 800, 600)).toBe('not-floor');
  });

  it('scrolling cancels a walk; looking around does not', () => {
    const { camera, navigation } = setup(1, 1);
    navigation.travelTo([10, 0, 4]);
    camera.rotate(50, 0);
    expect(navigation.moving).toBe(true);
    camera.zoom(100);
    expect(navigation.moving).toBe(false);
  });
});

describe('unreachable destination', () => {
  it('is rejected when two rooms have no door', () => {
    const plan = parseFloorPlan(file('rooms.spatial.json').toString());
    plan.shapes = plan.shapes.filter((s) => s.type !== 'door');
    const grid = buildNavGrid(new CollisionWorld(planToMesh(plan), 1));
    expect(findPath(grid, cellAt(grid, 1, 1), cellAt(grid, 10, 4))).toBeNull();
  });
});

describe('path follower', () => {
  it('covers the same distance at any frame rate and ends exactly', () => {
    const run = (hz: number, seconds: number) => {
      const f = new PathFollower([[0, 0, 0], [10, 0, 0]], 1.5, 2, 1);
      let x = 0;
      for (let i = 0; i < hz * seconds; i++) x = f.update(1 / hz).position[0];
      return x;
    };
    expect(run(30, 3)).toBeCloseTo(run(240, 3), 1);
    expect(run(60, 20)).toBeCloseTo(10, 3);
  });
});

describe('locations', () => {
  it('parses and searches, rejecting duplicates', () => {
    const pois = parsePois(file('rooms.pois.json').toString());
    expect(pois).toHaveLength(3);
    expect(searchPois(pois, 'room b')).toHaveLength(1);
    expect(() => parsePois(JSON.stringify({ version: 1, pois: [pois[0], pois[0]] }))).toThrow(/Duplicate/);
  });
});

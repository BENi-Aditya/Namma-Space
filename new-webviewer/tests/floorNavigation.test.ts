/** Floor circles, cursor picking, exact click-to-walk and WASD (synthetic two-room plan + Lobby grid). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CameraController } from '../src/camera/CameraController';
import { intentOf } from '../src/camera/KeyboardMove';
import { NavigationController } from '../src/engine/NavigationController';
import { cellAt, isWalkable } from '../src/navigation/navgrid';
import { pickFloor } from '../src/overlay/NavMarkers';
import { viewOf } from '../src/overlay/projection';
import { CollisionWorld, WalkConstraint } from '../src/spatial/collision';
import { fitFloorPlane, heightOn } from '../src/spatial/floorFit';
import { parseFloorPlan, planToMesh } from '../src/spatial/plan';
import type { Vec3Tuple } from '../src/utils/math';

const world = new CollisionWorld(planToMesh(parseFloorPlan(readFileSync('public/demo/rooms.spatial.json').toString())), 1);
const SIZE = [800, 600] as const;

const setup = (x = 1, z = 1, yaw = 270, pitch = -35) => {
  const camera = new CameraController();
  const navigation = new NavigationController(camera);
  navigation.setWorld(world);
  camera.jumpTo({ position: [x, 1.6, z], yaw, pitch, fov: 80 });
  camera.setConstraint(new WalkConstraint(world), true);
  navigation.placeMarkers([x, 1.6, z], []);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) camera.update(1 / 60);
  };
  return { camera, navigation, run };
};

describe('permanent circles', () => {
  const { navigation } = setup();
  const grid = navigation.grid!;

  it('cover both rooms on walkable floor, spaced out and away from walls', () => {
    const markers = navigation.markers;
    expect(markers.length).toBeGreaterThan(5);
    expect(markers.some((m) => m[0] > 6.5)).toBe(true);
    for (const m of markers) {
      expect(isWalkable(grid, cellAt(grid, m[0], m[2]))).toBe(true);
      expect(world.overlaps([m[0], 1, m[2]], 0.25)).toBe(false);
    }
    for (let i = 0; i < markers.length; i++)
      for (let j = 0; j < i; j++) expect(Math.hypot(markers[i][0] - markers[j][0], markers[i][2] - markers[j][2])).toBeGreaterThan(0.9);
  });
});

describe('cursor circle', () => {
  const { camera, navigation } = setup(1, 4);
  const source = navigation.source!;

  it('sits on the floor under the cursor and snaps onto a circle', () => {
    const pose = camera.getPose();
    const marker = source.markers.findIndex((m) => m[0] > 2 && m[0] < 5 && Math.abs(m[2] - 4) < 1);
    const view = viewOf(pose, ...SIZE);
    const screen = view.toScreen(view.toCamera(source.markers[marker >= 0 ? marker : 0]));
    const pick = pickFloor(source, pose, 400, 300, ...SIZE)!;
    expect(pick.point[1]).toBeCloseTo(0, 5);
    if (marker >= 0) expect(pickFloor(source, pose, screen[0], screen[1], ...SIZE)).toEqual({ point: source.markers[marker], marker });
  });

  it('is absent over walls and ceiling', () => {
    expect(pickFloor(source, { position: [1, 1.6, 4], yaw: 90, pitch: 0, fov: 80 }, 400, 300, ...SIZE)).toBeNull();
    expect(pickFloor(source, { position: [1, 1.6, 4], yaw: 270, pitch: 60, fov: 80 }, 400, 300, ...SIZE)).toBeNull();
  });
});

describe('click to walk', () => {
  it('stops exactly above the clicked point without overshooting or turning', () => {
    const { camera, navigation, run } = setup(1, 4);
    const before = camera.getPose();
    const target = pickFloor(navigation.source!, before, 400, 330, ...SIZE)!.point;
    const distance = Math.hypot(target[0] - 1, target[2] - 4);
    expect(navigation.click(400, 330, ...SIZE)).toBe('moving');
    let furthest = 0;
    for (let i = 0; i < 600; i++) {
      camera.update(1 / 60);
      const p = camera.getPose().position;
      furthest = Math.max(furthest, Math.hypot(p[0] - 1, p[2] - 4));
    }
    run(1);
    const end = camera.getPose();
    expect(end.position[0]).toBeCloseTo(target[0], 4);
    expect(end.position[2]).toBeCloseTo(target[2], 4);
    expect(end.position[1]).toBeCloseTo(1.6, 4);
    expect(furthest).toBeLessThanOrEqual(distance + 1e-4);
    expect([end.yaw, end.pitch]).toEqual([before.yaw, before.pitch]);
  });

  it('accepts a new destination while walking', () => {
    const { camera, navigation, run } = setup(1, 1);
    navigation.travelTo([5, 0, 4]);
    run(1);
    expect(navigation.travelTo([1, 0, 4])).toBe('moving');
    run(10);
    expect(camera.getPose().position[0]).toBeCloseTo(1, 3);
    expect(camera.getPose().position[2]).toBeCloseTo(4, 3);
  });
});

describe('WASD', () => {
  const walk = (keys: string[], yaw = 0) => {
    const { camera, navigation, run } = setup(4.8, 2.8, yaw, -30);
    navigation.setMoveIntent(intentOf(new Set(keys)));
    run(0.5);
    const p = camera.getTargetPose().position;
    return [p[0] - 4.8, p[1] - 1.6, p[2] - 2.8];
  };

  it('moves in all four directions relative to the view, keeping height', () => {
    expect(walk(['KeyW'])[2]).toBeLessThan(-0.4);
    expect(walk(['KeyS'])[2]).toBeGreaterThan(0.3);
    expect(walk(['KeyA'])[0]).toBeLessThan(-0.4);
    expect(walk(['KeyD'])[0]).toBeGreaterThan(0.4);
    expect(walk(['KeyW'], 270)[0]).toBeGreaterThan(0.4);
    expect(walk(['KeyW'])[1]).toBeCloseTo(0, 5);
  });

  it('is no faster diagonally', () => {
    const straight = Math.hypot(...walk(['KeyD']));
    expect(Math.hypot(...walk(['KeyW', 'KeyD']))).toBeCloseTo(straight, 2);
  });

  it('stops at walls and cancels a walk', () => {
    const { camera, navigation, run } = setup(1, 1, 90, 0); // facing -x
    navigation.travelTo([5, 0, 4]);
    navigation.setMoveIntent(intentOf(new Set(['KeyW'])));
    run(5);
    expect(navigation.moving).toBe(false);
    const p: Vec3Tuple = camera.getPose().position;
    expect(p[0]).toBeGreaterThan(0.2);
    expect(p[0]).toBeLessThan(0.45);
  });
});

describe('floor fitting', () => {
  it('recovers a sloped floor under furniture', () => {
    const points: number[] = [];
    for (let x = 0; x < 6; x += 0.05) {
      for (let z = 0; z < 6; z += 0.05) {
        const y = 0.06 * z + 0.02 + (((x * 131 + z * 17) % 1) - 0.5) * 0.01;
        points.push(x, x > 4.5 && z < 2 ? y + 0.7 : y, z);
      }
    }
    const plane = fitFloorPlane(new Float32Array(points), 0, 1.6, () => true)!;
    for (const z of [0.5, 5.5]) expect(heightOn(plane, 2, z)).toBeCloseTo(0.06 * z + 0.02, 1);
  });
});

describe('circles around obstacles', () => {
  const { navigation } = setup(1, 4);
  const source = navigation.source!;
  // the dividing wall of the two-room plan stands between the eye and the second room
  const marker = source.markers.findIndex((m) => m[0] > 6.5);
  const eye: Vec3Tuple = [3, 1.6, source.markers[marker][2]];
  const target = source.markers[marker];
  const pose = {
    position: eye,
    yaw: (Math.atan2(eye[0] - target[0], eye[2] - target[2]) * 180) / Math.PI,
    pitch: (-Math.atan2(1.6, Math.hypot(target[0] - eye[0], target[2] - eye[2])) * 180) / Math.PI,
    fov: 80,
  };

  it('are not hidden by walls that only trace the edge of a walkable map', () => {
    const only = { ...source, markers: [target] };
    expect(pickFloor({ ...only, openEdges: true }, pose, 400, 300, ...SIZE)).toEqual({ point: target, marker: 0 });
  });

  it('are picked by clicking just outside the drawn ring', () => {
    const only = { ...source, markers: [target], openEdges: true };
    expect(pickFloor(only, pose, 400, 292, ...SIZE)?.marker).toBe(0);
  });
});

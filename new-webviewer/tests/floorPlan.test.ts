import { describe, expect, it } from 'vitest';
import { CameraController } from '../src/camera/CameraController';
import { GeometryController } from '../src/engine/GeometryController';
import { planLevels, type LevelEstimate } from '../src/spatial/floorDetect';
import type { FloorPlan } from '../src/spatial/types';

const estimate = (floorY: number, ceilingY: number): LevelEstimate => ({ floorY, ceilingY, floorSupport: 1, ceilingSupport: 1, tilt: null });
const room: FloorPlan = {
  version: 1,
  floorY: 0,
  ceilingY: 3,
  unitsPerMeter: 1,
  shapes: [{ type: 'room', points: [[0, 0], [5, 0], [5, 5], [0, 5]] }],
};

describe('floor plan defaults', () => {
  it('ignores a detected ceiling that is far below head height', () => {
    // values measured on the Innovation Lab scan: a low surface was taken for the ceiling
    const eye: [number, number, number] = [0, 0.0132, 0];
    const levels = planLevels(estimate(-0.0817, -0.0597), eye, 1.6, { floorY: -0.0818, unitsPerMeter: 0.059375 });
    expect(levels.ceilingFromScan).toBe(false);
    expect(levels.floorY + 1.6 * levels.unitsPerMeter).toBeCloseTo(eye[1], 3);
    expect((levels.ceilingY - levels.floorY) / levels.unitsPerMeter).toBeCloseTo(3);
  });

  it('keeps the eye height without collision geometry', () => {
    const levels = planLevels(estimate(-2, -1.6), [0, -0.4, 0], 1.6, null);
    expect(levels.floorY + 1.6 * levels.unitsPerMeter).toBeCloseTo(-0.4);
    expect(levels.ceilingY).toBeGreaterThan(-0.4);
  });

  it('uses a believable detected ceiling', () => {
    const levels = planLevels(estimate(0, 3.2), [0, 1.6, 0], 1.6, null);
    expect(levels).toMatchObject({ ceilingY: 3.2, ceilingFromScan: true, unitsPerMeter: 1 });
  });
});

describe('applying a floor plan', () => {
  it('keeps the position and view direction of someone standing inside it', () => {
    const camera = new CameraController();
    const geometry = new GeometryController(camera);
    geometry.setPlan(room);
    const pose = { position: [2, 1.6, 2] as [number, number, number], yaw: 40, pitch: -55, fov: 80 };
    expect(geometry.engage(pose)).toBe(true);
    camera.update(0.016);
    const now = camera.getPose();
    expect(now.position).toEqual(pose.position);
    expect([now.yaw, now.pitch]).toEqual([40, -55]);
  });

  it('restores the normal body radius after a library grid', () => {
    const geometry = new GeometryController(new CameraController());
    geometry.setPlan(room);
    geometry.setMesh(geometry.world!.mesh, 1, 'grid');
    expect(geometry.agent.radius).toBe(0.1);
    geometry.setPlan(room);
    expect(geometry.agent.radius).toBe(0.25);
  });
});

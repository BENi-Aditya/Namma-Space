import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanPly } from '../src/cleanup/cleanPly';
import { CollisionWorld, WalkConstraint } from '../src/spatial/collision';
import { detectLevels } from '../src/spatial/floorDetect';
import { parseGlb } from '../src/spatial/glb';
import { orientationQuat, rotatePoints } from '../src/scene/orientation';
import { analysePly } from '../src/scene/samplePly';
import { computeSceneLayout } from '../src/scene/sceneLayout';
import { parseFloorPlan, planToMesh } from '../src/spatial/plan';
import type { SpatialMesh } from '../src/spatial/types';
import type { Vec3Tuple } from '../src/utils/math';

// Fixtures come from `npm run make-test-scene` (SYNTHETIC two-room building).
const file = (n: string) => readFileSync(`public/demo/${n}`);
const glb = () => {
  const b = file('rooms.collision.glb');
  return parseGlb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};
const plan = () => parseFloorPlan(file('rooms.spatial.json').toString());

if (!existsSync('public/demo/rooms.ply')) throw new Error('Run `npm run make-test-scene` first.');

const sources: [string, () => SpatialMesh][] = [
  ['GLB mesh', () => glb().mesh],
  ['floor plan', () => planToMesh(plan())],
];

describe.each(sources)('collision from %s', (_name, mesh) => {
  const world = new CollisionWorld(mesh(), 1);
  const walk = new WalkConstraint(world);
  const eye = (x: number, z: number): Vec3Tuple => [x, 1.6, z];
  const move = (a: [number, number], b: [number, number]) => walk.constrainMove(eye(...a), eye(...b));
  const R = 0.25;

  it('moves freely in open space at a constant eye height', () => {
    const p = move([1, 1], [1, 4]);
    expect(p[2]).toBeCloseTo(4, 3);
    expect(p[1]).toBeCloseTo(1.6, 6);
  });
  it('stops at outer walls, even with a huge step', () => {
    expect(move([1, 4], [-50, 4])[0]).toBeGreaterThanOrEqual(R - 1e-3);
    expect(move([1, 4], [1, 80])[2]).toBeLessThanOrEqual(5 - R + 1e-3);
  });
  it('does not pass the dividing wall', () => {
    expect(move([5, 1], [8, 1])[0]).toBeLessThanOrEqual(6 - R + 1e-3);
  });
  it('passes through the door', () => {
    expect(move([5, 2.6], [8, 2.6])[0]).toBeCloseTo(8, 2);
  });
  it('is blocked by the table, which is below eye height', () => {
    expect(move([1, 2.5], [5, 2.5])[0]).toBeLessThanOrEqual(2 - R + 1e-3);
  });
  it('is blocked by the restricted region', () => {
    expect(move([8, 1], [10, 1])[0]).toBeLessThanOrEqual(9 - R + 1e-3);
  });
  it('slides along a wall', () => {
    const p = move([1, 4], [3, 7]);
    expect(p[2]).toBeLessThanOrEqual(5 - R + 1e-3);
    expect(p[0]).toBeGreaterThan(2.5);
  });
  it('ignores vertical input: no going through floor or ceiling', () => {
    for (const y of [-20, 20]) expect(walk.constrainMove(eye(1, 1), [1, y, 1])[1]).toBeCloseTo(1.6, 6);
  });
  it('free-flight sweep stops at floor and ceiling', () => {
    expect(world.sweep(eye(1, 1), [1, -20, 1], [0], false)[1]).toBeGreaterThanOrEqual(R - 1e-3);
    expect(world.sweep(eye(1, 1), [1, 20, 1], [0], false)[1]).toBeLessThanOrEqual(3 - R + 1e-3);
  });
  it('never escapes the building under random movement', () => {
    let seed = 3;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let p = eye(1, 1);
    for (let i = 0; i < 600; i++) {
      p = walk.constrainMove(p, [p[0] + (random() - 0.5) * 3, 1.6, p[2] + (random() - 0.5) * 3]);
      const inA = p[0] > 0 && p[0] < 6 && p[2] > 0 && p[2] < 5;
      const inB = p[0] > 6.2 && p[0] < 11 && p[2] > 0 && p[2] < 5;
      const inDoor = p[0] >= 6 - 1e-6 && p[0] <= 6.2 + 1e-6 && p[2] > 2 && p[2] < 3.2;
      expect(inA || inB || inDoor).toBe(true);
    }
  });
});

describe('GLB import', () => {
  it('reads categories from node names', () => {
    const { mesh, warnings } = glb();
    expect(warnings).toEqual([]);
    expect(new Set(mesh.categories).size).toBe(5);
  });
  it('rejects non-GLB data', () => {
    expect(() => parseGlb(new ArrayBuffer(40))).toThrow(/Not a GLB/);
  });
});

describe('floor detection (synthetic)', () => {
  const points = () => {
    const out: number[] = [];
    let seed = 5;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 4000; i++) {
      const x = r() * 8, z = r() * 6;
      out.push(x, 0.052 * x + (r() - 0.5) * 0.02, z); // floor rising ~3 degrees toward +x
      out.push(x, 3 + 0.052 * x, z);
      out.push(0, r() * 3, z);
    }
    return new Float32Array(out);
  };
  it('finds the layers and the tilt', () => {
    const e = detectLevels(points())!;
    expect(e.ceilingY - e.floorY).toBeGreaterThan(2.6);
    expect(e.tilt!.z).toBeCloseTo(-2.98, 0);
    expect(Math.abs(e.tilt!.x)).toBeLessThan(0.5);
  });
});

describe('floor detection on the synthetic PLY', () => {
  it('finds floor 0 and ceiling 3', async () => {
    const { samples } = await analysePly(new Blob([file('rooms.ply')]));
    const world = rotatePoints(samples, orientationQuat({ up: '-y', tiltX: 0, tiltZ: 0 }));
    const e = detectLevels(world)!;
    expect(e.floorY).toBeCloseTo(0, 1);
    expect(e.ceilingY).toBeCloseTo(3, 1);
  });
});

describe('cleanup', () => {
  const source = () => new Blob([file('rooms.ply')]);
  const none = { minOpacity: 0, maxSize: 0, clusterVoxel: 0, minCluster: 0, region: null };
  const identityForDemo: [number, number, number, number] = [0, 0, 1, 0]; // 180 degrees about Z

  it('region filter removes exactly the floaters and leaves the source untouched', async () => {
    const original = source();
    const result = await cleanPly(
      original,
      { ...none, region: { polygons: [[[0, 0], [11, 0], [11, 5], [0, 5]]], minY: 0, maxY: 3, margin: 0.1 } },
      identityForDemo,
    );
    expect(result.total - result.kept).toBe(600);
    expect(original.size).toBe(file('rooms.ply').length);
    expect(result.blob.size).toBe(original.size - 600 * 56 + (String(result.kept).length - String(result.total).length));
    const again = await cleanPly(result.blob, none, identityForDemo);
    expect(again.total).toBe(result.kept);
  });
  it('cluster filter removes small detached clumps', async () => {
    const result = await cleanPly(source(), { ...none, clusterVoxel: 0.5, minCluster: 1000 }, identityForDemo);
    expect(result.removed.isolated).toBe(600);
  });
  it('refuses to remove everything', async () => {
    await expect(cleanPly(source(), { ...none, maxSize: 1e-6 }, identityForDemo)).rejects.toThrow(/every/);
  });
});

describe('start view', () => {
  it('stands at eye height inside a room of the synthetic scene', async () => {
    const { samples } = await analysePly(new Blob([file('rooms.ply')]));
    const { start } = computeSceneLayout(rotatePoints(samples, orientationQuat({ up: '-y', tiltX: 0, tiltZ: 0 })));
    const [x, y, z] = start.position;
    expect(y).toBeGreaterThan(1.4);
    expect(y).toBeLessThan(1.8);
    expect(x > 0 && x < 11 && z > 0 && z < 5).toBe(true);
  });
});

describe('cleanup defaults', () => {
  it('the panel default cluster size removes only the planted floaters', async () => {
    const result = await cleanPly(
      new Blob([file('rooms.ply')]),
      { minOpacity: 0, maxSize: 1.5, clusterVoxel: 0.25, minCluster: 700, region: null },
      [0, 0, 1, 0],
    );
    expect(result.total - result.kept).toBe(600);
  });
});

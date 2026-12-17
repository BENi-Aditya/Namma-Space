/** Uses the REAL library data in apps/viewer (manifest, walkable grids, locations). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Vec3 } from 'playcanvas';
import { cropBox, cropFrame, cropOf, geometryFromGrid, orientationOf, poisOf, quatFromXYZ, startPose, toViewState, toViewer, xyzFromQuat } from '../src/library/convert';
import type { BoundaryGrid, Manifest, PoiConfig } from '../src/library/manifest';
import { buildNavGrid, cellAt, nearestWalkable } from '../src/navigation/navgrid';
import { findPath } from '../src/navigation/pathfinding';
import { orientationQuat } from '../src/scene/orientation';
import { pointCloudToSplats } from '../src/scene/pointCloud';
import { parsePlyHeader } from '../src/scene/plyHeader';
import { CollisionWorld, DEFAULT_AGENT } from '../src/spatial/collision';

const read = <T>(p: string) => JSON.parse(readFileSync(`../apps/viewer/${p}`, 'utf8')) as T;
const manifest = read<Manifest>('models.json');

describe('saved views from models.json', () => {
  it.each(manifest.models.filter((m) => m.viewState?.camera))('$id survives a round trip', (model) => {
    const aspect = 16 / 9;
    const pose = startPose(model, aspect)!;
    const saved = toViewState(model, pose, orientationOf(model), cropOf(model), aspect);
    const again = startPose({ ...model, viewState: saved }, aspect)!;
    again.position.forEach((v, i) => expect(v).toBeCloseTo(pose.position[i], 4));
    expect(again.yaw).toBeCloseTo(pose.yaw, 3);
    expect(again.pitch).toBeCloseTo(pose.pitch, 3);
    expect(cropOf({ ...model, viewState: saved })).toEqual(cropOf(model));
  });

  it('Euler conversion matches the old three.js XYZ order', () => {
    const e = { x: -1.55, y: 0.3, z: 0.2 };
    const back = xyzFromQuat(quatFromXYZ(e.x, e.y, e.z));
    expect([back.x, back.y, back.z].map((v) => +v.toFixed(5))).toEqual([e.x, e.y, e.z]);
    // Rx * Ry * Rz applies z first
    const v = quatFromXYZ(Math.PI / 2, 0, Math.PI / 2).transformVector(new Vec3(1, 0, 0));
    expect(v.z).toBeCloseTo(1, 5);
  });

  it('turns Z-up models the right way up', () => {
    const model = manifest.models.find((m) => m.id === 'img2990')!;
    const up = orientationQuat(orientationOf(model)).transformVector(new Vec3(0, 0, 1));
    expect(up.y).toBeCloseTo(1, 5);
    expect(toViewer(model)([0, 0, 1])[1]).toBeCloseTo(1, 5);
  });

  it('keeps the saved crop of cropped models', () => {
    const model = manifest.models.find((m) => m.id === 'IMG_2008');
    if (!model) return;
    const frame = cropFrame(model);
    const box = cropBox(cropOf(model), frame.min, frame.max)!;
    // percentages of the old viewer's nominal box (the manifest bounds, else 30 units a side)
    const size = model.bounds ?? [30, 30, 30];
    expect(box.min[0]).toBeCloseTo(-size[0] / 2 + size[0] * 0.48);
    expect(box.max[2]).toBeCloseTo(-size[2] / 2 + size[2] * 0.52);
  });
});

describe.each(manifest.models.filter((m) => m.boundaryConfig))('$id walkable grid and locations', (model) => {
  const { mesh, unitsPerMeter } = geometryFromGrid(model, read<BoundaryGrid>(model.boundaryConfig!));
  const world = new CollisionWorld(mesh, unitsPerMeter, { ...DEFAULT_AGENT, radius: 0.1 });
  const grid = buildNavGrid(world);

  it('can walk from the saved view to every location', () => {
    const start = startPose(model, 1.6)!.position;
    const from = nearestWalkable(grid, start[0], start[2], world.radius * 20);
    expect(from).toBeGreaterThanOrEqual(0);
    // a freshly added model has a walkable area before anyone has added locations
    for (const poi of model.poiConfig ? poisOf(model, read<PoiConfig>(model.poiConfig)) : []) {
      // locations may be marked on a wall or just beyond it; navigation allows 3 m
      const to = nearestWalkable(grid, poi.position[0], poi.position[2], world.radius * 30);
      expect(to, poi.name).toBeGreaterThanOrEqual(0);
      expect(findPath(grid, from, to), poi.name).not.toBeNull();
    }
    expect(cellAt(grid, 999, 999)).toBe(-1);
  });
});

describe('point clouds', () => {
  it('become splats the renderer accepts', async () => {
    const header = `ply\nformat binary_little_endian 1.0\nelement vertex 2\n${['x', 'y', 'z'].map((n) => `property float ${n}`).join('\n')}\n${['red', 'green', 'blue'].map((n) => `property uchar ${n}`).join('\n')}\nend_header\n`;
    const record = new Uint8Array(30);
    new DataView(record.buffer).setFloat32(15, 1, true);
    const out = (await pointCloudToSplats(new Blob([header, record])))!;
    const info = parsePlyHeader(new Uint8Array(await out.arrayBuffer()), out.size);
    expect(info.splatCount).toBe(2);
    expect(await pointCloudToSplats(out)).toBeNull();
  });
});


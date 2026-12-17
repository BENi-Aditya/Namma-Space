import { describe, expect, it } from 'vitest';
import { cleanPly, erasedBits } from '../src/cleanup/cleanPly';
import { eraseStroke, type EraseStroke, type SplatColumns } from '../src/cleanup/eraser';
import { HiddenFinder, indicesAt, type HiddenSplats } from '../src/cleanup/hidden';

const NONE: [number, number, number, number] = [0, 0, 0, 1];
const OFF = { minOpacity: 0, maxSize: 0, clusterVoxel: 0, minCluster: 0, region: null };

/** Looking down -Z from the origin with a 90 degree view: x = z lands on the screen edge. */
const stroke = (patch: Partial<EraseStroke> = {}): EraseStroke => ({
  pose: { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 90 },
  width: 800, height: 600, radius: 20, path: [400, 300], minSize: 0, crop: null, ...patch,
});
const columns = (rows: [number, number, number, number][]): SplatColumns => {
  const size = rows.map((r) => Math.log(r[3]));
  return { x: rows.map((r) => r[0]), y: rows.map((r) => r[1]), z: rows.map((r) => r[2]), s0: size, s1: size, s2: size };
};
const erase = (rows: [number, number, number, number][], s = stroke(), q = NONE) => {
  const out = new Uint8Array(rows.length);
  eraseStroke(columns(rows), q, s, out);
  return [...out];
};

/** A splat file with the given positions and sizes. */
function ply(rows: [number, number, number, number][]) {
  const names = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
  const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${rows.length}\n${names.map((n) => `property float ${n}\n`).join('')}end_header\n`;
  const body = new Float32Array(rows.flatMap(([x, y, z, s], i) => [x, y, z, i, 0, 0, 2, Math.log(s), Math.log(s), Math.log(s), 1, 0, 0, 0]));
  return new File([header, body], 'room.ply');
}
const ids = async (file: Blob) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);
  const body = new Float32Array(bytes.slice(text.indexOf('end_header\n') + 11).buffer);
  return Array.from({ length: body.length / 14 }, (_, i) => body[i * 14 + 3]);
};

/** Positions of the hidden splats, with the file arriving in pieces of `size` bytes. */
async function blobsOf(file: File, hidden: HiddenSplats, size = 1000) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const finder = new HiddenFinder(hidden, bytes.length);
  for (let i = 0; i < bytes.length; i += size) finder.push(bytes.subarray(i, i + size));
  return [...finder.positions()];
}

describe('eraser brush', () => {
  it('erases what is under the brush, not beside or behind the camera', () => {
    expect(erase([[0, 0, -5, 0.01], [3, 0, -5, 0.01], [0, 0, 5, 0.01]])).toEqual([1, 0, 0]);
  });

  it('follows the path between two points', () => {
    const s = stroke({ path: [200, 300, 600, 300] });
    // x = -0.5 * depth is 200 px left of the middle
    expect(erase([[-2.5, 0, -5, 0.01], [1, 0, -5, 0.01], [0, 1, -5, 0.01]], s)).toEqual([1, 1, 0]);
  });

  it('catches a large blob by its visible part', () => {
    expect(erase([[2, 0, -5, 2.5], [2, 0, -5, 0.01]])).toEqual([1, 0]);
  });

  it('can be limited to large splats, so walls stay', () => {
    expect(erase([[0, 0, -5, 0.5], [0, 0, -5, 0.02]], stroke({ minSize: 0.15 }))).toEqual([1, 0]);
  });

  it('leaves splats the overview hides alone', () => {
    const box = { centerX: 0, centerZ: -5, yaw: 0, halfX: 2, halfZ: 2, floorY: -1, ceilingY: 1 };
    const s = stroke({ crop: { box, margin: 0, below: 0, above: -0.5, maxSize: 0 }, radius: 100 });
    expect(erase([[0, 0, -5, 0.01], [0, 0.7, -5, 0.01], [0, 0, -9, 0.01]], s)).toEqual([1, 0, 0]);
  });

  it('writes the same result to a copy, for a Z-up file too', async () => {
    const h = Math.SQRT1_2;
    // a quarter turn about X takes file (0, 5, 0) to world (0, 0, -5)
    const turn: [number, number, number, number] = [-h, 0, 0, h];
    const file = ply([[0, 5, 0, 0.01], [3, 5, 0, 0.01], [0, -5, 0, 0.01]]);
    const result = await cleanPly(file, OFF, turn, undefined, [stroke()]);
    expect(result.removed).toEqual({ erased: 1 });
    expect(await ids(result.blob)).toEqual([1, 2]);
    const bits = await erasedBits(file, turn, [stroke()]);
    expect(bits).toMatchObject({ count: 3, removed: 1 });
    expect(await blobsOf(file, bits)).toEqual([0, 5, 0]);
  });
});

describe('blobs hidden by Automate', () => {
  const file = ply([[0, 0, 0, 1], [1, 0, 0, 1], [2, 0, 0, 1], [3, 0, 0, 1]]);

  it('are found however the download is cut up, first splat in the highest bit', async () => {
    const hidden = { count: 4, removed: 2, bits: btoa(String.fromCharCode(0b10100000)) };
    for (const size of [7, 50, 100000]) expect(await blobsOf(file, hidden, size)).toEqual([0, 0, 0, 2, 0, 0]);
  });

  it('are ignored for another version of the model', async () => {
    expect(await blobsOf(file, { count: 5, removed: 1, bits: btoa('\x80') })).toEqual([]);
  });

  it('are found again after the engine reorders the splats', () => {
    const found = indicesAt(new Float32Array([2, 0, 0, 0.1, 1, 0]), new Float32Array([0.1, 3, 2, 0.1]), [1, 0, 0, 2], [0, 0, 0, 0], 4);
    expect([...found]).toEqual([0, 2]);
  });
});
import { refineStroke, Refinements } from '../src/cleanup/refine';
import { readVertices } from '../src/cleanup/cleanPly';

it('refines visible surfaces, protects background and feathers the boundary', () => {
  const s = columns([[0,0,-2,.04],[0,0,-5,.04],[.02,0,-3,.05],[1,0,-2,.1],[-.08,0,-2,.04]]);
  const result = refineStroke({...s, opacity:[2,2,2,2,2]}, NONE, stroke(), new Uint8Array(5), 1);
  expect([...result.rows]).toEqual([0,2,4]);
  expect(result.values[0]).toBeGreaterThan(result.values[2]);
  const edits = new Refinements(() => {});
  edits.add(result,5);
  edits.add(result,5);
  expect(edits.amount![0]).toBe(result.values[0]);
  edits.undo();
  edits.undo();
  expect(edits.amount![0]).toBe(0);
  edits.redo();
  expect(edits.amount![0]).toBe(result.values[0]);
});

it('exports scale changes in file order and preserves the source', async () => {
  const file = ply([[0,0,-2,.04],[1,0,-3,.05]]);
  const layout = await readVertices(file);
  const {blob} = await cleanPly(file, OFF, NONE, () => {}, [], undefined, {
    x: Float32Array.of(1,0), y: Float32Array.of(0,0), z: Float32Array.of(-3,-2), amount: Uint8Array.of(100,0), photo: Int8Array.of(25,-12,0,0,0,0)
  });
  const view = new DataView(await blob.arrayBuffer());
  const dc = layout.headerBytes + layout.offset('f_dc_0');
  expect(view.getFloat32(dc,true)).toBe(0);
  expect(view.getFloat32(dc+layout.stride,true)).toBeCloseTo(1+25*100/155/255/.28209479);
  for (const axis of ['scale_0','scale_1','scale_2']) {
    const at = layout.headerBytes + layout.offset(axis);
    expect(view.getFloat32(at,true)).toBeCloseTo(Math.log(.04));
    expect(view.getFloat32(at+layout.stride,true)).toBeCloseTo(Math.log(.05)-.1);
    expect(new DataView(await file.arrayBuffer()).getFloat32(at+layout.stride,true)).toBeCloseTo(Math.log(.05));
  }
});

it('adds painted photo samples to the PLY vertex table', async () => {
  const file = ply([[0,0,-2,.04]]);
  const {blob} = await cleanPly(file, OFF, NONE, () => {}, [], undefined, {
    x: Float32Array.of(0), y: Float32Array.of(0), z: Float32Array.of(-2), amount: Uint8Array.of(0),
    patch: Uint8ClampedArray.of(255,0,0,255,0,0,0,0)
  });
  const l=await readVertices(blob);
  expect(l.count).toBe(2);
  expect(new DataView(await blob.arrayBuffer()).getFloat32(l.headerBytes+l.stride+l.offset('f_dc_0'),true)).toBeCloseTo(.5/.28209479);
});

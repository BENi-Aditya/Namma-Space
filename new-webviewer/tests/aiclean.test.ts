import { describe, expect, it } from 'vitest';
import { fingerprintOf, parseMeta, sampleRows } from '../src/aiclean/bundle';
import { EditStack } from '../src/aiclean/edits';
import { engineToFile, fileToEngine } from '../src/aiclean/order';
import { gaussiansAtPixel, unrotate, type FileCamera, type GaussianColumns } from '../src/aiclean/pixel';
import { choose, DIM, gatesAt, inverseNorms, queryFrom, scores } from '../src/aiclean/segment';

/** Deterministic noise. */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** Unit rows as signed bytes, the way scripts/saga/bundle.py stores them. */
function quantised(rows: number[][]): Int8Array {
  const out = new Int8Array(rows.length * DIM);
  rows.forEach((row, i) => {
    const n = Math.hypot(...row) || 1;
    row.forEach((v, k) => (out[i * DIM + k] = Math.max(-127, Math.min(127, Math.round((v / n) * 127)))));
  });
  return out;
}

describe('SAGA scoring', () => {
  it('matches a plain float implementation of the GUI formula', () => {
    const rand = rng(5);
    const rows = Array.from({ length: 4000 }, () => Array.from({ length: DIM }, () => rand() - 0.5));
    const features = quantised(rows);
    const weight = Array.from({ length: DIM }, () => rand() * 4 - 2);
    const bias = Array.from({ length: DIM }, () => rand() * 2 - 1);
    const gate = gatesAt(weight, bias, 0.6);
    const queryRow = 123;
    const query = queryFrom(features, [queryRow], [1], gate)!;
    const got = scores(features, rows.length, gate, inverseNorms(features, rows.length, gate), [query]);

    // reference, in doubles on the unquantised rows (saga_gui.py: normalize, gate, normalize, dot)
    const unit = (v: number[]) => v.map((x) => x / Math.hypot(...v));
    const gated = (row: number[]) => unit(unit(row).map((x, k) => x * gate[k]));
    const q = gated(rows[queryRow]);
    let worst = 0;
    const expected = rows.map((row) => {
      const g = gated(row);
      return (g.reduce((s, x, k) => s + x * q[k], 0) + 1) / 2;
    });
    expected.forEach((e, i) => (worst = Math.max(worst, Math.abs(e - got[i]))));
    expect(worst).toBeLessThan(0.01);
    // the row asked about is its own best match
    expect(got[queryRow]).toBeGreaterThan(0.99);
    // the same rows are chosen except a sliver at the threshold
    const a = choose(got, null, 0.8, null);
    const b = expected.flatMap((e, i) => (e > 0.8 ? [i] : []));
    const diff = new Set([...a].filter((i) => !b.includes(i)).concat(b.filter((i) => !a.includes(i))));
    expect(diff.size / rows.length).toBeLessThan(0.01);
  });

  it('takes the best of several prompts and removes what negative prompts match', () => {
    const features = quantised([
      [1, 0, 0], [0.99, 0.05, 0], [0, 1, 0], [0, 0.99, 0.05], [0, 0, 1], [0.7, 0.7, 0],
    ].map((r) => [...r, ...new Array(DIM - 3).fill(0)]));
    const gate = new Float32Array(DIM).fill(1);
    const inverse = inverseNorms(features, 6, gate);
    const q = (row: number) => queryFrom(features, [row], [1], gate)!;
    const a = scores(features, 6, gate, inverse, [q(0)]);
    expect([...choose(a, null, 0.9, null)]).toEqual([0, 1]);
    const both = scores(features, 6, gate, inverse, [q(0), q(2)]);
    expect([...choose(both, null, 0.9, null)]).toEqual([0, 1, 2, 3]);
    const neg = scores(features, 6, gate, inverse, [q(1)]);
    expect([...choose(both, neg, 0.9, null)]).toEqual([2, 3]);
    expect([...choose(both, null, 0.9, Uint8Array.of(0, 0, 1, 0, 0, 0))]).toEqual([0, 1, 3]);
  });

  it('a gate that hides a dimension makes rows that differ only there agree', () => {
    const features = quantised([[1, 1], [1, -1]].map((r) => [...r, ...new Array(DIM - 2).fill(0)]));
    const open = new Float32Array(DIM).fill(1);
    const shut = new Float32Array(DIM).fill(1);
    shut[1] = 0;
    const at = (gate: Float32Array) => scores(features, 2, gate, inverseNorms(features, 2, gate), [queryFrom(features, [0], [1], gate)!]);
    expect(at(open)[1]).toBeCloseTo(0.5, 1);
    expect(at(shut)[1]).toBeGreaterThan(0.99);
  });

  it('gives no query for an empty pixel or rows without features', () => {
    const features = new Int8Array(DIM * 2);
    const gate = new Float32Array(DIM).fill(1);
    expect(queryFrom(features, [0, 1], [1, 1], gate)).toBeNull();
    expect(queryFrom(features, [], [], gate)).toBeNull();
  });
});

const camera = (patch: Partial<FileCamera> = {}): FileCamera => ({
  position: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1], focal: 500, width: 800, height: 600, ...patch,
});
/** Gaussians from rows of [x, y, z, size, opacity logit]. */
function gaussians(rows: number[][], rotation: number[][] = []): GaussianColumns {
  return {
    x: rows.map((r) => r[0]), y: rows.map((r) => r[1]), z: rows.map((r) => r[2]),
    s0: rows.map((r) => Math.log(r[3])), s1: rows.map((r) => Math.log(r[3])), s2: rows.map((r) => Math.log(r[3])),
    opacity: rows.map((r) => r[4]),
    r0: rows.map((_, i) => rotation[i]?.[0] ?? 1), r1: rows.map((_, i) => rotation[i]?.[1] ?? 0),
    r2: rows.map((_, i) => rotation[i]?.[2] ?? 0), r3: rows.map((_, i) => rotation[i]?.[3] ?? 0),
  };
}
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

describe('which Gaussians are at a pixel', () => {
  it('finds a Gaussian at its centre with its opacity, and fades it with the Gaussian bell', () => {
    // 0.2 wide at distance 5 and focal 500: a sigma of 20 pixels
    const g = gaussians([[0, 0, 5, 0.2, 1.5]]);
    const centre = gaussiansAtPixel(g, 1, camera(), 400, 300, null);
    expect([...centre.rows]).toEqual([0]);
    expect(centre.weights[0]).toBeCloseTo(sigmoid(1.5), 1);
    // one sigma away (the low-pass adds a little width)
    const side = gaussiansAtPixel(g, 1, camera(), 420, 300, null);
    expect(side.weights[0]).toBeCloseTo(sigmoid(1.5) * Math.exp(-0.5), 1);
    // far outside
    expect(gaussiansAtPixel(g, 1, camera(), 600, 300, null).rows.length).toBe(0);
  });

  it('a nearer opaque Gaussian hides the one behind it', () => {
    const g = gaussians([[0, 0, 9, 0.5, 6], [0, 0, 4, 0.5, 6]]);
    const hit = gaussiansAtPixel(g, 2, camera(), 400, 300, null);
    // the one behind is let through by a hundredth: nothing to click on
    expect(hit.rows[0]).toBe(1);
    expect(hit.weights[0]).toBeGreaterThan(0.9);
    expect(Math.max(...hit.weights.slice(1))).toBeLessThan(0.02);
    // a faint one in front lets most of the one behind through
    const faint = gaussians([[0, 0, 9, 0.5, 6], [0, 0, 4, 0.5, -2]]);
    const both = gaussiansAtPixel(faint, 2, camera(), 400, 300, null);
    expect([...both.rows]).toEqual([1, 0]);
    expect(both.weights[1]).toBeGreaterThan(both.weights[0]);
  });

  it('skips erased rows and anything behind the camera', () => {
    const g = gaussians([[0, 0, 5, 0.3, 4], [0, 0, 8, 0.3, 4], [0, 0, -5, 0.3, 4]]);
    expect([...gaussiansAtPixel(g, 3, camera(), 400, 300, Uint8Array.of(1, 0, 0)).rows]).toEqual([1]);
    const all = gaussiansAtPixel(g, 3, camera(), 400, 300, null);
    expect(all.rows[0]).toBe(0);
    expect(all.rows).not.toContain(2);
  });

  it('sees the shape of a stretched, turned Gaussian', () => {
    // long in x (1.0), thin in y and z (0.05): reaches far sideways, little up and down
    const g = gaussians([[0, 0, 5, 0.05, 4]]);
    g.s0 = [Math.log(1.0)];
    const wide = gaussiansAtPixel(g, 1, camera(), 400 + 60, 300, null).weights[0];
    const tall = gaussiansAtPixel(g, 1, camera(), 400, 300 + 60, null)?.weights[0] ?? 0;
    expect(wide).toBeGreaterThan(0.5);
    expect(tall).toBeLessThan(0.01);
    // turned a quarter about z, it reaches up and down instead
    const c = Math.SQRT1_2;
    const turned = gaussians([[0, 0, 5, 0.05, 4]], [[c, 0, 0, c]]);
    turned.s0 = [Math.log(1.0)];
    expect(gaussiansAtPixel(turned, 1, camera(), 400, 300 - 60, null).weights[0]).toBeGreaterThan(0.5);
    expect(gaussiansAtPixel(turned, 1, camera(), 400 + 60, 300, null).rows.length).toBe(0);
  });

  it('a big flat Gaussian far off to the side does not cover the picture', () => {
    // 2 units long, centre 5 to the left and only 0.7 ahead: the shape of a real floater found in the Living room
    const g = gaussians([[-5, 0, 0.7, 0.05, 12]]);
    g.s0 = [Math.log(2)];
    // without the rasteriser's clamp this gave 0.9 at every pixel; it can only reach the centre faintly
    for (const [x, y] of [[400, 300], [100, 100], [700, 500]]) expect(Math.max(0, ...gaussiansAtPixel(g, 1, camera(), x, y, null).weights)).toBeLessThan(0.1);
  });

  it('a camera turned half way round sees the same thing in the file coordinates', () => {
    const g = gaussians([[0, 0, -5, 0.3, 4]]);
    const back = camera({ right: [-1, 0, 0], forward: [0, 0, -1] });
    expect([...gaussiansAtPixel(g, 1, back, 400, 300, null).rows]).toEqual([0]);
  });

  it('turns world directions into file coordinates', () => {
    // a quarter turn about +z takes x to y, so its inverse takes y back to x
    const c = Math.SQRT1_2;
    const [x, y, z] = unrotate([0, 0, c, c], [0, 1, 0]);
    expect(x).toBeCloseTo(1, 6);
    expect(y).toBeCloseTo(0, 6);
    expect(z).toBeCloseTo(0, 6);
  });
});

describe('matching the file to the viewer', () => {
  it('finds every row after a shuffle, including splats at the same place', () => {
    const rand = rng(11);
    const n = 5000;
    const file = { x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n) };
    for (let i = 0; i < n; i++) [file.x[i], file.y[i], file.z[i]] = [rand() * 9, rand() * 9, rand() * 9];
    // five splats share a spot
    for (let i = 1; i < 5; i++) [file.x[i], file.y[i], file.z[i]] = [file.x[0], file.y[0], file.z[0]];
    const order = Array.from({ length: n }, (_, i) => i).sort(() => rand() - 0.5);
    const engine = { x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n) };
    order.forEach((from, to) => [engine.x[to], engine.y[to], engine.z[to]] = [file.x[from], file.y[from], file.z[from]]);
    const map = fileToEngine(engine, file);
    for (let i = 0; i < n; i++) expect([engine.x[map[i]], engine.y[map[i]], engine.z[map[i]]]).toEqual([file.x[i], file.y[i], file.z[i]]);
    expect(new Set(map).size).toBe(n);
    const back = engineToFile(map);
    for (let i = 0; i < n; i++) expect(back[map[i]]).toBe(i);
  });

  it('refuses a file that is not the viewer’s model', () => {
    const a = { x: Float32Array.of(1, 2), y: Float32Array.of(1, 2), z: Float32Array.of(1, 2) };
    const b = { x: Float32Array.of(1, 3), y: Float32Array.of(1, 3), z: Float32Array.of(1, 3) };
    expect(() => fileToEngine(a, b)).toThrow(/disagree/);
    expect(() => fileToEngine(a, { x: new Float32Array(3), y: new Float32Array(3), z: new Float32Array(3) })).toThrow(/2 splats/);
  });
});

describe('edit history', () => {
  it('erases, restores one operation, undoes and redoes', () => {
    const edits = new EditStack();
    const chair = edits.erase('Chair', Uint32Array.of(1, 2));
    edits.erase('Lamp', Uint32Array.of(2, 5));
    expect([...edits.mask(8)]).toEqual([0, 1, 1, 0, 0, 1, 0, 0]);
    expect(edits.erased).toBe(4);
    // bring the chair back: the lamp still removes the splat they share
    edits.toggle(chair.id);
    expect([...edits.mask(8)]).toEqual([0, 0, 1, 0, 0, 1, 0, 0]);
    // undo the restore, then the lamp
    expect(edits.undo()).toBe(true);
    expect(edits.mask(8)[1]).toBe(1);
    edits.undo();
    expect(edits.ops.map((o) => o.label)).toEqual(['Chair']);
    expect(edits.redo()).toBe(true);
    expect(edits.ops.map((o) => o.label)).toEqual(['Chair', 'Lamp']);
    // a new erase ends the redo trail
    edits.undo();
    edits.erase('Rug', Uint32Array.of(7));
    expect(edits.canRedo).toBe(false);
  });

  it('restores everything in one step', () => {
    const edits = new EditStack();
    edits.erase('A', Uint32Array.of(0));
    edits.erase('B', Uint32Array.of(1));
    expect(edits.restoreAll()).toBe(true);
    expect(edits.erased).toBe(0);
    expect(edits.restoreAll()).toBe(false);
    edits.undo();
    expect(edits.erased).toBe(2);
  });

  it('does nothing when there is nothing to undo', () => {
    const edits = new EditStack();
    expect(edits.undo()).toBe(false);
    expect(edits.redo()).toBe(false);
  });
});

describe('the feature files', () => {
  it('recognises a model by the same fingerprint scripts/saga/bundle.py computes', async () => {
    const p = Float32Array.from({ length: 30 }, (_, i) => i * 0.5);
    const column = (k: number) => Float32Array.from({ length: 10 }, (_, i) => p[i * 3 + k]);
    expect(await fingerprintOf(column(0), column(1), column(2))).toBe('68f24398f17d56b7cc7d15cb10efe3d5e27bc754686f8392c590937799557a87');
  });

  it('spreads the sampled rows over the whole file', () => {
    expect(sampleRows(1)).toEqual([0]);
    expect(sampleRows(10)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const rows = sampleRows(3_000_000);
    expect(rows.length).toBe(256);
    expect(rows[0]).toBe(0);
    expect(rows[255]).toBe(2_999_999);
  });

  it('rejects files that are not feature metadata', () => {
    const ok = { format: 'namma-saga-features-1', count: 5, dim: 32, gate: { weight: new Array(32).fill(0), bias: new Array(32).fill(0) }, fingerprint: 'a'.repeat(64) };
    expect(parseMeta(ok).scaleDefault).toBe(0.5);
    expect(() => parseMeta({ ...ok, format: 'x' })).toThrow(/not Namma/);
    expect(() => parseMeta({ ...ok, gate: { weight: [1], bias: [1] } })).toThrow(/scale gate/);
    expect(() => parseMeta({ ...ok, fingerprint: 'nope' })).toThrow(/fingerprint/);
    expect(() => parseMeta(null)).toThrow();
  });
});

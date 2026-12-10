/**
 * SYNTHETIC test scene with known dimensions (metres, world Y up). Not a reconstruction.
 *
 * Room A  x 0..6,    z 0..5      Room B  x 6.2..11, z 0..5      height 3
 * Door    x 6..6.2,  z 2..3.2    Table obstacle  x 2..3.5, z 1.5..3.5, y 0..0.9
 * Restricted region in B  x 9..10.6, z 0.4..1.6.  Floating splats far outside.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = 'public/demo';
mkdirSync(OUT, { recursive: true });

let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ---- Gaussians -------------------------------------------------------------
const splats = [];
const SH0 = 0.28209479177387814;
/** axis: index of the surface normal (that scale is thin). */
function splat(p, rgb, axis, size = 0.045, opacity = 6) {
  const scale = [size, size, size];
  if (axis >= 0) scale[axis] = size * 0.12;
  splats.push({ p, rgb, scale, opacity });
}
/** Fill an axis-aligned rectangle. */
function rect(min, max, axis, color, spacing = 0.055) {
  const [u, v] = [0, 1, 2].filter((i) => i !== axis);
  for (let a = min[u]; a <= max[u]; a += spacing) {
    for (let b = min[v]; b <= max[v]; b += spacing) {
      const p = [0, 0, 0];
      p[axis] = min[axis];
      p[u] = a + (rand() - 0.5) * spacing * 0.4;
      p[v] = b + (rand() - 0.5) * spacing * 0.4;
      const c = color(p).map((x) => Math.min(1, Math.max(0, x + (rand() - 0.5) * 0.04)));
      splat(p, c, axis);
    }
  }
}
const flat = (c) => () => c;
const checker = (a, b) => (p) => ((Math.floor(p[0]) + Math.floor(p[2])) % 2 ? a : b);

for (const [x0, x1] of [[0, 6], [6.2, 11]]) {
  rect([x0, 0, 0], [x1, 0, 5], 1, checker([0.55, 0.38, 0.24], [0.42, 0.28, 0.18]));
  rect([x0, 3, 0], [x1, 3, 5], 1, flat([0.82, 0.82, 0.8]), 0.09);
  rect([x0, 0, 0], [x1, 3, 0], 2, flat([0.75, 0.68, 0.55]));
  rect([x0, 0, 5], [x1, 3, 5], 2, flat([0.35, 0.5, 0.66]));
}
rect([0, 0, 0], [0, 3, 5], 0, flat([0.62, 0.34, 0.3]));
rect([11, 0, 0], [11, 3, 5], 0, flat([0.32, 0.55, 0.38]));
for (const x of [6, 6.2]) {
  rect([x, 0, 0], [x, 3, 2], 0, flat([0.85, 0.75, 0.3]));
  rect([x, 0, 3.2], [x, 3, 5], 0, flat([0.85, 0.75, 0.3]));
}
rect([6, 0, 2], [6.2, 0, 3.2], 1, flat([0.2, 0.2, 0.22]), 0.04);
// table
rect([2, 0.9, 1.5], [3.5, 0.9, 3.5], 1, flat([0.15, 0.17, 0.2]));
for (const x of [2, 3.5]) rect([x, 0.7, 1.5], [x, 0.9, 3.5], 0, flat([0.15, 0.17, 0.2]));
for (const z of [1.5, 3.5]) rect([2, 0.7, z], [3.5, 0.9, z], 2, flat([0.15, 0.17, 0.2]));
const roomCount = splats.length;
// floating junk, well outside the building
for (const [cx, cy, cz] of [[-7, 4, -3], [16, 6, 9], [5, 9, -8], [-4, -3, 10]]) {
  for (let i = 0; i < 150; i++) {
    splat([cx + (rand() - 0.5), cy + (rand() - 0.5), cz + (rand() - 0.5)], [0.9, 0.2, 0.8], -1, 0.12, 2);
  }
}

/** Classic 3DGS convention: file = world rotated 180 degrees about Z. */
function writePly(path) {
  const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
  const header = `ply\nformat binary_little_endian 1.0\ncomment synthetic namma-space test scene\nelement vertex ${splats.length}\n${props.map((p) => `property float ${p}`).join('\n')}\nend_header\n`;
  const body = Buffer.alloc(splats.length * props.length * 4);
  let o = 0;
  for (const s of splats) {
    const values = [-s.p[0], -s.p[1], s.p[2], ...s.rgb.map((c) => (c - 0.5) / SH0), s.opacity, ...s.scale.map(Math.log), 1, 0, 0, 0];
    for (const v of values) o = body.writeFloatLE(v, o);
  }
  writeFileSync(path, Buffer.concat([Buffer.from(header), body]));
}
writePly(`${OUT}/rooms.ply`);

// ---- collision GLB (node names carry the semantic category) -----------------
const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d];
const horiz = (x0, z0, x1, z1, y) => quad([x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]);
const wall = (x0, z0, x1, z1, y0, y1) => quad([x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]);
const box = (x0, z0, x1, z1, y0, y1) => [
  ...horiz(x0, z0, x1, z1, y1),
  ...wall(x0, z0, x1, z0, y0, y1), ...wall(x1, z0, x1, z1, y0, y1),
  ...wall(x1, z1, x0, z1, y0, y1), ...wall(x0, z1, x0, z0, y0, y1),
];

const nodes = {
  floor_main: [...horiz(0, 0, 6, 5, 0), ...horiz(6.2, 0, 11, 5, 0), ...horiz(6, 2, 6.2, 3.2, 0)],
  ceiling_main: [...horiz(0, 0, 6, 5, 3), ...horiz(6.2, 0, 11, 5, 3), ...horiz(6, 2, 6.2, 3.2, 3)],
  wall_outer: [
    ...wall(0, 0, 6, 0, 0, 3), ...wall(6.2, 0, 11, 0, 0, 3), ...wall(11, 0, 11, 5, 0, 3),
    ...wall(11, 5, 6.2, 5, 0, 3), ...wall(6, 5, 0, 5, 0, 3), ...wall(0, 5, 0, 0, 0, 3),
  ],
  wall_divider: [
    ...wall(6, 0, 6, 2, 0, 3), ...wall(6, 3.2, 6, 5, 0, 3), ...wall(6.2, 0, 6.2, 2, 0, 3), ...wall(6.2, 3.2, 6.2, 5, 0, 3),
    ...wall(6, 2, 6.2, 2, 0, 3), ...wall(6, 3.2, 6.2, 3.2, 0, 3),
  ],
  obstacle_table: box(2, 1.5, 3.5, 3.5, 0, 0.9),
  restricted_zone: box(9, 0.4, 10.6, 1.6, 0, 3),
};

function writeGlb(path) {
  const gltf = { asset: { version: '2.0', generator: 'namma make-test-scene' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [] };
  const chunks = [];
  let offset = 0;
  for (const [name, verts] of Object.entries(nodes)) {
    const data = Buffer.from(new Float32Array(verts).buffer);
    const i = gltf.nodes.length;
    const axis = (k) => verts.filter((_, j) => j % 3 === k);
    gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length });
    gltf.accessors.push({ bufferView: i, componentType: 5126, count: verts.length / 3, type: 'VEC3', min: [0, 1, 2].map((k) => Math.min(...axis(k))), max: [0, 1, 2].map((k) => Math.max(...axis(k))) });
    gltf.meshes.push({ primitives: [{ attributes: { POSITION: i } }] });
    gltf.nodes.push({ name, mesh: i });
    gltf.scenes[0].nodes.push(i);
    chunks.push(data);
    offset += data.length;
  }
  gltf.buffers.push({ byteLength: offset });
  let json = Buffer.from(JSON.stringify(gltf));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const chunk = (length, type) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(length, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  writeFileSync(path, Buffer.concat([head, chunk(json.length, 0x4e4f534a), json, chunk(bin.length, 0x004e4942), bin]));
}
writeGlb(`${OUT}/rooms.collision.glb`);

// ---- floor plan + POIs (same building, as the in-app editor would save it) ---
const poly = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
writeFileSync(`${OUT}/rooms.spatial.json`, JSON.stringify({
  version: 1,
  floorY: 0,
  ceilingY: 3,
  unitsPerMeter: 1,
  shapes: [
    { type: 'room', points: poly(0, 0, 6, 5) },
    { type: 'room', points: poly(6.2, 0, 11, 5) },
    { type: 'door', points: poly(5.9, 2, 6.3, 3.2) },
    { type: 'obstacle', points: poly(2, 1.5, 3.5, 3.5), height: 0.9 },
    { type: 'restricted', points: poly(9, 0.4, 10.6, 1.6) },
  ],
}, null, 2));
writeFileSync(`${OUT}/rooms.pois.json`, JSON.stringify({
  version: 1,
  pois: [
    { id: 'test-a', name: 'TEST point in room A', position: [1, 0, 4], level: 0, category: 'test' },
    { id: 'test-b', name: 'TEST point in room B', position: [10, 0, 4], level: 0, category: 'test' },
    { id: 'test-blocked', name: 'TEST point inside restricted zone', position: [9.8, 0, 1], level: 0, category: 'test' },
  ],
}, null, 2));

console.log(`Wrote ${splats.length} splats (${roomCount} on surfaces, ${splats.length - roomCount} floaters) to ${OUT}/`);

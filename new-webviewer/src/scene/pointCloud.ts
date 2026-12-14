/**
 * Show a coloured point cloud (e.g. a Nerfacto export) with the splat renderer by turning
 * every point into a small round Gaussian. Returns null if the file is not a point cloud.
 */
const SH0 = 0.28209479177387814;
const SIZES: Record<string, number> = {
  char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2,
  int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8,
};
const OUTPUT = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];

export async function pointCloudToSplats(file: Blob): Promise<Blob | null> {
  const text = new TextDecoder('latin1').decode(await file.slice(0, 65536).arrayBuffer());
  const end = text.indexOf('end_header\n');
  if (!text.startsWith('ply\n') || end < 0 || !text.includes('format binary_little_endian')) return null;

  let count = 0;
  let stride = 0;
  let inVertex = false;
  let firstElement = true;
  const properties = new Map<string, { offset: number; type: string }>();
  for (const line of text.slice(0, end).split('\n')) {
    const w = line.trim().split(/\s+/);
    if (w[0] === 'element') {
      inVertex = w[1] === 'vertex' && firstElement;
      firstElement = false;
      if (inVertex) count = Number(w[2]);
    } else if (w[0] === 'property' && inVertex) {
      if (!SIZES[w[1]]) return null;
      properties.set(w[2], { offset: stride, type: w[1] });
      stride += SIZES[w[1]];
    }
  }
  const has = (n: string) => properties.has(n);
  if (!count || has('scale_0') || !['x', 'y', 'z', 'red', 'green', 'blue'].every(has)) return null;

  const start = end + 'end_header\n'.length;
  if (file.size < start + count * stride) return null;
  const view = new DataView(await file.slice(start, start + count * stride).arrayBuffer());
  const read = (i: number, name: string) => {
    const p = properties.get(name)!;
    const at = i * stride + p.offset;
    if (p.type === 'double' || p.type === 'float64') return view.getFloat64(at, true);
    if (p.type === 'float' || p.type === 'float32') return view.getFloat32(at, true);
    return view.getUint8(at);
  };

  const out = new Float32Array(count * OUTPUT.length);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const p = [read(i, 'x'), read(i, 'y'), read(i, 'z')];
    const colour = [read(i, 'red'), read(i, 'green'), read(i, 'blue')];
    const o = i * OUTPUT.length;
    for (let k = 0; k < 3; k++) {
      out[o + k] = p[k];
      out[o + 3 + k] = (colour[k] / 255 - 0.5) / SH0;
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
    out[o + 6] = 4; // nearly opaque
    out[o + 10] = 1;
  }

  // point spacing from the area of occupied voxels (points lie on surfaces)
  const voxel = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 200 || 1;
  const occupied = new Set<number>();
  for (let i = 0; i < count; i++) {
    const o = i * OUTPUT.length;
    let key = 0;
    for (let k = 0; k < 3; k++) key = key * 256 + Math.floor((out[o + k] - min[k]) / voxel);
    occupied.add(key);
  }
  const scale = Math.log(Math.max(Math.sqrt((occupied.size * voxel * voxel) / count) * 0.6, 1e-5));
  for (let i = 0; i < count; i++) out.fill(scale, i * OUTPUT.length + 7, i * OUTPUT.length + 10);

  const header = `ply\nformat binary_little_endian 1.0\ncomment converted point cloud\nelement vertex ${count}\n${OUTPUT.map((n) => `property float ${n}`).join('\n')}\nend_header\n`;
  return new Blob([header, out]);
}

/**
 * AR-only visits never draw the 3D model: the camera is the picture, and the model only supplies
 * the walkable floor, locations and landmark map, which are small files. The viewer still wants a
 * splat file to open, so it gets a few invisible splats instead of 100+ MB of real ones.
 */
const FIELDS = ['x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];

export function stubSplatFile(name: string, count = 64): File {
  const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${FIELDS.map((f) => `property float ${f}`).join('\n')}\nend_header\n`;
  const head = new TextEncoder().encode(header);
  const body = new Float32Array(count * FIELDS.length);
  for (let i = 0; i < count; i++) {
    const row = body.subarray(i * FIELDS.length, (i + 1) * FIELDS.length);
    // spread over a box around the origin; far too small to see
    row.set([((i % 4) - 1.5) * 0.5, (((i >> 2) % 4) - 1.5) * 0.5, (((i >> 4) % 4) - 1.5) * 0.5, 0, 0, 1, 0, 0, 0, 2, -12, -12, -12, 1, 0, 0, 0]);
  }
  return new File([head, body], `${name}.ply`);
}

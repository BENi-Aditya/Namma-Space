/**
 * The engine keeps the splats in an order of its own, the features are in the file's. This finds,
 * for every row of the file, the engine's row at the same position. A hash table of the
 * positions' bits: three million splats take a fraction of a second and no strings.
 */

/** Table size: a power of two with room to spare, so probes stay short. */
function tableSize(count: number) {
  let size = 16;
  while (size < count * 2) size *= 2;
  return size;
}

/**
 * @returns for each file row, the engine row at the same position
 * @throws when some file row has no partner: the file and the engine's copy differ
 */
export function fileToEngine(
  engine: { x: Float32Array; y: Float32Array; z: Float32Array },
  file: { x: Float32Array; y: Float32Array; z: Float32Array },
): Uint32Array {
  const count = file.x.length;
  if (engine.x.length !== count) throw new Error(`The viewer holds ${engine.x.length} splats but the file has ${count}.`);
  const bits = (a: Float32Array) => new Uint32Array(a.buffer, a.byteOffset, a.length);
  const [ex, ey, ez] = [bits(engine.x), bits(engine.y), bits(engine.z)];
  const [fx, fy, fz] = [bits(file.x), bits(file.y), bits(file.z)];
  const size = tableSize(count);
  const mask = size - 1;
  const table = new Int32Array(size).fill(-1);
  const hash = (x: number, y: number, z: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
  for (let i = 0; i < count; i++) {
    let slot = hash(ex[i], ey[i], ez[i]) & mask;
    while (table[slot] !== -1) slot = (slot + 1) & mask;
    table[slot] = i;
  }
  const out = new Uint32Array(count);
  const taken = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    let slot = hash(fx[i], fy[i], fz[i]) & mask;
    for (;;) {
      const e = table[slot];
      if (e === -1) throw new Error('The model file and the viewer disagree on where the splats are.');
      // identical positions can occur twice: each is handed out once
      if (!taken[e] && ex[e] === fx[i] && ey[e] === fy[i] && ez[e] === fz[i]) {
        taken[e] = 1;
        out[i] = e;
        break;
      }
      slot = (slot + 1) & mask;
    }
  }
  return out;
}

/** Inverse of `fileToEngine`: for each engine row, the file's. */
export function engineToFile(toEngine: Uint32Array): Uint32Array {
  const out = new Uint32Array(toEngine.length);
  for (let i = 0; i < toEngine.length; i++) out[toEngine[i]] = i;
  return out;
}

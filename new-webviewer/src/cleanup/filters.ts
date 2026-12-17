/**
 * Decide which Gaussians to hide. Pure functions on flat arrays: no file, renderer or
 * collision knowledge. Positions are world space.
 */
export interface CleanupOptions {
  /** Remove splats fainter than this opacity (0 disables). */
  minOpacity: number;
  /** Remove splats whose largest axis exceeds this size in world units (0 disables). */
  maxSize: number;
  /** Remove connected clumps smaller than `minCluster` splats. Voxel edge in world units (0 disables). */
  clusterVoxel: number;
  minCluster: number;
  /** Remove everything outside these polygons / heights (null disables). */
  region: {
    polygons: [number, number][][];
    minY: number;
    maxY: number;
    /** Slack around the walls. */
    margin: number;
    /** Slack below the floor and above the ceiling; defaults to `margin`. */
    verticalMargin?: number;
  } | null;
}

export const REASONS = ['kept', 'faint', 'oversized', 'outside', 'isolated', 'erased'] as const;

export interface SplatArrays {
  positions: Float32Array;
  opacity: Float32Array;
  size: Float32Array;
}

function insideRegion(x: number, z: number, polygons: [number, number][][], margin: number) {
  for (const poly of polygons) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[j];
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
      if (margin > 0) {
        const dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if ((x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2 <= margin * margin) return true;
      }
    }
    if (inside) return true;
  }
  return false;
}

/** Returns one reason code (index into REASONS) per splat. */
export function classify(data: SplatArrays, options: CleanupOptions): Uint8Array {
  const n = data.opacity.length;
  const out = new Uint8Array(n);
  const p = data.positions;
  const { region } = options;
  for (let i = 0; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    if (options.minOpacity > 0 && data.opacity[i] < options.minOpacity) out[i] = 1;
    else if (options.maxSize > 0 && data.size[i] > options.maxSize) out[i] = 2;
    else if (region && (y < region.minY - (region.verticalMargin ?? region.margin) || y > region.maxY + (region.verticalMargin ?? region.margin) || !insideRegion(x, z, region.polygons, region.margin))) out[i] = 3;
  }
  if (options.clusterVoxel > 0 && options.minCluster > 1) markIsolated(p, out, options.clusterVoxel, options.minCluster);
  return out;
}

function markIsolated(p: Float32Array, out: Uint8Array, voxel: number, minCluster: number) {
  // voxel key: 17 bits per axis around the origin, exact in a double
  const OFFSET = 65536;
  const SPAN = 131072;
  const clampCell = (v: number) => Math.max(0, Math.min(SPAN - 1, Math.floor(v / voxel) + OFFSET));
  const cells = new Map<number, number>();
  const cellOf = new Float64Array(out.length);
  for (let i = 0; i < out.length; i++) {
    if (out[i]) continue;
    const key = (clampCell(p[i * 3]) * SPAN + clampCell(p[i * 3 + 1])) * SPAN + clampCell(p[i * 3 + 2]);
    cellOf[i] = key;
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  const neighbours: number[] = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
    if (a || b || c) neighbours.push((a * SPAN + b) * SPAN + c);
  }
  const small = new Set<number>();
  const seen = new Set<number>();
  for (const start of cells.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const component = [start];
    let size = 0;
    for (let head = 0; head < component.length; head++) {
      size += cells.get(component[head])!;
      for (const offset of neighbours) {
        const next = component[head] + offset;
        if (!seen.has(next) && cells.has(next)) {
          seen.add(next);
          component.push(next);
        }
      }
    }
    if (size < minCluster) component.forEach((k) => small.add(k));
  }
  for (let i = 0; i < out.length; i++) if (!out[i] && small.has(cellOf[i])) out[i] = 4;
}

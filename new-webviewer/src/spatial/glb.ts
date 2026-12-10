/**
 * Minimal GLB reader for collision meshes: node transforms, triangle positions and indices.
 * Categories come from node / mesh names (inherited by children):
 *   floor* walk*      -> floor (walkable)
 *   wall*             -> wall
 *   ceil*             -> ceiling
 *   restrict*         -> restricted
 *   bound*            -> boundary
 *   door*             -> skipped (an opening), except door*closed* which is a wall
 *   anything else     -> obstacle (solid, never walkable)
 */
import { Mat4, Quat, Vec3 } from 'playcanvas';
import { categoryIndex, type Category, type SpatialMesh } from './types';

export interface GlbResult {
  mesh: SpatialMesh;
  warnings: string[];
}

export function categoryFromName(name: string): Category | 'opening' | null {
  const n = name.toLowerCase();
  if (/^(floor|walk|ground|navmesh)/.test(n)) return 'floor';
  if (/^wall/.test(n)) return 'wall';
  if (/^ceil|^roof/.test(n)) return 'ceiling';
  if (/^restrict|^nogo/.test(n)) return 'restricted';
  if (/^bound/.test(n)) return 'boundary';
  if (/^door/.test(n)) return n.includes('closed') ? 'wall' : 'opening';
  if (/^obstacle|^furniture/.test(n)) return 'obstacle';
  return null;
}

const COMPONENTS: Record<number, { size: number; read(v: DataView, o: number): number }> = {
  5121: { size: 1, read: (v, o) => v.getUint8(o) },
  5123: { size: 2, read: (v, o) => v.getUint16(o, true) },
  5125: { size: 4, read: (v, o) => v.getUint32(o, true) },
  5126: { size: 4, read: (v, o) => v.getFloat32(o, true) },
};

export function parseGlb(buffer: ArrayBuffer): GlbResult {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file.');
  let json: any = null;
  let bin: DataView | null = null;
  for (let o = 12; o + 8 <= buffer.byteLength; ) {
    const length = view.getUint32(o, true);
    const type = view.getUint32(o + 4, true);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, o + 8, length)));
    else if (type === 0x004e4942) bin = new DataView(buffer, o + 8, length);
    o += 8 + length;
  }
  if (!json || !bin) throw new Error('GLB is missing its JSON or binary chunk.');
  const unsupported = (json.extensionsRequired ?? []).filter((e: string) => /draco|meshopt|quantization/i.test(e));
  if (unsupported.length) throw new Error(`Compressed GLB is not supported (${unsupported.join(', ')}). Export without compression.`);

  const accessor = (index: number, width: number): number[] => {
    const a = json.accessors[index];
    if (a.sparse) throw new Error('Sparse GLB accessors are not supported.');
    const bv = json.bufferViews[a.bufferView];
    const type = COMPONENTS[a.componentType];
    if (!type) throw new Error(`Unsupported GLB component type ${a.componentType}.`);
    const stride = bv.byteStride || type.size * width;
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out: number[] = new Array(a.count * width);
    for (let i = 0; i < a.count; i++) {
      for (let k = 0; k < width; k++) out[i * width + k] = type.read(bin!, base + i * stride + k * type.size);
    }
    return out;
  };

  const positions: number[] = [];
  const categories: number[] = [];
  const unnamed = new Set<string>();
  const point = new Vec3();

  const visit = (nodeIndex: number, parent: Mat4, inherited: Category | 'opening' | null) => {
    const node = json.nodes[nodeIndex];
    const local = new Mat4();
    if (node.matrix) local.data.set(node.matrix);
    else {
      local.setTRS(
        new Vec3(...((node.translation ?? [0, 0, 0]) as [number, number, number])),
        new Quat(...((node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number])),
        new Vec3(...((node.scale ?? [1, 1, 1]) as [number, number, number])),
      );
    }
    const world = new Mat4().mul2(parent, local);
    const mesh = node.mesh !== undefined ? json.meshes[node.mesh] : null;
    const category = categoryFromName(node.name ?? '') ?? categoryFromName(mesh?.name ?? '') ?? inherited;

    if (mesh && category !== 'opening') {
      if (!category) unnamed.add(node.name || mesh.name || `node ${nodeIndex}`);
      const id = categoryIndex(category ?? 'obstacle');
      for (const primitive of mesh.primitives) {
        if ((primitive.mode ?? 4) !== 4) continue;
        const vertices = accessor(primitive.attributes.POSITION, 3);
        const indices =
          primitive.indices !== undefined ? accessor(primitive.indices, 1) : vertices.map((_, i) => i).slice(0, vertices.length / 3);
        for (let t = 0; t + 2 < indices.length; t += 3) {
          for (let c = 0; c < 3; c++) {
            const v = indices[t + c] * 3;
            world.transformPoint(point.set(vertices[v], vertices[v + 1], vertices[v + 2]), point);
            positions.push(point.x, point.y, point.z);
          }
          categories.push(id);
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world, category);
  };

  const scene = json.scenes?.[json.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, new Mat4(), null);
  if (!categories.length) throw new Error('The GLB contains no triangle meshes.');

  const warnings: string[] = [];
  if (unnamed.size) {
    warnings.push(`${unnamed.size} unnamed object(s) treated as solid obstacles: ${[...unnamed].slice(0, 4).join(', ')}.`);
  }
  if (!categories.includes(categoryIndex('floor'))) {
    warnings.push('No walkable surface: name floor objects floor_* or walk_* to enable navigation.');
  }
  return { mesh: { positions: new Float32Array(positions), categories: new Uint8Array(categories) }, warnings };
}

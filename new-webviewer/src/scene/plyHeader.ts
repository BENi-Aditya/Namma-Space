/** Validation of PLY headers before the engine sees the file. */

export class SceneError extends Error {}

export interface PlyProperty {
  name: string;
  type: string;
  size: number;
  offset: number;
}

export interface PlyElement {
  name: string;
  count: number;
  stride: number;
  properties: PlyProperty[];
}

export interface PlyInfo {
  variant: 'gaussian' | 'compressed';
  elements: PlyElement[];
  comments: string[];
  headerBytes: number;
  splatCount: number;
  shDegree: number;
  upHint: '+z' | null;
}

const TYPE_SIZES: Record<string, number> = {
  char: 1, int8: 1, uchar: 1, uint8: 1,
  short: 2, int16: 2, ushort: 2, uint16: 2,
  int: 4, int32: 4, uint: 4, uint32: 4,
  float: 4, float32: 4, double: 8, float64: 8,
};

export const REQUIRED_PROPERTIES = [
  'x', 'y', 'z',
  'f_dc_0', 'f_dc_1', 'f_dc_2',
  'opacity',
  'scale_0', 'scale_1', 'scale_2',
  'rot_0', 'rot_1', 'rot_2', 'rot_3',
];

const SH_DEGREE_BY_COUNT: Record<number, number> = { 0: 0, 9: 1, 24: 2, 45: 3 };

/**
 * @param head the first bytes of the file (at least the whole header)
 * @param fileSize total size, used to detect truncated files
 */
export function parsePlyHeader(head: Uint8Array, fileSize: number): PlyInfo {
  const text = new TextDecoder('latin1').decode(head);
  if (!text.startsWith('ply')) throw new SceneError('This is not a PLY file (missing "ply" signature).');
  if (text.startsWith('ply\r')) {
    throw new SceneError('The PLY header uses Windows (CRLF) line endings, which the renderer cannot read. Re-export the file.');
  }
  const endMarker = 'end_header\n';
  const end = text.indexOf(endMarker);
  if (end < 0) throw new SceneError('The PLY header is incomplete or too large.');

  const elements: PlyElement[] = [];
  const comments: string[] = [];
  let format = '';
  for (const line of text.slice(0, end).split('\n')) {
    const words = line.trim().split(/\s+/);
    if (words[0] === 'format') format = words[1];
    else if (words[0] === 'comment') comments.push(words.slice(1).join(' '));
    else if (words[0] === 'element') {
      const count = Number(words[2]);
      if (!Number.isSafeInteger(count) || count < 0) throw new SceneError(`Invalid element count in PLY header: ${line}`);
      elements.push({ name: words[1], count, stride: 0, properties: [] });
    } else if (words[0] === 'property') {
      const element = elements[elements.length - 1];
      if (words[1] === 'list') {
        throw new SceneError('This PLY contains list properties (it is a mesh, not a Gaussian splat).');
      }
      const size = TYPE_SIZES[words[1]];
      if (!element || !size) throw new SceneError(`Unrecognised PLY property: ${line}`);
      element.properties.push({ name: words[2], type: words[1], size, offset: element.stride });
      element.stride += size;
    }
  }

  if (format !== 'binary_little_endian') {
    throw new SceneError(`Unsupported PLY format "${format}". Only binary_little_endian is supported.`);
  }

  const headerBytes = end + endMarker.length; // latin1: one char per byte
  const dataBytes = elements.reduce((sum, e) => sum + e.count * e.stride, 0);
  if (headerBytes + dataBytes > fileSize) {
    const missing = ((headerBytes + dataBytes - fileSize) / 1048576).toFixed(1);
    throw new SceneError(`The file is truncated: about ${missing} MB of data is missing. Re-copy or re-export it.`);
  }

  const vertex = elements.find((e) => e.name === 'vertex');
  if (!vertex || vertex.count === 0) throw new SceneError('The PLY has no vertex data.');
  const names = new Set(vertex.properties.map((p) => p.name));
  const upHint = comments.some((c) => /vertical axis:\s*z/i.test(c)) ? '+z' : null;

  if (elements[0].name === 'chunk' && names.has('packed_position')) {
    const sh = elements.find((e) => e.name === 'sh');
    const complete = ['packed_position', 'packed_rotation', 'packed_scale', 'packed_color'].every((n) => names.has(n));
    if (!complete) throw new SceneError('Unsupported compressed PLY layout.');
    return {
      variant: 'compressed',
      elements, comments, headerBytes, upHint,
      splatCount: vertex.count,
      shDegree: SH_DEGREE_BY_COUNT[sh?.properties.length ?? 0] ?? 0,
    };
  }

  const missing = REQUIRED_PROPERTIES.filter((n) => !names.has(n));
  if (missing.length) {
    if (names.has('red') || missing.includes('f_dc_0')) {
      if (!names.has('scale_0')) {
        throw new SceneError('This PLY is a point cloud or mesh, not a trained Gaussian splat (no scale / rotation / f_dc data).');
      }
    }
    throw new SceneError(`Incompatible Gaussian PLY. Missing properties: ${missing.join(', ')}.`);
  }
  const nonFloat = vertex.properties.filter((p) => REQUIRED_PROPERTIES.includes(p.name) && p.type !== 'float' && p.type !== 'float32');
  if (nonFloat.length) {
    throw new SceneError(`Unsupported data types: ${nonFloat.map((p) => `${p.name} is ${p.type}`).join(', ')}. Expected float.`);
  }
  const restCount = vertex.properties.filter((p) => p.name.startsWith('f_rest_')).length;
  const shDegree = SH_DEGREE_BY_COUNT[restCount];
  if (shDegree === undefined) {
    throw new SceneError(`Unsupported spherical harmonics layout: ${restCount} f_rest values (expected 0, 9, 24 or 45).`);
  }

  return { variant: 'gaussian', elements, comments, headerBytes, splatCount: vertex.count, shDegree, upHint };
}

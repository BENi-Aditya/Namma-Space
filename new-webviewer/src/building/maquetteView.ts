/**
 * Draws the designed building model: sunlight with soft shadows, and shade in corners. Each
 * floor is lit on its own, so a storey lifted off does not darken the one below.
 */
import type { Bounds, Maquette } from './maquette';
import type { Shell } from './sac';
import { STRIDE, type Mesh } from './mesh';

const VS = `#version 300 es
in vec3 p; in vec3 n; in vec4 c;
uniform mat4 view; uniform float lift; uniform float stretch; uniform vec2 shift;
out vec3 at; out vec3 normal; out vec4 color;
void main() { at = vec3(p.x, p.y * stretch, p.z); normal = n; color = c; gl_Position = view * vec4(at.x + shift.x, at.y + lift, at.z + shift.y, 1.0); }`;

const FS = `#version 300 es
precision highp float; precision highp sampler2DArray; precision highp sampler2DArrayShadow;
in vec3 at; in vec3 normal; in vec4 color;
uniform sampler2DArrayShadow sunMap; uniform sampler2DArray topMap;
uniform mat4 sun; uniform vec4 area; uniform float layer; uniform vec3 toSun; uniform vec3 eye;
uniform float alpha; uniform float dim; uniform vec4 accent; uniform bool glass;
// the height it is lit at, and how high and deep the view from above reaches
uniform float home; uniform vec3 span; uniform float night;
out vec4 o;
float hash(vec2 v) { return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 v) {
  vec2 i = floor(v), f = fract(v); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// thin joints that fade out, rather than shimmer, when far away
float joint(float v, float every, float wide) {
  float d = abs(fract(v / every + 0.5) - 0.5) * every, w = fwidth(v);
  return (1.0 - smoothstep(wide, wide + w, d)) * clamp(wide * 3.0 / w, 0.0, 1.0);
}
void main() {
  vec3 n = normalize(normal);
  vec3 base = pow(color.rgb, vec3(2.2));
  int m = int(color.a * 255.0 + 0.5);
  vec3 look = normalize(eye - at);
  if (m == 10) base *= 0.86 + 0.2 * noise(vec2(at.x + at.z, at.y + home) * 2.2) + 0.08 * noise(vec2(at.x - at.z, at.y) * 9.0);
  if (glass) {
    float f = pow(1.0 - abs(dot(look, n)), 3.0);
    float a = (0.13 + 0.4 * f) * alpha;
    o = vec4(mix(color.rgb, vec3(1), 0.35) * a, a);
    return;
  }
  if (n.y > 0.5) {
    if (m == 1) {
      float row = floor(at.z / 0.24), k = floor((at.x + hash(vec2(row)) * 2.4) / 2.4);
      base *= 0.86 + 0.26 * hash(vec2(row, k));
      base *= 1.0 - 0.35 * joint(at.z, 0.24, 0.008);
    } else if (m == 2) base *= 1.0 - 0.2 * max(joint(at.x, 1.2, 0.012), joint(at.z, 1.2, 0.012));
    else if (m == 3) base *= 0.72 + 0.34 * noise(at.xz * 0.35) + 0.22 * noise(at.xz * 3.0);
    else if (m == 4) base *= 0.9 + 0.2 * noise(at.xz * 9.0);
    else if (m == 8) base *= (0.95 + 0.1 * hash(floor(at.xz / 0.9))) * (1.0 - 0.14 * max(joint(at.x, 0.9, 0.01), joint(at.z, 0.9, 0.01)));
  }
  if (m == 6 && accent.a > 0.0) { o = vec4(accent.rgb * alpha, alpha); return; }

  float facing = max(dot(n, toSun), 0.0);
  vec4 s = sun * vec4(at + vec3(0, home, 0) + n * span.z * 0.14, 1.0);
  vec3 q = s.xyz * 0.5 + 0.5;
  float lit = 0.0;
  vec2 texel = 1.0 / vec2(textureSize(sunMap, 0).xy);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    lit += texture(sunMap, vec4(q.xy + vec2(x, y) * texel * 1.5, layer, q.z - 0.001 - 0.0025 * (1.0 - facing)));
  lit /= 9.0;

  // how much of the sky is hidden by what stands around
  float open = 0.0;
  vec3 from = at + vec3(0, home, 0) + n * 0.12 * span.z;
  for (int i = 0; i < 13; i++) {
    float r = (float(i) + 0.5) / 13.0, t = float(i) * 2.39996;
    float reach = (0.12 + 1.9 * r * r) * span.z;
    vec2 spot = from.xz + vec2(cos(t), sin(t)) * reach;
    vec2 uv = (spot - area.xy) / area.zw;
    float high = span.x - texture(topMap, vec3(uv, layer)).r * span.y;
    open += 1.0 - clamp((high - from.y) / (reach * 1.3), 0.0, 1.0) * (1.0 - r * 0.45);
  }
  open = pow(open / 13.0, 1.25);

  vec3 sky = mix(vec3(0.42, 0.38, 0.35), vec3(0.62, 0.7, 0.85), n.y * 0.5 + 0.5);
  sky = mix(sky, vec3(0.085, 0.11, 0.2), night);
  vec3 light = sky * (0.25 + 0.75 * open) + mix(vec3(1.0, 0.88, 0.7) * 1.3, vec3(0.1, 0.14, 0.26), night) * facing * lit;
  vec3 shade = base * light;
  if (m == 9) {
    // glass: the sky by day, rooms with their lights on by night
    vec3 r = reflect(-look, n);
    vec3 seen = mix(vec3(0.5, 0.56, 0.6), vec3(0.16, 0.3, 0.52), clamp(r.y * 1.4 + 0.35, 0.0, 1.0));
    float f = 0.12 + 0.6 * pow(1.0 - max(dot(look, n), 0.0), 3.0);
    vec3 day = mix(base * light, seen, f);
    vec3 cell = floor(vec3(at.x / 2.1, (at.y + home) / 8.0, at.z / 2.1));
    float on = hash(vec2(cell.x + cell.z * 7.0, cell.y * 3.0));
    vec3 lamp = mix(vec3(1.0, 0.62, 0.28), vec3(0.95, 0.82, 0.6), hash(cell.zy + 3.0)) * (on > 0.34 ? 0.55 + on * 0.75 : 0.05);
    shade = mix(day, lamp, night);
  }
  if (m == 11) shade = mix(base, vec3(1.0, 0.8, 0.5) * 2.2, night);
  if (m == 5) shade = base * 1.7;
  if (m == 7) shade = base * (1.05 + 0.5 * n.y) + 0.05;
  shade *= dim;
  shade = shade * (1.0 + shade * 0.16) / (1.0 + shade * 0.75) * 1.22;
  o = vec4(pow(shade, vec3(1.0 / 2.2)) * alpha, alpha);
}`;

const DEPTH_VS = `#version 300 es
in vec3 p; uniform mat4 view; uniform float lift; void main() { gl_Position = view * vec4(p.x, p.y + lift, p.z, 1.0); }`;
const DEPTH_FS = `#version 300 es
precision mediump float; void main() {}`;

type V3 = [number, number, number];
const SUN: V3 = (() => {
  const v: V3 = [-0.5, 0.82, 0.42];
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

interface Batch {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
}

export interface FloorState {
  /** Height at which it is drawn now, in metres. */
  y: number;
  alpha: number;
}

export interface Mood {
  /** 0 is closed, 1 is fully apart; only for a building with an outside. */
  apart: number;
  /** 0 is day, 1 is night. */
  night: number;
  /** The floor under the pointer. */
  hover: string | null;
}

interface Light {
  set: 'floors' | 'whole';
  layer: number;
  sun: Float32Array;
  area: [number, number, number, number];
  /** Top of the view from above, its depth, and how far shade reaches. */
  span: V3;
}
const WHOLE = '*';

interface Piece {
  floorId: string;
  instanceId: string | null;
  glass: boolean;
  batch: Batch;
  skin: [number, number] | null;
  outside: boolean;
  /** Height of its floor in the closed building. */
  home: number;
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

export class MaquetteView {
  private program: WebGLProgram;
  private depth: WebGLProgram;
  private at: Record<string, WebGLUniformLocation | null> = {};
  private parts: Piece[] = [];
  private shafts: { from: string; to: string; solid: Batch; glass: Batch }[] = [];
  private maps: Record<Light['set'], WebGLTexture[]> = { floors: [], whole: [] };
  private lights = new Map<string, Light>();
  private shell: Shell | null = null;

  constructor(private gl: WebGL2RenderingContext, compile: (vs: string, fs: string, names: string[]) => WebGLProgram) {
    this.program = compile(VS, FS, ['p', 'n', 'c']);
    this.depth = compile(DEPTH_VS, DEPTH_FS, ['p']);
    for (const name of ['view', 'lift', 'stretch', 'shift', 'sunMap', 'topMap', 'sun', 'area', 'layer', 'toSun', 'eye', 'alpha', 'dim', 'accent', 'glass', 'home', 'span', 'night']) this.at[name] = gl.getUniformLocation(this.program, name);
  }

  private upload(mesh: Mesh): Batch {
    const gl = this.gl;
    const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.bytes(), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.BYTE, true, STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, STRIDE, 16);
    gl.bindVertexArray(null);
    return { vao, buffer, count: mesh.count };
  }

  set(model: Maquette) {
    const gl = this.gl;
    for (const b of [...this.parts.map((p) => p.batch), ...this.shafts.flatMap((s) => [s.solid, s.glass])]) {
      gl.deleteVertexArray(b.vao);
      gl.deleteBuffer(b.buffer);
    }
    const shell = (this.shell = model.shell);
    const homeOf = (id: string) => (!shell ? 0 : id === 'roof' ? shell.levels.length * shell.storey : (shell.levels.find((l) => l.id === id)?.index ?? 0) * shell.storey);
    this.parts = model.parts.filter((p) => p.mesh.count).map((p) => ({
      floorId: p.floorId, instanceId: p.instanceId, glass: p.glass, batch: this.upload(p.mesh), skin: p.skin ?? null, outside: !!p.outside,
      home: p.skin || p.outside ? homeOf(p.floorId) : 0,
    }))
      // what fades comes last, so that the rooms behind it show through
      .sort((a, b) => Number(!!a.skin) - Number(!!b.skin));
    this.shafts = model.shafts.map((s) => ({ from: s.from, to: s.to, solid: this.upload(s.solid), glass: this.upload(s.glass) }));
    for (const t of Object.values(this.maps).flat()) gl.deleteTexture(t);
    this.lights.clear();
    const floors = [...model.bounds];
    this.maps.floors = this.shine('floors', floors, floors.length > 3 ? 1024 : 2048, [14, 18, 1], [-1.8, 4.5]);
    if (shell) {
      const high = shell.levels.length * shell.storey + 12;
      this.maps.whole = this.shine('whole', [[WHOLE, shell.site]], 3072, [high, high - shell.street + 6, 2.2], [shell.street - 4, high]);
    }
  }

  /** What the sun and the sky see. Drawn once, as nothing inside a floor, or the closed building, moves. */
  private shine(set: Light['set'], list: [string, Bounds][], size: number, span: V3, heights: [number, number]): WebGLTexture[] {
    const gl = this.gl;
    const make = (compare: boolean) => {
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, compare ? gl.DEPTH_COMPONENT24 : gl.DEPTH_COMPONENT16, size, size, Math.max(1, list.length));
      const filter = compare ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (compare) gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      return texture;
    };
    const maps = [make(true), make(false)];
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.viewport(0, 0, size, size);
    gl.useProgram(this.depth);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    const view = gl.getUniformLocation(this.depth, 'view'), lift = gl.getUniformLocation(this.depth, 'lift');
    list.forEach(([id, b], layer) => {
      const sun = sunMatrix(b, heights);
      // straight down: x and z across, height as depth
      const w = b.x1 - b.x0, d = b.z1 - b.z0, [top, deep] = span;
      const down = new Float32Array([2 / w, 0, 0, 0, 0, 0, -2 / deep, 0, 0, 2 / d, 0, 0, -(b.x0 + b.x1) / w, -(b.z0 + b.z1) / d, (2 * top) / deep - 1, 1]);
      for (const [texture, matrix] of [[maps[0], sun], [maps[1], down]] as const) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, texture, 0, layer);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniformMatrix4fv(view, false, matrix);
        for (const p of this.parts) {
          const out = !!p.skin || p.outside;
          if (p.glass || (set === 'whole' ? !out : out || p.floorId !== id)) continue;
          gl.uniform1f(lift, p.home);
          gl.bindVertexArray(p.batch.vao);
          gl.drawArrays(gl.TRIANGLES, 0, p.batch.count);
        }
      }
      this.lights.set(id, { set, layer, sun, area: [b.x0, b.z0, w, d], span });
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(target);
    gl.bindVertexArray(null);
    return maps;
  }

  draw(view: Float32Array, eye: V3, floor: (id: string) => FloorState, selected: string | null, mood: Mood) {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniform1i(this.at.sunMap, 0);
    gl.uniform1i(this.at.topMap, 1);
    gl.uniformMatrix4fv(this.at.view, false, view);
    gl.uniform3f(this.at.toSun, ...SUN);
    gl.uniform1f(this.at.night, mood.night);
    let bound: Light['set'] | null = null;
    const use = (set: Light['set']) => {
      if (bound === set) return;
      bound = set;
      this.maps[set].forEach((texture, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      });
      gl.activeTexture(gl.TEXTURE0);
    };
    const draw = (batch: Batch, lightId: string, y: number, stretch: number, alpha: number, on: boolean, dim: number, home = 0, shift: [number, number] = [0, 0]) => {
      const light = this.lights.get(lightId);
      if (!light || alpha < 0.01) return;
      use(light.set);
      gl.uniform1f(this.at.lift, y);
      gl.uniform1f(this.at.stretch, stretch);
      gl.uniform2f(this.at.shift, ...shift);
      gl.uniform1f(this.at.home, home);
      gl.uniform3f(this.at.span, ...light.span);
      gl.uniform1f(this.at.layer, light.layer);
      gl.uniform4f(this.at.area, ...light.area);
      gl.uniformMatrix4fv(this.at.sun, false, light.sun);
      gl.uniform3f(this.at.eye, eye[0] - shift[0], eye[1] - y, eye[2] - shift[1]);
      gl.uniform1f(this.at.alpha, alpha);
      gl.uniform1f(this.at.dim, dim);
      gl.uniform4f(this.at.accent, 1, 0.62, 0.26, on && selected ? 1 : 0);
      gl.bindVertexArray(batch.vao);
      gl.drawArrays(gl.TRIANGLES, 0, batch.count);
    };
    const closed = !!this.shell && mood.apart < 0.004;
    const gone = smooth(mood.apart * 1.5);
    for (const glass of [false, true]) {
      gl.uniform1i(this.at.glass, glass ? 1 : 0);
      gl.depthMask(!glass);
      for (const p of this.parts) {
        // nothing inside can be seen while the building is closed
        if (p.glass !== glass || (closed && !p.skin && !p.outside)) continue;
        const f = floor(p.floorId);
        const bright = mood.hover === p.floorId ? 1.16 : this.shell ? 1 : p.instanceId === selected || !selected ? 1 : 0.82;
        if (p.skin) draw(p.batch, WHOLE, f.y + gone * 5, 1, f.alpha * (1 - gone), false, bright, p.home, [p.skin[0] * gone * 20, p.skin[1] * gone * 20]);
        else if (p.outside) draw(p.batch, WHOLE, f.y, 1, f.alpha, false, bright, p.home);
        else draw(p.batch, p.floorId, f.y, 1, f.alpha, p.instanceId === selected, bright);
      }
      if (closed) continue;
      for (const s of this.shafts) {
        const a = floor(s.from), z = floor(s.to);
        if (z.y > a.y) draw(glass ? s.glass : s.solid, s.from, a.y, z.y - a.y, Math.min(a.alpha, z.alpha), false, 1);
      }
    }
    gl.depthMask(true);
  }
}

/** An orthographic view along the sun that just holds the floor. */
function sunMatrix(b: Bounds, heights: [number, number]): Float32Array {
  const back = SUN;
  const l = Math.hypot(back[2], back[0]);
  const right: V3 = [back[2] / l, 0, -back[0] / l];
  const up: V3 = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  const corners = [b.x0, b.x1].flatMap((x) => [b.z0, b.z1].flatMap((z) => heights.map((y): V3 => [x, y, z])));
  const m = new Float32Array(16);
  m[15] = 1;
  [right, up, back].forEach((axis, row) => {
    const v = corners.map((c) => c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2]);
    const low = Math.min(...v), high = Math.max(...v);
    // nearer the sun is nearer the camera
    const k = (row === 2 ? -2 : 2) / (high - low);
    for (let c = 0; c < 3; c++) m[c * 4 + row] = axis[c] * k;
    m[12 + row] = (-(high + low) / 2) * k;
  });
  return m;
}

/**
 * The whole building at once. Full splat models are hundreds of megabytes each, so none is
 * loaded here: either the designed model of the building is drawn, or (for lining scans up in
 * the editor) a light coloured point cloud per scan, placed by the transform the plan uses.
 * World: metres, Y up, x and z as on the plan.
 */
import { loadCloud } from './api';
import { buildMaquette, type Maquette } from './maquette';
import { MaquetteView } from './maquetteView';
import type { Shell } from './sac';
import { boxOf, cornersOf, elevationOf, fileToLocal, instanceOf, localToPlan, poiAt, poiOnPlan, tilted, tiltMatrix, type Building, type Point, type Pois, type Space } from './model';

type V3 = [number, number, number];
type M4 = Float32Array;

const POINTS_VS = `#version 300 es
in vec4 p; in vec4 c;
uniform mat4 view; uniform vec4 place; uniform vec2 turn; uniform mat3 tilt; uniform float size; uniform float light;
out vec3 color;
void main() {
  vec3 l = tilt * p.xyz * (32767.0 / 250.0) * place.w;
  vec3 w = vec3(l.x * turn.x - l.z * turn.y, l.y, l.x * turn.y + l.z * turn.x) + place.xyz;
  gl_Position = view * vec4(w, 1.0);
  gl_PointSize = clamp(size * place.w / gl_Position.w, 1.0, 18.0);
  color = pow(c.rgb, vec3(0.9)) * light;
}`;
const POINTS_FS = `#version 300 es
precision mediump float; in vec3 color; uniform float alpha; out vec4 o;
void main() { vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard; o = vec4(color * alpha, alpha); }`;
const FLAT_VS = `#version 300 es
in vec3 p; uniform mat4 view; void main() { gl_Position = view * vec4(p, 1.0); }`;
const FLAT_FS = `#version 300 es
precision mediump float; uniform vec4 color; out vec4 o; void main() { o = vec4(color.rgb * color.a, color.a); }`;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const FOCAL = 1 / Math.tan((42 * Math.PI) / 360);

const within = (p: number[][], x: number, y: number) => {
  let hit = false;
  for (let k = 0, j = p.length - 1; k < p.length; j = k++) {
    if (p[k][1] > y !== p[j][1] > y && x < ((p[j][0] - p[k][0]) * (y - p[k][1])) / (p[j][1] - p[k][1]) + p[k][0]) hit = !hit;
  }
  return hit;
};

export interface Orbit {
  target: V3;
  distance: number;
  /** Degrees. */
  yaw: number;
  pitch: number;
}

export interface SceneOptions {
  /** The designed model, or what was scanned. */
  look: 'model' | 'scan';
  night?: boolean;
  /** Extra metres between floors, to see into each. */
  spread: number;
  /** Only this floor; null for all of them. */
  onlyFloor: string | null;
  /** Part of the width, from the left, that something else covers. */
  covered?: number;
  /** The same from the right. */
  coveredRight?: number;
  /** The same for the height, from the bottom. */
  below?: number;
  selected: string | null;
  /** Where the visitor is, in plan metres. */
  visitor?: { floorId: string; at: [number, number]; yaw: number } | null;
}

export interface SceneLabel {
  id: string;
  text: string;
  kind: 'space' | 'floor' | 'spot';
  x: number;
  y: number;
  selected: boolean;
}

export class BuildingScene {
  orbit: Orbit = { target: [0, 0, 0], distance: 60, yaw: 20, pitch: 38 };
  /** Turning slowly by itself, until someone takes hold of it. */
  drift = false;
  /** Nothing is drawn while this is hidden. */
  paused = false;
  private goal: Orbit | null = null;
  private flight: { from: Orbit; to: Orbit; t: number; seconds: number; done(): void } | null = null;
  private view: MaquetteView | null = null;
  private model: Maquette | null = null;
  private builtFrom: unknown[] = [];
  /** A building with an outside: how far it has come apart, and where that is heading. */
  private apart = 0;
  private apartGoal = 0;
  /** Told when something other than its own control opens the building. */
  onApart: ((goal: number) => void) | null = null;
  private night = 0;
  private sharpness = 1;
  private pace = 0.02;
  private slow = 0;
  private drawn = false;
  private hover: string | null = null;
  /** How far each floor has been lifted out of sight, 0 to 1. */
  private away = new Map<string, number>();
  private gl: WebGL2RenderingContext;
  private points: WebGLProgram;
  private flat: WebGLProgram;
  private clouds = new Map<string, { vao: WebGLVertexArrayObject; count: number } | 'loading' | 'none'>();
  private scratch: WebGLBuffer;
  private flatVao: WebGLVertexArrayObject;
  private frame = 0;
  private dirty = true;
  private destroyed = false;
  private building: Building | null = null;
  private space: (modelId: string) => Space = () => {
    throw new Error('No building');
  };
  private pois: Pois = () => [];
  private options: SceneOptions = { look: 'model', spread: 0, onlyFloor: null, selected: null };
  private spread = 0;
  private covered = 0;
  private below = 0;
  private swing = 0;
  private matrix: M4 = new Float32Array(16);

  constructor(private canvas: HTMLCanvasElement, private onLabels: (labels: SceneLabel[]) => void) {
    const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true });
    if (!gl) throw new Error('This browser has no WebGL 2, which the 3D building needs.');
    this.gl = gl;
    this.points = this.program(POINTS_VS, POINTS_FS, ['p', 'c']);
    this.flat = this.program(FLAT_VS, FLAT_FS, ['p']);
    this.scratch = gl.createBuffer()!;
    this.flatVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.flatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.scratch);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    let last = performance.now();
    const tick = (now: number) => {
      this.frame = requestAnimationFrame(tick);
      this.step(Math.min(0.1, (now - last) / 1000));
      last = now;
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** A still of the whole building, without names or controls. */
  picture(): string {
    this.spread = this.options.spread;
    this.fit(true);
    const w = (this.canvas.width = this.canvas.clientWidth), h = (this.canvas.height = this.canvas.clientHeight);
    this.draw(w, h);
    return this.canvas.toDataURL('image/webp', 0.88);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
  }

  private program(vs: string, fs: string, names: string[]) {
    const gl = this.gl;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    names.forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Shader error');
    return program;
  }

  /** @param ready the designed model, if it was already made */
  show(building: Building, space: (modelId: string) => Space, pois: Pois, options: SceneOptions, ready?: Maquette | null) {
    this.pois = pois;
    this.building = building;
    this.space = space;
    this.options = options;
    if (options.look === 'scan') for (const i of building.instances) if (i.visible) this.load(i.modelId);
    // sizes arrive one by one; the model is made again only when something in it changed
    const from = ready ? [ready] : [building.floors, building.instances, building.connections, ...building.instances.map((i) => (space(i.modelId).points ? space(i.modelId) : i.modelId))];
    if (options.look === 'model' && (from.length !== this.builtFrom.length || from.some((v, k) => v !== this.builtFrom[k]))) {
      this.builtFrom = from;
      this.view ??= new MaquetteView(this.gl, (vs, fs, names) => this.program(vs, fs, names));
      this.model = ready ?? buildMaquette(building, space, pois);
      this.view.set(this.model);
      if (this.model.shell && !this.seen) this.orbit = { ...this.orbit, yaw: 26, pitch: 11 };
      this.seen = true;
    }
    this.dirty = true;
  }

  private seen = false;

  private get shell() {
    return this.options.look === 'model' ? (this.model?.shell ?? null) : null;
  }

  /** 0 closes the building, 1 takes it fully apart. The view follows unless told not to. */
  setApart(goal: number, follow = true) {
    if (!this.shell || goal === this.apartGoal) return;
    const swap = (goal > 0.5) !== (this.apartGoal > 0.5);
    this.apartGoal = goal;
    this.dirty = true;
    this.onApart?.(goal);
    if (follow && swap) void this.whole(1.7);
    else if (follow) this.fit();
  }

  /** Light up the floor under the pointer. */
  point(x: number, y: number): string | null {
    const id = this.level(x, y);
    if (id !== this.hover) {
      this.hover = id;
      this.dirty = true;
    }
    return id;
  }

  /** The floor under a point of the canvas; the closed building answers as `building`. */
  level(x: number, y: number): string | null {
    const shell = this.shell;
    if (!shell) return null;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const eye = this.eye();
    const back = unit(sub(eye, this.orbit.target));
    const right = unit(cross([0, 1, 0], back)), up = cross(back, right);
    const a = ((x / w) * 2 - 1 - this.covered) / ((FOCAL * h) / w), b = (1 - (y / h) * 2 - this.below) / FOCAL;
    const ray = [0, 1, 2].map((k) => -back[k] + right[k] * a + up[k] * b);
    const { x0, z0, x1, z1 } = shell.box;
    const hit = (low: number, high: number) => {
      let near = 0, far = Infinity;
      [[x0 - 1, x1 + 2], [low, high], [z0, z1 + 2]].forEach(([p, q], k) => {
        const s = (p - eye[k]) / ray[k], t = (q - eye[k]) / ray[k];
        near = Math.max(near, Math.min(s, t));
        far = Math.min(far, Math.max(s, t));
      });
      return near <= far ? near : Infinity;
    };
    if (this.apartGoal < 0.1) return hit(shell.street, shell.levels.length * shell.storey) < Infinity ? 'building' : null;
    let best: { id: string; t: number } | null = null;
    for (const l of shell.levels) {
      if (this.options.onlyFloor && l.id !== this.options.onlyFloor) continue;
      const t = hit(this.elevation(l.id) - 1, this.elevation(l.id) + 2);
      if (t < (best?.t ?? Infinity)) best = { id: l.id, t };
    }
    return best?.id ?? null;
  }

  private load(modelId: string) {
    // a model is measured first; only then does its cloud exist
    if (this.clouds.has(modelId) || !this.space(modelId).points) return;
    this.clouds.set(modelId, 'loading');
    void loadCloud(modelId).then((data) => {
      if (this.destroyed) return;
      if (!data) return void this.clouds.set(modelId, 'none');
      const gl = this.gl;
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.SHORT, true, 12, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 12, 8);
      this.clouds.set(modelId, { vao, count: Math.floor(data.byteLength / 12) });
      this.dirty = true;
    });
  }

  private elevation(floorId: string) {
    const b = this.building!;
    const shell = this.shell;
    if (shell) {
      if (floorId === 'site') return 0;
      const k = this.apart * this.apart * (3 - 2 * this.apart);
      const of = (id: string | null) => (id === 'roof' ? shell.levels.length : (shell.levels.find((l) => l.id === id)?.index ?? 0));
      const gone = this.away.get(floorId) ?? 0;
      return of(floorId) * (shell.storey + k * shell.gap) + gone * gone * (of(floorId) < of(this.options.onlyFloor) ? -30 : 40);
    }
    const level = b.floors.findIndex((f) => f.id === floorId);
    const away = this.away.get(floorId) ?? 0;
    // the floors above the one looked at go up, those below go down
    const only = b.floors.findIndex((f) => f.id === this.options.onlyFloor);
    return elevationOf(b, floorId) + level * this.spread + away * away * (level < only ? -30 : 40);
  }

  /** A room's walls on the plan: as designed, else the box of its scan. */
  private wallsOf(id: string): Point[] {
    const i = instanceOf(this.building!, id)!;
    const room = this.options.look === 'model' && this.model?.rooms.find((r) => r.instanceId === id);
    return room ? room.poly : cornersOf(boxOf(i, this.space(i.modelId))).map((c) => localToPlan(i, c));
  }

  /** Frame everything that is shown. */
  fit(instant = false) {
    const b = this.building;
    if (!b) return;
    const only = this.options.onlyFloor;
    const shown = b.floors.filter((f) => !only || f.id === only);
    const p = this.shell ? this.outline(this.shell) : shown.flatMap((f) => {
      const y = elevationOf(b, f.id) + b.floors.indexOf(f) * this.options.spread;
      const own = this.options.look === 'model' && this.model?.bounds.get(f.id);
      const list = b.instances.filter((i) => i.visible && i.floorId === f.id);
      if (own && list.length) return [own.x0, own.x1].flatMap((x) => [own.z0, own.z1].flatMap((z) => [0, 2].map((h): V3 => [x, y + h, z])));
      return list.flatMap((i) => this.wallsOf(i.id).flatMap(([x, z]) => [0, 3].map((h): V3 => [x, y + h, z])));
    });
    if (!p.length) return;
    const orbit = this.framing(p, this.orbit.yaw, this.orbit.pitch);
    this.flight = null;
    if (instant) this.orbit = orbit;
    else this.goal = orbit;
    this.dirty = true;
  }

  /** What has to be in the picture of a building with an outside. */
  private outline(shell: Shell): V3[] {
    const { x0, z0, x1, z1 } = shell.box;
    const only = shell.levels.find((l) => l.id === this.options.onlyFloor);
    const box = (a: number, b: number, c: number, d: number, low: number, high: number) => [a, b].flatMap((x) => [c, d].flatMap((z) => [low, high].map((y): V3 => [x, y, z])));
    if (only) return box(x0 - 2, x1, z0, z1, this.resting(only.id), this.resting(only.id) + 2);
    const top = (shell.levels.length - 1) * (shell.storey + this.apartGoal * shell.gap);
    return this.apartGoal > 0.1 ? box(x0 - 6, x1, z0, z1, 0, top + 4) : [...box(x0 - 8, x1 + 2, z0, z1, shell.street, top + shell.storey + 2), ...box(x0 - 22, x1 + 18, z1, z1 + 26, shell.street, shell.street)];
  }

  /** The closest view from this side that still shows all the points. */
  private framing(p: V3[], yaw: number, pitch: number): Orbit {
    const target = [0, 1, 2].map((k) => (Math.min(...p.map((v) => v[k])) + Math.max(...p.map((v) => v[k]))) / 2) as V3;
    const a = (yaw * Math.PI) / 180, t = (pitch * Math.PI) / 180;
    const back: V3 = [Math.sin(a) * Math.cos(t), Math.sin(t), Math.cos(a) * Math.cos(t)];
    const right = unit(cross([0, 1, 0], back)), up = cross(back, right);
    // centred on the picture, not on the ground
    for (const axis of [right, up]) {
      const d = p.map((v) => dot(v, axis));
      const shift = (Math.min(...d) + Math.max(...d)) / 2 - dot(target, axis);
      axis.forEach((v, k) => (target[k] += v * shift));
    }
    const f = FOCAL * 1.03, aspect = Math.max(0.2, (this.canvas.clientWidth * (1 - (this.options.covered ?? 0) - (this.options.coveredRight ?? 0))) / Math.max(1, this.canvas.clientHeight)), tall = f * (1 + (this.options.below ?? 0));
    const distance = Math.max(8, ...p.map((v) => {
      const d = sub(v, target);
      return dot(d, back) + Math.max((Math.abs(dot(d, right)) * f) / aspect, Math.abs(dot(d, up)) * tall);
    }));
    return { target, distance, yaw, pitch };
  }

  /** Back up to the whole building. */
  async whole(seconds = 1.6) {
    const from = this.orbit;
    const look = !this.shell ? { yaw: 20, pitch: 38 } : this.options.onlyFloor ? { yaw: 22, pitch: 44 } : this.apartGoal > 0.1 ? { yaw: 27, pitch: 24 } : { yaw: 26, pitch: 11 };
    this.orbit = { ...from, ...look };
    this.fit(true);
    const to = this.orbit;
    this.orbit = from;
    await this.fly(to, seconds);
  }

  /** Start from where the visitor stands. */
  stand(id: string, at: Point, yaw: number) {
    const i = this.building && instanceOf(this.building, id);
    if (i) this.orbit = { target: [at[0], this.resting(i.floorId) + 1.3, at[1]], distance: 5, yaw, pitch: 24 };
  }

  private fly(to: Orbit, seconds: number): Promise<void> {
    this.goal = null;
    this.flight?.done();
    const from = { ...this.orbit, target: [...this.orbit.target] as V3 };
    // the short way round
    to.yaw = from.yaw + ((((to.yaw - from.yaw) % 360) + 540) % 360) - 180;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) seconds = 0.01;
    this.dirty = true;
    return new Promise((done) => (this.flight = { from, to, t: 0, seconds, done }));
  }

  /** Come down to one room. */
  async toRoom(id: string, seconds = 2) {
    const i = this.building && instanceOf(this.building, id);
    if (!i) return;
    const y = this.resting(i.floorId);
    await this.fly(this.framing(this.wallsOf(id).flatMap(([x, z]) => [[x, y, z], [x, y + 1.5, z]] as V3[]), this.orbit.yaw, 44), seconds);
  }

  /** Right down to where the visitor will stand, looking where they will look. */
  async toPlace(id: string, at: Point, yaw: number | null, seconds = 0.9) {
    const i = this.building && instanceOf(this.building, id);
    if (!i) return;
    await this.fly({ target: [at[0], this.resting(i.floorId) + 1.3, at[1]], distance: 3.2, yaw: yaw ?? this.orbit.yaw, pitch: 16 }, seconds);
  }

  /** The height of a floor once nothing moves. */
  private resting(floorId: string) {
    const b = this.building!;
    const shell = this.shell;
    if (shell) return (shell.levels.find((l) => l.id === floorId)?.index ?? 0) * (shell.storey + this.apartGoal * shell.gap);
    return elevationOf(b, floorId) + b.floors.findIndex((f) => f.id === floorId) * this.options.spread;
  }

  private taken() {
    this.goal = null;
    this.drift = false;
    this.flight?.done();
    this.flight = null;
  }

  rotate(dx: number, dy: number) {
    this.taken();
    this.orbit.yaw -= dx * 0.3;
    this.orbit.pitch = Math.min(89, Math.max(4, this.orbit.pitch + dy * 0.3));
    this.dirty = true;
  }

  pan(dx: number, dy: number) {
    this.taken();
    const k = (this.orbit.distance * 1.1) / Math.max(1, this.canvas.clientHeight);
    const a = (this.orbit.yaw * Math.PI) / 180;
    const { target: t } = this.orbit;
    // along the ground, whatever the tilt
    t[0] += (-Math.cos(a) * dx - Math.sin(a) * dy) * k;
    t[2] += (Math.sin(a) * dx - Math.cos(a) * dy) * k;
    this.dirty = true;
  }

  zoom(delta: number) {
    this.taken();
    this.orbit.distance = Math.min(1500, Math.max(3, this.orbit.distance * Math.exp(delta * 0.0012)));
    this.dirty = true;
  }

  private step(dt: number) {
    if (this.paused) return;
    // a slow graphics card gets fewer pixels rather than fewer frames
    // (a page in the background is slow for another reason)
    if (this.drawn && dt < 0.095) {
      this.pace += (dt - this.pace) * 0.12;
      if (this.pace > 0.034 && this.sharpness > 0.55 && ++this.slow > 12) {
        this.sharpness = Math.max(0.55, this.sharpness * 0.8);
        this.slow = 0;
        this.pace = 0.02;
      } else if (this.pace <= 0.034) this.slow = 0;
    }
    this.drawn = false;
    if (this.apart !== this.apartGoal) {
      const step = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : dt / 1.6;
      this.apart = this.apart < this.apartGoal ? Math.min(this.apartGoal, this.apart + step) : Math.max(this.apartGoal, this.apart - step);
      this.dirty = true;
    }
    const dark = this.options.night ? 1 : 0;
    if (this.night !== dark) {
      this.night = dark > this.night ? Math.min(dark, this.night + dt * 1.2) : Math.max(dark, this.night - dt * 1.2);
      this.dirty = true;
    }
    const shell = this.shell;
    for (const f of shell ? [...shell.levels, { id: 'roof' }, { id: 'site' }] : (this.building?.floors ?? [])) {
      const only = this.options.onlyFloor;
      // the grounds belong to the entrance floor
      const stays = !only || f.id === only || (f.id === 'site' && shell?.levels[0].id === only);
      const now = this.away.get(f.id) ?? 0, goal = stays ? 0 : 1;
      if (now === goal) continue;
      this.away.set(f.id, goal ? Math.min(1, now + dt * 1.7) : Math.max(0, now - dt * 1.7));
      this.dirty = true;
    }
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt / f.seconds);
      const k = f.t * f.t * f.t * (f.t * (f.t * 6 - 15) + 10);
      const mix = (a: number, z: number) => a + (z - a) * k;
      this.orbit = {
        target: f.from.target.map((v, n) => mix(v, f.to.target[n])) as V3,
        distance: Math.exp(mix(Math.log(f.from.distance), Math.log(f.to.distance))),
        yaw: mix(f.from.yaw, f.to.yaw), pitch: mix(f.from.pitch, f.to.pitch),
      };
      this.dirty = true;
      if (f.t >= 1) {
        this.flight = null;
        f.done();
      }
    } else if (this.drift && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // to and fro, so the building stays in the picture
      const before = Math.sin(this.swing * 0.22);
      this.swing += dt;
      this.orbit.yaw += (Math.sin(this.swing * 0.22) - before) * 16;
      this.dirty = true;
    }
    const cover = (this.options.covered ?? 0) - (this.options.coveredRight ?? 0) - this.covered;
    if (Math.abs(cover) > 1e-3) {
      this.covered += cover * Math.min(1, dt * 4);
      this.dirty = true;
    }
    const under = (this.options.below ?? 0) - this.below;
    if (Math.abs(under) > 1e-3) {
      this.below += under * Math.min(1, dt * 4);
      this.dirty = true;
    }
    const gap = this.options.spread - this.spread;
    if (Math.abs(gap) > 1e-3) {
      this.spread = Math.abs(gap) < 0.02 ? this.options.spread : this.spread + gap * Math.min(1, dt * 9);
      this.dirty = true;
    }
    if (this.goal) {
      const t = Math.min(1, dt * 7);
      const o = this.orbit, g = this.goal;
      o.target = o.target.map((v, k) => v + (g.target[k] - v) * t) as V3;
      o.distance += (g.distance - o.distance) * t;
      if (Math.abs(o.distance - g.distance) < 0.01 * g.distance && Math.hypot(...sub(o.target, g.target)) < 0.01 * g.distance) this.goal = null;
      this.dirty = true;
    }
    const ratio = Math.min(devicePixelRatio, 2) * this.sharpness;
    const w = Math.round(this.canvas.clientWidth * ratio), h = Math.round(this.canvas.clientHeight * ratio);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.dirty = true;
    }
    if (!this.dirty || !w || !h || !this.building) return;
    this.dirty = false;
    this.drawn = true;
    this.draw(w, h);
  }

  private eye(): V3 {
    const { target, distance, yaw, pitch } = this.orbit;
    const a = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180;
    return [target[0] + Math.sin(a) * Math.cos(p) * distance, target[1] + Math.sin(p) * distance, target[2] + Math.cos(a) * Math.cos(p) * distance];
  }

  private camera(w: number, h: number) {
    const { target, distance } = this.orbit;
    const eye = this.eye();
    const back = unit(sub(eye, target));
    const right = unit(cross([0, 1, 0], back));
    const up = cross(back, right);
    const f = FOCAL;
    const near = Math.max(0.05, distance * 0.01), far = distance * 4 + 400;
    const sx = (f * h) / w, sz = (far + near) / (near - far), tz = (2 * far * near) / (near - far);
    const t: V3 = [-dot(right, eye), -dot(up, eye), -dot(back, eye)];
    const m = this.matrix;
    for (let k = 0; k < 3; k++) {
      m[k * 4] = right[k] * sx;
      m[k * 4 + 1] = up[k] * f;
      m[k * 4 + 2] = back[k] * sz;
      m[k * 4 + 3] = -back[k];
    }
    m[12] = t[0] * sx;
    m[13] = t[1] * f;
    m[14] = t[2] * sz + tz;
    m[15] = -t[2];
    // keep the middle of the view in the middle of what is left uncovered
    for (let k = 0; k < 4; k++) {
      m[k * 4] += this.covered * m[k * 4 + 3];
      m[k * 4 + 1] += this.below * m[k * 4 + 3];
    }
    return f;
  }

  private project([x, y, z]: V3): [number, number, number] {
    const m = this.matrix;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [
      (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * 0.5 + 0.5) * this.canvas.clientWidth,
      (0.5 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5) * this.canvas.clientHeight,
      w,
    ];
  }

  private shape(mode: number, data: number[], color: [number, number, number, number]) {
    if (!data.length) return;
    const gl = this.gl;
    gl.bindVertexArray(this.flatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.scratch);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
    gl.uniform4f(gl.getUniformLocation(this.flat, 'color'), ...color);
    gl.drawArrays(mode, 0, data.length / 3);
  }

  private corners(id: string, lift = 0): V3[] {
    const y = this.elevation(instanceOf(this.building!, id)!.floorId) + lift;
    return this.wallsOf(id).map(([x, z]) => [x, y, z]);
  }

  private draw(w: number, h: number) {
    const gl = this.gl;
    const b = this.building!;
    const { onlyFloor, selected, visitor } = this.options;
    const focal = this.camera(w, h);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const shown = b.instances.filter((i) => i.visible && (!onlyFloor || i.floorId === onlyFloor));
    const labels: SceneLabel[] = [];
    const designed = this.options.look === 'model' && !!this.view && !!this.model;
    const shell = this.shell;
    if (designed) {
      this.view!.draw(this.matrix, this.eye(), (id) => ({ y: this.elevation(id), alpha: 1 - (this.away.get(id) ?? 0) }), selected, { apart: shell ? this.apart : 1, night: this.night, hover: this.hover });
      if (shell) this.name(shell, labels);
      for (const f of shell ? [] : b.floors) {
        const own = this.model!.bounds.get(f.id);
        if (!own || (onlyFloor && f.id !== onlyFloor)) continue;
        const [x, y, d] = this.project([own.x0, this.elevation(f.id), own.z1]);
        if (d > 0) labels.push({ id: f.id, text: f.name, kind: 'floor', x, y, selected: false });
      }
    }

    // one slab per floor, as large as the building, so storeys read as storeys
    gl.useProgram(this.flat);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.flat, 'view'), false, this.matrix);
    const all = b.instances.filter((i) => i.visible).flatMap((i) => cornersOf(boxOf(i, this.space(i.modelId))).map((c) => localToPlan(i, c)));
    const pad = 2;
    const slab = all.length
      ? { x0: Math.min(...all.map((p) => p[0])) - pad, x1: Math.max(...all.map((p) => p[0])) + pad, z0: Math.min(...all.map((p) => p[1])) - pad, z1: Math.max(...all.map((p) => p[1])) + pad }
      : { x0: -10, x1: 10, z0: -10, z1: 10 };
    gl.depthMask(false);
    for (const f of designed ? [] : b.floors) {
      if (onlyFloor && f.id !== onlyFloor) continue;
      const y = this.elevation(f.id) - 0.12;
      const { x0, x1, z0, z1 } = slab;
      this.shape(gl.TRIANGLE_FAN, [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], [0.36, 0.42, 0.52, 0.13]);
      this.shape(gl.LINE_LOOP, [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], [0.62, 0.7, 0.82, 0.5]);
      const grid: number[] = [];
      for (let x = Math.ceil(x0 / 5) * 5; x < x1; x += 5) grid.push(x, y, z0, x, y, z1);
      for (let z = Math.ceil(z0 / 5) * 5; z < z1; z += 5) grid.push(x0, y, z, x1, y, z);
      this.shape(gl.LINES, grid, [0.62, 0.7, 0.82, 0.1]);
      const [lx, ly, lw] = this.project([x0, y, z1]);
      if (lw > 0) labels.push({ id: f.id, text: f.name, kind: 'floor', x: lx, y: ly, selected: false });
    }
    for (const i of designed ? [] : shown) {
      const c = this.corners(i.id, -0.08).flat();
      const on = i.id === selected;
      this.shape(gl.TRIANGLE_FAN, c, on ? [1, 0.62, 0.26, 0.22] : [0.75, 0.82, 0.95, 0.08]);
    }
    gl.depthMask(true);

    gl.useProgram(this.points);
    const at = (name: string) => gl.getUniformLocation(this.points, name);
    gl.uniformMatrix4fv(at('view'), false, this.matrix);
    gl.uniform1f(at('alpha'), 1);
    for (const i of designed ? [] : shown) {
      const cloud = this.clouds.get(i.modelId);
      if (!cloud || typeof cloud === 'string') continue;
      const a = (i.rotation * Math.PI) / 180;
      const space = this.space(i.modelId);
      // big rooms have their points further apart
      const gap = Math.sqrt((space.width * space.depth * 2.2) / cloud.count);
      gl.uniform4f(at('place'), i.x, this.elevation(i.floorId), i.y, i.scale);
      gl.uniform2f(at('turn'), Math.cos(a), Math.sin(a));
      gl.uniformMatrix3fv(at('tilt'), true, tiltMatrix(i));
      gl.uniform1f(at('size'), Math.max(0.07, gap * 1.5) * focal * h * 0.5);
      gl.uniform1f(at('light'), selected && i.id !== selected ? 0.5 : 1);
      gl.bindVertexArray(cloud.vao);
      gl.drawArrays(gl.POINTS, 0, cloud.count);
    }

    gl.useProgram(this.flat);
    for (const i of shown) {
      const space = this.space(i.modelId);
      const on = i.id === selected;
      if (!designed) this.shape(gl.LINE_LOOP, this.corners(i.id, on ? 0 : -0.06).flat(), on ? [1, 0.62, 0.26, 1] : [0.75, 0.82, 0.95, 0.35]);
      if (on && !designed) {
        const low = this.corners(i.id), high = this.corners(i.id, space.height * i.scale);
        this.shape(gl.LINE_LOOP, high.flat(), [1, 0.62, 0.26, 0.6]);
        this.shape(gl.LINES, low.flatMap((p, k) => [...p, ...high[k]]), [1, 0.62, 0.26, 0.6]);
      }
      const mid = this.wallsOf(i.id).reduce((m, p, _, all) => [m[0] + p[0] / all.length, m[1] + p[1] / all.length], [0, 0]);
      const [x, y, lw] = this.project(designed ? [mid[0], this.elevation(i.floorId) + 2.8, mid[1]] : [i.x, this.elevation(i.floorId) + space.height * i.scale + 0.6, i.y]);
      // a floor above may hide the room; its name would seem to belong up there
      const level = b.floors.findIndex((f) => f.id === i.floorId);
      const hidden = shell ? this.apart < 0.7 || this.roofed(shell, i.floorId, x, y) : designed && shown.some((o) => b.floors.findIndex((f) => f.id === o.floorId) > level && within(this.corners(o.id).map((c) => this.project(c)), x, y));
      if (lw > 0 && !hidden) labels.push({ id: i.id, text: i.name, kind: 'space', x, y, selected: on });
    }

    // joined entrances, over everything
    gl.disable(gl.DEPTH_TEST);
    const shownIds = new Set(shown.map((i) => i.id));
    for (const c of designed ? [] : b.connections) {
      const ends = [c.from, c.to].map((end): V3 | null => {
        const i = instanceOf(b, end.instanceId), p = poiAt(b, this.pois, end);
        if (!i || !p || !shownIds.has(i.id)) return null;
        const l = fileToLocal(tilted(this.space(i.modelId), i), p.position);
        const [x, z] = localToPlan(i, [l.x, l.z]);
        return [x, this.elevation(i.floorId) + l.y * i.scale, z];
      });
      if (!ends[0] || !ends[1]) continue;
      const [p, q] = ends as [V3, V3];
      const rise = Math.min(3, Math.hypot(...sub(p, q)) * 0.15);
      // a ribbon, as lines are one pixel wide whatever is asked
      const ribbon: number[] = [];
      const side = unit(cross(sub(q, p), sub(this.orbit.target, p)));
      const wide = this.orbit.distance * 0.0016;
      for (let k = 0; k <= 24; k++) {
        const t = k / 24;
        const m = p.map((v, n) => v + (q[n] - v) * t + (n === 1 ? Math.sin(t * Math.PI) * rise : 0));
        ribbon.push(...m.map((v, n) => v + side[n] * wide), ...m.map((v, n) => v - side[n] * wide));
      }
      this.shape(gl.TRIANGLE_STRIP, ribbon, [1, 0.69, 0.18, 0.95]);
      for (const e of [p, q]) this.disc(e, this.orbit.distance * 0.006, [1, 0.69, 0.18, 1]);
    }
    if (visitor && (!shell || this.apart > 0.5) && (!onlyFloor || visitor.floorId === onlyFloor)) {
      const e: V3 = [visitor.at[0], this.elevation(visitor.floorId) + 1.2, visitor.at[1]];
      this.disc(e, this.orbit.distance * 0.013, [1, 1, 1, 1]);
      this.disc(e, this.orbit.distance * 0.009, [0.18, 0.5, 1, 1]);
    }
    this.onLabels(labels);
  }

  /** Is this point of the picture behind the slab of a floor higher up? */
  private roofed(shell: Shell, floorId: string, x: number, y: number) {
    if (this.options.onlyFloor) return false;
    const index = shell.levels.find((l) => l.id === floorId)?.index ?? 0;
    const { x0, z0, x1, z1 } = shell.box;
    return shell.levels.some((l) => l.index > index && within([[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([u, v]) => this.project([u, this.elevation(l.id) - 0.8, v])), x, y));
  }

  /** Floors by name when apart, the sights of the outside when closed. */
  private name(shell: Shell, labels: SceneLabel[]) {
    const only = this.options.onlyFloor;
    if (this.apart < 0.1 && !only) {
      const a = (this.orbit.yaw * Math.PI) / 180;
      for (const s of shell.spots) {
        // only those on the side that is looked at
        if (Math.cos(a - (s.yaw * Math.PI) / 180) < 0.25) continue;
        const [x, y, d] = this.project(s.at);
        if (d > 0) labels.push({ id: s.id, text: s.text, kind: 'spot', x, y, selected: false });
      }
    } else if (this.apart > 0.7 && !only) {
      for (const l of shell.levels) {
        const [x, y, d] = this.project([shell.box.x0 - 9, this.elevation(l.id), shell.box.z1 + 2]);
        if (d > 0) labels.push({ id: l.id, text: l.name, kind: 'floor', x, y, selected: l.id === this.hover });
      }
    }
  }

  /** A dot that always faces the camera. */
  private disc(at: V3, radius: number, color: [number, number, number, number]) {
    const a = (this.orbit.yaw * Math.PI) / 180, p = (this.orbit.pitch * Math.PI) / 180;
    const back: V3 = [Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)];
    const right = unit(cross([0, 1, 0], back)), up = cross(back, right);
    const data: number[] = [...at];
    for (let k = 0; k <= 20; k++) {
      const t = (k / 20) * Math.PI * 2;
      data.push(...at.map((v, n) => v + (right[n] * Math.cos(t) + up[n] * Math.sin(t)) * radius));
    }
    this.shape(this.gl.TRIANGLE_FAN, data, color);
  }

  /** Where a POI is on the plan. */
  placeOf(instanceId: string, poiId: string): Point | null {
    const b = this.building;
    const i = b && instanceOf(b, instanceId), p = b && poiAt(b, this.pois, { instanceId, poiId });
    return i && p ? poiOnPlan(i, this.space(i.modelId), p) : null;
  }

  /** The space under a point of the canvas, nearest first. */
  pick(x: number, y: number): string | null {
    const b = this.building;
    if (!b || (this.shell && this.apartGoal < 0.1)) return null;
    let best: { id: string; depth: number } | null = null;
    for (const i of b.instances) {
      if (this.shell && this.roofed(this.shell, i.floorId, x, y)) continue;
      if (!i.visible || (this.options.onlyFloor && i.floorId !== this.options.onlyFloor)) continue;
      const p = this.corners(i.id, 0.5).map((c) => this.project(c));
      if (p.some((c) => c[2] <= 0)) continue;
      const depth = Math.min(...p.map((c) => c[2]));
      if (within(p, x, y) && (!best || depth < best.depth)) best = { id: i.id, depth };
    }
    return best?.id ?? null;
  }
}

/** A picture of the designed model for the library. Null where 3D is not available. */
export function portrait(building: Building, space: (modelId: string) => Space, pois: Pois): string | null {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;left:-2000px;top:0;width:960px;height:600px;';
  document.body.append(canvas);
  let scene: BuildingScene | null = null;
  try {
    scene = new BuildingScene(canvas, () => {});
    scene.paused = true;
    scene.orbit.yaw = 14;
    scene.show(building, space, pois, { look: 'model', spread: building.floors.length > 1 ? 8 : 0, onlyFloor: null, selected: null });
    return scene.picture();
  } catch {
    return null;
  } finally {
    scene?.destroy();
    canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  }
}

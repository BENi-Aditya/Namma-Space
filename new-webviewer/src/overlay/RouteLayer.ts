/**
 * The route drawn into the 3D scene itself: a blue ribbon on the floor with chevrons, the
 * part already walked faded, a highlighted next turn and the user's own marker. These are real
 * engine meshes in model space, so they stay put on the floor whatever the camera does.
 *
 * Shapes are rebuilt only when the route or the user's progress changes (a few times a
 * second at most). Moving the user's marker each frame only changes one entity's transform.
 */
import { BLEND_NORMAL, Color, CULLFACE_NONE, Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, StandardMaterial, type AppBase } from 'playcanvas';
import { categoryIndex, type SpatialMesh } from '../spatial/types';
import { arrow, along, chevron, disc, emptyShape, projectOnSegment, ribbon, ring, splitRoute, type Shape } from '../live/routeGeometry';
import type { Vec3Tuple } from '../utils/math';

const BLUE = new Color(0.08, 0.42, 1);
const FADED = new Color(0.55, 0.64, 0.8);
const WHITE = new Color(0.93, 0.97, 1);
const AMBER = new Color(1, 0.72, 0.1);
const USER = new Color(0.1, 0.9, 0.85);

/** Metres. */
const WIDTH = 0.32;
const LIFT = 0.06;

interface Part {
  entity: Entity;
  mesh: Mesh | null;
  material: StandardMaterial;
}

export class RouteLayer {
  private parts: Record<'ahead' | 'done' | 'marks' | 'turn' | 'user', Part>;
  private path: Vec3Tuple[] = [];
  private segment = -1;
  private cut: Vec3Tuple | null = null;
  private turn: Vec3Tuple | null = null;
  private unit = 1;
  private shown = true;
  private destroyed = false;
  /** Walls and obstacles drawn into depth only, so the route hides behind them like the real floor would. */
  private occluder: { entity: Entity; mesh: Mesh; material: StandardMaterial } | null = null;
  /**
   * Splats do not write depth and this scan has floaters at eye height, so a route drawn with
   * them would be hidden behind loose splats. It goes in a layer drawn after them instead.
   */
  private layer: number;

  constructor(private app: AppBase) {
    const layers = app.scene.layers;
    this.layer = (layers.getLayerByName('UI') ?? layers.getLayerByName('World'))!.id;
    const make = (name: string, color: Color, opacity: number): Part => {
      const material = new StandardMaterial();
      material.useLighting = false;
      material.diffuse = new Color(0, 0, 0);
      material.emissive = color;
      material.opacity = opacity;
      material.blendType = BLEND_NORMAL;
      material.depthWrite = false;
      material.cull = CULLFACE_NONE;
      material.update();
      const entity = new Entity(name, app);
      app.root.addChild(entity);
      entity.enabled = false;
      return { entity, mesh: null, material };
    };
    this.parts = {
      ahead: make('route-ahead', BLUE, 0.92),
      done: make('route-done', FADED, 0.4),
      marks: make('route-chevrons', WHITE, 0.95),
      turn: make('route-next-turn', AMBER, 0.9),
      user: make('route-user', USER, 0.95),
    };
  }

  private fill(part: Part, shape: Shape) {
    if (this.destroyed) return;
    if (part.mesh) {
      part.entity.removeComponent('render');
      part.mesh.destroy();
      part.mesh = null;
    }
    if (!shape.indices.length) {
      part.entity.enabled = false;
      return;
    }
    const mesh = new Mesh(this.app.graphicsDevice);
    mesh.setPositions(shape.positions);
    const normals: number[] = [];
    for (let i = 0; i < shape.positions.length; i += 3) normals.push(0, 1, 0);
    mesh.setNormals(normals);
    mesh.setIndices(shape.indices);
    mesh.update(PRIMITIVE_TRIANGLES);
    part.mesh = mesh;
    part.entity.addComponent('render', { meshInstances: [new MeshInstance(mesh, part.material)], layers: [this.layer] });
    part.entity.enabled = this.shown;
    this.app.renderNextFrame = true;
  }

  setVisible(visible: boolean) {
    this.shown = visible;
    for (const part of Object.values(this.parts)) if (part.mesh) part.entity.enabled = visible;
    this.app.renderNextFrame = true;
  }

  /**
   * Seat blocks and walls hide the floor behind them. Splats write no depth, so without this the
   * route would be drawn on top of whatever is in front of it, and look as if it ran through
   * the chairs. The collision walls go into depth without any colour.
   */
  setOccluder(mesh: SpatialMesh | null) {
    if (this.occluder) {
      this.occluder.entity.destroy();
      this.occluder.mesh.destroy();
      this.occluder.material.destroy();
      this.occluder = null;
    }
    if (!mesh || this.destroyed) return;
    const wall = categoryIndex('wall'), obstacle = categoryIndex('obstacle');
    const positions: number[] = [];
    for (let t = 0; t < mesh.categories.length; t++) {
      if (mesh.categories[t] !== wall && mesh.categories[t] !== obstacle) continue;
      for (let k = 0; k < 9; k++) positions.push(mesh.positions[t * 9 + k]);
    }
    if (!positions.length) return;
    const material = new StandardMaterial();
    material.redWrite = material.greenWrite = material.blueWrite = material.alphaWrite = false;
    material.depthWrite = true;
    material.cull = CULLFACE_NONE;
    material.update();
    const geometry = new Mesh(this.app.graphicsDevice);
    geometry.setPositions(positions);
    const normals: number[] = [];
    for (let i = 0; i < positions.length; i += 3) normals.push(0, 1, 0);
    geometry.setNormals(normals);
    geometry.setIndices(Array.from({ length: positions.length / 3 }, (_, i) => i));
    geometry.update(PRIMITIVE_TRIANGLES);
    const entity = new Entity('route-occluder', this.app);
    this.app.root.addChild(entity);
    entity.addComponent('render', { meshInstances: [new MeshInstance(geometry, material)], layers: [this.layer], castShadows: false });
    this.occluder = { entity, mesh: geometry, material };
  }

  /** A new route (model space, floor level). Resets progress. */
  setRoute(path: Vec3Tuple[], unitsPerMeter: number) {
    this.path = path;
    this.unit = unitsPerMeter;
    this.segment = -1;
    this.cut = null;
    this.rebuild(0, path.length > 1 ? path[0] : null);
  }

  /** The user is on `segment` of the route, at floor point `feet`. Cheap when nothing changed. */
  setProgress(segment: number, feet: Vec3Tuple) {
    if (this.path.length < 2) return;
    const cut = projectOnSegment(this.path, segment, feet);
    const moved = this.cut ? Math.hypot(cut[0] - this.cut[0], cut[2] - this.cut[2]) : Infinity;
    if (segment === this.segment && moved < 0.25 * this.unit) return;
    this.rebuild(segment, cut);
  }

  /** Highlight the waypoint where the next turn happens (null for none). */
  setNextTurn(point: Vec3Tuple | null) {
    if (this.turn === point || (this.turn && point && this.turn.every((v, i) => v === point[i]))) return;
    this.turn = point;
    const shape = emptyShape();
    if (point) {
      const u = this.unit;
      disc(shape, point, 0.28 * u, LIFT * u * 1.2, 24);
      ring(shape, point, 0.4 * u, 0.55 * u, LIFT * u * 1.2, 32);
    }
    this.fill(this.parts.turn, shape);
  }

  private rebuild(segment: number, cut: Vec3Tuple | null) {
    this.segment = segment;
    this.cut = cut;
    const u = this.unit;
    if (this.path.length < 2 || !cut) {
      for (const k of ['ahead', 'done', 'marks'] as const) this.fill(this.parts[k], emptyShape());
      return;
    }
    const { done, ahead } = splitRoute(this.path, segment, cut);
    this.fill(this.parts.ahead, ribbon(ahead, WIDTH * u, LIFT * u));
    this.fill(this.parts.done, done.length > 1 ? ribbon(done, WIDTH * u * 0.8, LIFT * u * 0.8) : emptyShape());
    const marks = emptyShape();
    for (const m of along(ahead, 1.4 * u, 0.9 * u)) chevron(marks, m.at, m.yaw, 0.34 * u, LIFT * u * 1.6);
    this.fill(this.parts.marks, marks);
  }

  /** The user's marker: a ring on the floor with an arrow showing which way they face. */
  setUser(feet: Vec3Tuple | null, yaw: number) {
    const part = this.parts.user;
    if (!feet) {
      part.entity.enabled = false;
      return;
    }
    if (!part.mesh) {
      const u = this.unit;
      const shape = emptyShape();
      ring(shape, [0, 0, 0], 0.2 * u, 0.28 * u, LIFT * u * 2, 28);
      arrow(shape, [0, 0, 0], 0, 0.42 * u, LIFT * u * 2);
      this.fill(part, shape);
    }
    part.entity.setPosition(feet[0], feet[1], feet[2]);
    part.entity.setEulerAngles(0, 0, 0);
    // the shape points along -Z at yaw 0, which is the camera's convention too
    part.entity.setEulerAngles(0, yaw, 0);
    part.entity.enabled = this.shown;
    this.app.renderNextFrame = true;
  }

  clear() {
    this.path = [];
    this.segment = -1;
    this.cut = null;
    this.turn = null;
    for (const part of Object.values(this.parts)) this.fill(part, emptyShape());
  }

  destroy() {
    this.setOccluder(null);
    this.clear();
    this.destroyed = true;
    for (const part of Object.values(this.parts)) {
      part.material.destroy();
      part.entity.destroy();
    }
  }
}

/**
 * Owns the spatial representation of the loaded scene and connects it to the camera and the
 * debug overlay. Knows nothing about Gaussians or the rendering engine.
 */
import type { Quat } from 'playcanvas';
import type { CameraController, CameraPose } from '../camera/CameraController';
import { NO_CONSTRAINT } from '../camera/constraints';
import { CollisionWorld, DEFAULT_AGENT, standingPosition, WalkConstraint, type AgentConfig } from '../spatial/collision';
import { parseGlb } from '../spatial/glb';
import { parseFloorPlan, planToMesh } from '../spatial/plan';
import { categoryIndex, type FloorPlan, type SpatialMesh } from '../spatial/types';
import type { Vec3Tuple } from '../utils/math';

export interface GeometryState {
  source: 'plan' | 'glb' | 'library';
  name: string;
  triangles: number;
  warnings: string[];
  walkable: boolean;
  unitsPerMeter: number;
}

export class GeometryController {
  world: CollisionWorld | null = null;
  plan: FloorPlan | null = null;
  state: GeometryState | null = null;
  agent: AgentConfig = { ...DEFAULT_AGENT };
  /** Collision can be switched off for inspection while keeping the geometry. */
  collisionEnabled = true;

  constructor(private camera: CameraController) {}

  /** A library model's own walkable grid; its cells already keep clear of walls. */
  setMesh(mesh: SpatialMesh, unitsPerMeter: number, name: string, radius = 0.1) {
    this.agent.radius = radius;
    this.plan = null;
    this.install(mesh, unitsPerMeter, 'library', name, []);
  }

  setPlan(plan: FloorPlan) {
    // the tight radius of a library grid does not apply to hand-drawn walls
    if (this.state?.source === 'library') this.agent.radius = DEFAULT_AGENT.radius;
    this.install(planToMesh(plan), plan.unitsPerMeter, 'plan', 'Floor plan', []);
    this.plan = plan;
  }

  /**
   * @param rotation applied to the mesh when it was authored in the splat file's coordinates.
   */
  async importFile(file: File, rotation: Quat | null) {
    if (file.name.toLowerCase().endsWith('.json')) {
      this.setPlan(parseFloorPlan(await file.text()));
      return;
    }
    if (!file.name.toLowerCase().endsWith('.glb')) throw new Error('Import a .glb collision mesh or a floor plan .json.');
    const { mesh, warnings } = parseGlb(await file.arrayBuffer());
    if (rotation) {
      const x = rotation.x, y = rotation.y, z = rotation.z, w = rotation.w;
      const p = mesh.positions;
      for (let i = 0; i < p.length; i += 3) {
        const a = p[i], b = p[i + 1], c = p[i + 2];
        const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
        p[i] = a + w * tx + y * tz - z * ty;
        p[i + 1] = b + w * ty + z * tx - x * tz;
        p[i + 2] = c + w * tz + x * ty - y * tx;
      }
    }
    // assume a 3 m storey to estimate scale; the user can correct it
    let min = Infinity, max = -Infinity, ceiling = false;
    for (let i = 1; i < mesh.positions.length; i += 3) {
      min = Math.min(min, mesh.positions[i]);
      max = Math.max(max, mesh.positions[i]);
    }
    ceiling = mesh.categories.includes(categoryIndex('ceiling'));
    const estimate = ceiling && max > min ? (max - min) / 3 : 1;
    this.plan = null;
    this.install(mesh, Math.abs(estimate - 1) < 0.15 ? 1 : estimate, 'glb', file.name, warnings);
  }

  private install(mesh: SpatialMesh, unitsPerMeter: number, source: GeometryState['source'], name: string, warnings: string[]) {
    this.world = new CollisionWorld(mesh, unitsPerMeter, this.agent);
    this.state = {
      source,
      name,
      triangles: mesh.categories.length,
      warnings,
      walkable: this.world.has('floor'),
      unitsPerMeter,
    };
  }

  setUnitsPerMeter(value: number) {
    if (!this.world || !(value > 0)) return;
    if (this.plan) this.plan = { ...this.plan, unitsPerMeter: value };
    this.install(this.world.mesh, value, this.state!.source, this.state!.name, this.state!.warnings);
  }

  setAgent(patch: Partial<AgentConfig>) {
    Object.assign(this.agent, patch);
  }

  clear() {
    this.agent.radius = DEFAULT_AGENT.radius;
    this.world = null;
    this.plan = null;
    this.state = null;
    this.camera.setConstraint(NO_CONSTRAINT, false);
  }

  get walking() {
    return !!this.world && this.collisionEnabled && !!this.state?.walkable;
  }

  /** Nearest place the agent can stand, searching outwards from a point. */
  findStanding(x: number, z: number): Vec3Tuple | null {
    const world = this.world;
    if (!world) return null;
    const direct = standingPosition(world, x, z);
    if (direct) return direct;
    const step = world.radius;
    const reach = Math.hypot(world.bounds.max[0] - world.bounds.min[0], world.bounds.max[2] - world.bounds.min[2]);
    for (let r = step; r <= reach; r += step) {
      const samples = Math.max(8, Math.floor((2 * Math.PI * r) / step));
      for (let k = 0; k < samples; k++) {
        const a = (k / samples) * Math.PI * 2;
        const found = standingPosition(world, x + Math.cos(a) * r, z + Math.sin(a) * r);
        if (found) return found;
      }
    }
    return null;
  }

  /**
   * Switch collision on for a walking camera, starting at a valid standing spot near `pose`.
   * Returns false when walking is not possible (no geometry, disabled, or no floor).
   */
  engage(pose: CameraPose): boolean {
    if (this.walking) {
      const spot = this.findStanding(pose.position[0], pose.position[2]);
      if (spot) {
        this.camera.jumpTo({ ...pose, position: spot });
        this.camera.setConstraint(new WalkConstraint(this.world!), true);
        return true;
      }
    }
    this.camera.setConstraint(NO_CONSTRAINT, false);
    this.camera.jumpTo(pose);
    return false;
  }

  /** Walkable floor triangles, lifted slightly for display. */
  floorTriangles(): Float32Array | null {
    if (!this.world) return null;
    const { positions, categories } = this.world.mesh;
    const out: number[] = [];
    categories.forEach((c, t) => {
      if (c !== categoryIndex('floor')) return;
      for (let i = 0; i < 9; i++) out.push(positions[t * 9 + i] + (i % 3 === 1 ? this.world!.unitsPerMeter * 0.01 : 0));
    });
    return new Float32Array(out);
  }

  /** The building footprint, as plain polygons (used to define the cleanup region). */
  footprint(): { polygons: [number, number][][]; minY: number; maxY: number } | null {
    if (this.plan) {
      return {
        polygons: this.plan.shapes.filter((s) => s.type === 'room' || s.type === 'door').map((s) => s.points),
        minY: this.plan.floorY,
        maxY: this.plan.ceilingY,
      };
    }
    const floor = this.floorTriangles();
    if (!floor?.length) return null;
    const polygons: [number, number][][] = [];
    for (let i = 0; i < floor.length; i += 9) {
      polygons.push([[floor[i], floor[i + 2]], [floor[i + 3], floor[i + 5]], [floor[i + 6], floor[i + 8]]]);
    }
    return { polygons, minY: this.world!.bounds.min[1], maxY: this.world!.bounds.max[1] };
  }
}

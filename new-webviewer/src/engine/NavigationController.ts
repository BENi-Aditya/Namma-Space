/** Click-to-walk, WASD and location travel: connects the nav grid to the camera. */
import type { CameraController } from '../camera/CameraController';
import { forwardOf, rightOf } from '../camera/CameraController';
import type { MoveIntent } from '../camera/KeyboardMove';
import { PathFollower } from '../navigation/follower';
import { placeMarkers } from '../navigation/markers';
import { buildNavGrid, cellAt, cellCentre, isWalkable, nearestWalkable, type NavGrid } from '../navigation/navgrid';
import { findPath } from '../navigation/pathfinding';
import { pickFloor, type MarkerSource } from '../overlay/NavMarkers';
import { buildClutter, type Clutter } from '../spatial/clutter';
import type { CollisionWorld } from '../spatial/collision';
import type { Vec3Tuple } from '../utils/math';

export type TravelResult = 'moving' | 'not-floor' | 'blocked' | 'unreachable' | 'unavailable';

/** Metres between permanent circles: closer together in small rooms. */
const MIN_SPACING = 1.8;
const MAX_SPACING = 3;
const RUN = 1.8;
export class NavigationController {
  /** Metres per second and metres per second squared. */
  speed = 1.4;
  acceleration = 3;

  /** Something else (live tracking) places the camera: no keys, no path following. */
  locked = false;
  grid: NavGrid | null = null;
  /** Permanent navigation circles, on the floor. */
  markers: Vec3Tuple[] = [];
  private clutter: Clutter | null = null;
  private world: CollisionWorld | null = null;
  private openEdges = false;
  private follower: PathFollower | null = null;
  private autoTurn = false;
  private arrivalYaw: number | null = null;
  private intent: MoveIntent = { forward: 0, right: 0, run: false };
  /** Keyboard velocity on the ground plane, units per second. */
  private velocity: [number, number] = [0, 0];

  constructor(private camera: CameraController) {
    camera.motion = (dt) => this.update(dt);
    // looking around keeps walking; pushing or pulling takes over
    camera.onUserInput = (kind) => {
      if (kind === 'rotate') this.autoTurn = false;
      else this.stop();
    };
  }

  get moving() {
    return !!this.follower;
  }

  /** @param openEdges the walls are only the edge of a walkable map, not surfaces */
  setWorld(world: CollisionWorld | null, openEdges = false) {
    this.stop();
    this.openEdges = openEdges;
    this.world = world;
    this.grid = world ? buildNavGrid(world) : null;
    this.markers = [];
    this.clutter = null;
    this.velocity = [0, 0];
  }

  /** Lay out the permanent circles. `seeds` are authored points worth keeping. */
  placeMarkers(from: Vec3Tuple, seeds: Vec3Tuple[], points: Float32Array | null = null) {
    const { world, grid } = this;
    this.clutter = world && grid && points ? buildClutter(points, grid, world.unitsPerMeter) : null;
    if (!world || !grid) {
      this.markers = [];
      return;
    }
    let cells = 0;
    for (const y of grid.floor) if (!Number.isNaN(y)) cells++;
    const side = (Math.sqrt(cells) * grid.cell) / world.unitsPerMeter;
    const spacing = Math.min(MAX_SPACING, Math.max(MIN_SPACING, side / 3));
    const clutter = this.clutter;
    this.markers = placeMarkers(grid, from, seeds, spacing * world.unitsPerMeter, clutter ? (p) => !clutter.covers(p) && clutter.supports(p) : undefined);
  }

  get source(): MarkerSource | null {
    return this.world && this.grid ? { world: this.world, grid: this.grid, markers: this.markers, clutter: this.clutter, openEdges: this.openEdges } : null;
  }

  setMoveIntent(intent: MoveIntent) {
    this.intent = intent;
  }

  stop() {
    this.follower = null;
  }

  /** A click on screen pixel (x, y): walk to what the cursor circle marks. */
  click(x: number, y: number, width: number, height: number): TravelResult {
    const source = this.source;
    if (!source) return 'unavailable';
    const pick = pickFloor(source, this.camera.getPose(), x, y, width, height);
    return pick ? this.travelTo(pick.point) : 'not-floor';
  }

  /**
   * Walk to a floor point, stopping exactly above it. The view direction is left alone
   * unless `arrivalYaw` asks for a turn (location travel).
   */
  travelTo(target: Vec3Tuple, arrivalYaw: number | null = null, snap = 1.25): TravelResult {
    const { world, grid } = this;
    if (!world || !grid || !this.camera.constrained || this.camera.mode !== 'look') return 'unavailable';
    const eye = this.camera.getPose().position;
    const feet = eye[1] - world.eyeHeight;
    // allow a small snap for points right beside a wall, nothing more
    const under = cellAt(grid, target[0], target[2]);
    const exact = isWalkable(grid, under) && Math.abs(grid.floor[under] - target[1]) <= world.stepHeight;
    const goal = exact ? under : nearestWalkable(grid, target[0], target[2], world.radius * snap, target[1]);
    if (goal < 0) return 'blocked';
    let start = cellAt(grid, eye[0], eye[2]);
    if (!isWalkable(grid, start)) start = nearestWalkable(grid, eye[0], eye[2], world.radius * 3, feet);
    const path = start >= 0 ? findPath(grid, start, goal) : null;
    if (!path) return 'unreachable';
    // finish exactly on the chosen point when it is itself walkable
    const floorAt = exact ? (world.groundBelow(target[0], target[1] + world.stepHeight, target[2], world.stepHeight * 2) ?? grid.floor[goal]) : grid.floor[goal];
    const end: Vec3Tuple = exact ? [target[0], floorAt, target[2]] : cellCentre(grid, goal);
    const floorPath: Vec3Tuple[] = [[eye[0], feet, eye[2]], ...path.slice(1, -1), end];
    const unit = world.unitsPerMeter;
    this.follower = new PathFollower(
      floorPath.map((p) => [p[0], p[1] + world.eyeHeight, p[2]] as Vec3Tuple),
      this.speed * unit,
      this.acceleration * unit,
      0.9 * unit,
      // a new destination while walking does not stop first
      this.follower?.currentSpeed ?? 0,
    );
    this.velocity = [0, 0];
    this.autoTurn = arrivalYaw !== null;
    this.arrivalYaw = arrivalYaw;
    return 'moving';
  }

  private keyboard(dt: number) {
    if (this.locked) return;
    const { forward, right, run } = this.intent;
    const active = forward !== 0 || right !== 0;
    if (this.camera.mode !== 'look') {
      this.velocity = [0, 0];
      return;
    }
    if (active) this.stop();
    else if (Math.hypot(...this.velocity) === 0) return;

    const unit = this.world ? this.world.unitsPerMeter : this.camera.sceneScale * 0.2;
    const speed = this.speed * unit * (run ? RUN : 1);
    const { yaw } = this.camera.getPose();
    const f = forwardOf(yaw, 0);
    const r = rightOf(yaw);
    const goal = [(f[0] * forward + r[0] * right) * speed, (f[2] * forward + r[2] * right) * speed];
    const ease = 1 - Math.exp(-dt / 0.09);
    this.velocity = [this.velocity[0] + (goal[0] - this.velocity[0]) * ease, this.velocity[1] + (goal[1] - this.velocity[1]) * ease];
    if (!active && Math.hypot(...this.velocity) < speed * 0.02) this.velocity = [0, 0];
    else this.camera.walk([this.velocity[0] * dt, 0, this.velocity[1] * dt]);
  }

  private update(dt: number) {
    this.keyboard(dt);
    const follower = this.follower;
    if (this.locked || !follower || !this.world) return;
    if (this.camera.mode !== 'look' || !this.camera.constrained) return this.stop();
    follower.speed = this.speed * this.world.unitsPerMeter;
    const state = follower.update(dt);
    const before = this.camera.getPose().position;
    // collision has fallen behind the plan (should not happen): give up rather than jump
    if (Math.hypot(state.position[0] - before[0], state.position[2] - before[2]) > this.world.radius * 3) return this.stop();
    this.camera.drive(state.position, this.autoTurn ? state.yaw : null);
    if (state.done) {
      if (this.autoTurn && this.arrivalYaw !== null) this.camera.aim(this.arrivalYaw, 0);
      this.stop();
    }
  }
}

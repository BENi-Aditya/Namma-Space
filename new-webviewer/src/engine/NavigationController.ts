/** Click-to-move and POI travel: connects the nav grid and path follower to the camera. */
import type { CameraController } from '../camera/CameraController';
import { PathFollower } from '../navigation/follower';
import { buildNavGrid, cellAt, cellCentre, isWalkable, nearestWalkable, type NavGrid } from '../navigation/navgrid';
import { findPath } from '../navigation/pathfinding';
import { viewOf } from '../overlay/projection';
import type { CollisionWorld } from '../spatial/collision';
import { categoryIndex } from '../spatial/types';
import type { Vec3Tuple } from '../utils/math';

export type TravelResult = 'moving' | 'not-floor' | 'blocked' | 'unreachable' | 'unavailable';

export interface NavigationEvents {
  /** The current path (floor points) or null. */
  onPath(path: Vec3Tuple[] | null): void;
  onMarker(marker: { position: Vec3Tuple; ok: boolean } | null): void;
}

export class NavigationController {
  /** Metres per second and metres per second squared. */
  speed = 1.4;
  acceleration = 2;

  grid: NavGrid | null = null;
  private world: CollisionWorld | null = null;
  private follower: PathFollower | null = null;
  private autoTurn = true;
  private arrivalYaw: number | null = null;
  private markerTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private camera: CameraController, private events: NavigationEvents) {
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

  setWorld(world: CollisionWorld | null) {
    this.stop();
    this.world = world;
    this.grid = world ? buildNavGrid(world) : null;
  }

  stop() {
    if (!this.follower) return;
    this.follower = null;
    this.events.onPath(null);
    this.events.onMarker(null);
  }

  private flash(position: Vec3Tuple) {
    if (this.markerTimer) clearTimeout(this.markerTimer);
    this.events.onMarker({ position, ok: false });
    this.markerTimer = setTimeout(() => this.events.onMarker(null), 900);
  }

  /** A click on screen pixel (x, y) of a viewport. */
  click(x: number, y: number, width: number, height: number): TravelResult {
    const { world } = this;
    if (!world || !this.grid) return 'unavailable';
    const pose = this.camera.getPose();
    const hit = world.bvh.raycast(pose.position, viewOf(pose, width, height).ray(x, y));
    if (!hit) return 'not-floor';
    if (world.categoryOf(hit.triangle) !== categoryIndex('floor')) {
      this.flash(hit.point);
      return 'not-floor';
    }
    return this.travelTo(hit.point);
  }

  /** Walk to a floor point. Rejects rather than moving through anything. */
  travelTo(target: Vec3Tuple, arrivalYaw: number | null = null): TravelResult {
    const { world, grid } = this;
    if (!world || !grid || !this.camera.constrained || this.camera.mode !== 'look') return 'unavailable';
    const eye = this.camera.getPose().position;
    const feet = eye[1] - world.eyeHeight;
    // allow a small snap for clicks right beside a wall, nothing more
    const under = cellAt(grid, target[0], target[2]);
    const exact = isWalkable(grid, under) && Math.abs(grid.floor[under] - target[1]) <= world.stepHeight;
    const goal = exact ? under : nearestWalkable(grid, target[0], target[2], world.radius * 1.25, target[1]);
    if (goal < 0) {
      this.flash(target);
      return 'blocked';
    }
    let start = cellAt(grid, eye[0], eye[2]);
    if (!isWalkable(grid, start)) start = nearestWalkable(grid, eye[0], eye[2], world.radius * 3, feet);
    const path = start >= 0 ? findPath(grid, start, goal) : null;
    if (!path) {
      this.flash(target);
      return 'unreachable';
    }
    const end = cellCentre(grid, goal);
    // finish exactly on the clicked point when it is itself walkable
    const floorPath: Vec3Tuple[] = [[eye[0], feet, eye[2]], ...path.slice(1, -1), exact ? [target[0], end[1], target[2]] : end];
    const unit = world.unitsPerMeter;
    this.follower = new PathFollower(
      floorPath.map((p) => [p[0], p[1] + world.eyeHeight, p[2]] as Vec3Tuple),
      this.speed * unit,
      this.acceleration * unit,
      0.9 * unit,
    );
    this.autoTurn = true;
    this.arrivalYaw = arrivalYaw;
    const lift = (p: Vec3Tuple): Vec3Tuple => [p[0], p[1] + 0.03 * unit, p[2]];
    this.events.onPath(floorPath.map(lift));
    if (this.markerTimer) clearTimeout(this.markerTimer);
    this.events.onMarker({ position: lift(floorPath[floorPath.length - 1]), ok: true });
    return 'moving';
  }

  private update(dt: number) {
    const follower = this.follower;
    if (!follower || !this.world) return;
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

import { angleDelta, clamp, DEG, type Vec3Tuple } from '../utils/math';
import { DEFAULT_CAMERA_CONFIG, type CameraConfig, type CameraMode } from './CameraConfig';
import { NO_CONSTRAINT, type CameraConstraint } from './constraints';
import { Spring } from './spring';

/** A camera pose independent of mode: where the eye is and where it looks. */
export interface CameraPose {
  position: Vec3Tuple;
  /** Degrees about world +Y. 0 looks down -Z. */
  yaw: number;
  /** Degrees; positive looks up. */
  pitch: number;
  fov: number;
}

export interface OrbitView {
  pivot: Vec3Tuple;
  distance: number;
  yaw: number;
  pitch: number;
  fov: number;
}

export const forwardOf = (yaw: number, pitch: number): Vec3Tuple => {
  const cp = Math.cos(pitch * DEG);
  return [-Math.sin(yaw * DEG) * cp, Math.sin(pitch * DEG), -Math.cos(yaw * DEG) * cp];
};

export const rightOf = (yaw: number): Vec3Tuple => [Math.cos(yaw * DEG), 0, -Math.sin(yaw * DEG)];

export const upOf = (yaw: number, pitch: number): Vec3Tuple => {
  const sp = Math.sin(pitch * DEG);
  return [Math.sin(yaw * DEG) * sp, Math.cos(pitch * DEG), Math.cos(yaw * DEG) * sp];
};

const WHEEL_LIMIT = 400;

/**
 * Renderer-agnostic camera. One representation serves both modes:
 *   eye = anchor - forward(yaw, pitch) * distance
 * Look mode has distance 0 (anchor is the eye, drag turns your head).
 * Orbit mode has distance > 0 (anchor is the pivot, drag circles it).
 * Switching modes only re-expresses the same eye pose, so it can never jump.
 * Orientation is built from yaw and pitch only, so the camera can never roll.
 */
export class CameraController {
  config: CameraConfig;
  constraint: CameraConstraint = NO_CONSTRAINT;
  mode: CameraMode = 'look';
  /** Optional per-frame driver (path following), run before smoothing and collision. */
  motion: ((dt: number) => void) | null = null;
  /** Told about direct user input so a driver can yield. */
  onUserInput: ((kind: 'rotate' | 'move') => void) | null = null;
  /** Size of the scene in world units; movement speeds scale with it. */
  sceneScale = 1;
  viewportHeight = 800;
  viewportWidth = 1200;

  private anchor = [new Spring(), new Spring(), new Spring()];
  private yaw = new Spring();
  private pitch = new Spring();
  private distance = new Spring();
  private fov = new Spring(80);
  private transitioning = false;
  /** Walking: movement input is horizontal only. */
  private planar = false;
  /** Last eye position accepted by the constraint. */
  private safe: Vec3Tuple = [0, 0, 0];

  constructor(config: Partial<CameraConfig> = {}) {
    this.config = { ...DEFAULT_CAMERA_CONFIG, ...config };
  }

  // ---- queries ------------------------------------------------------------

  /** The pose being rendered this frame. */
  getPose(): CameraPose {
    return this.poseFrom('value');
  }

  /** The pose the camera is heading to. */
  getTargetPose(): CameraPose {
    return this.poseFrom('target');
  }

  private poseFrom(key: 'value' | 'target'): CameraPose {
    const yaw = this.yaw[key];
    const pitch = this.pitch[key];
    const d = this.distance[key];
    const f = forwardOf(yaw, pitch);
    return {
      position: [0, 1, 2].map((i) => this.anchor[i][key] - f[i] * d) as Vec3Tuple,
      yaw,
      pitch,
      fov: this.fov[key],
    };
  }

  // ---- user input ---------------------------------------------------------

  /** Drag by screen pixels. */
  /** Stop where the camera is now, dropping any motion still in progress. */
  halt() {
    for (const s of [...this.anchor, this.yaw, this.pitch, this.distance, this.fov]) s.reset(s.value);
  }

  rotate(dx: number, dy: number) {
    this.userTookOver();
    this.onUserInput?.('rotate');
    // degrees per pixel that keeps the scene under the cursor at the current lens
    const horizontal = this.viewportWidth > this.viewportHeight;
    const axis = horizontal ? this.viewportWidth : this.viewportHeight;
    let perPixel = (this.fov.target / Math.max(axis, 1)) * this.config.rotateSensitivity;
    let sign = this.config.lookDrag === 'grab' ? 1 : -1;
    if (this.mode === 'orbit') {
      perPixel = (240 / Math.max(this.viewportHeight, 1)) * this.config.rotateSensitivity;
      sign = -1;
    }
    this.yaw.target += dx * perPixel * sign;
    this.pitch.target = clamp(
      this.pitch.target + dy * perPixel * sign,
      this.config.minPitch,
      this.config.maxPitch,
    );
  }

  /** Wheel / pinch, in pixels. Positive moves forward (zoom in). */
  zoom(pixels: number) {
    this.userTookOver();
    this.onUserInput?.('move');
    const amount = clamp(pixels, -WHEEL_LIMIT, WHEEL_LIMIT) * this.config.zoomSensitivity;
    if (this.mode === 'orbit') {
      this.distance.target = clamp(
        this.distance.target * Math.exp(-amount * 0.0015),
        this.sceneScale * 0.02,
        this.sceneScale * 8,
      );
    } else {
      const f = forwardOf(this.yaw.target, this.planar ? 0 : this.pitch.target);
      const step = amount * this.sceneScale * 0.0008;
      this.moveAnchor([f[0] * step, f[1] * step, f[2] * step]);
    }
  }

  /** Change the lens instead of moving (Shift + wheel). Positive zooms in. */
  zoomLens(pixels: number) {
    this.userTookOver();
    const amount = clamp(pixels, -WHEEL_LIMIT, WHEEL_LIMIT) * this.config.zoomSensitivity;
    this.fov.target = clamp(
      this.fov.target * Math.exp(-amount * 0.001),
      this.config.minFov,
      this.config.maxFov,
    );
  }

  /** Slide sideways / vertically by screen pixels. */
  pan(dx: number, dy: number) {
    this.userTookOver();
    this.onUserInput?.('move');
    const reach = this.mode === 'orbit' ? this.distance.target : this.sceneScale * 0.6;
    const s = (reach / Math.max(this.viewportHeight, 1)) * this.config.panSensitivity;
    const r = rightOf(this.yaw.target);
    const u = upOf(this.yaw.target, this.pitch.target);
    this.moveAnchor([0, 1, 2].map((i) => (-r[i] * dx + u[i] * dy) * s) as Vec3Tuple);
  }

  /** Keyboard walking: a ground-plane step, subject to the constraint. */
  walk(delta: Vec3Tuple) {
    this.userTookOver();
    this.moveAnchor(delta);
  }

  private moveAnchor(delta: Vec3Tuple) {
    if (this.planar && this.mode === 'look') delta = [delta[0], 0, delta[2]];
    const from = this.getTargetPose().position;
    const to = from.map((v, i) => v + delta[i]) as Vec3Tuple;
    const allowed = this.constraint.constrainMove(from, to);
    for (let i = 0; i < 3; i++) this.anchor[i].target += allowed[i] - from[i];
  }

  private userTookOver() {
    this.transitioning = false;
  }

  // ---- constraint ---------------------------------------------------------

  /** Collision applies in Look mode only; Orbit is a free inspection view. */
  setConstraint(constraint: CameraConstraint, planar: boolean) {
    this.constraint = constraint;
    this.planar = planar;
    this.safe = this.getPose().position;
  }

  get constrained() {
    return this.constraint !== NO_CONSTRAINT;
  }

  /**
   * The single choke point: whatever moved the eye this frame (spring lag around a corner
   * included), the rendered position is re-validated from the previous accepted one.
   */
  private enforce() {
    if (this.mode !== 'look' || !this.constrained) return;
    const proposed = this.getPose().position;
    const allowed = this.constraint.constrainMove(this.safe, proposed);
    for (let i = 0; i < 3; i++) {
      const correction = allowed[i] - proposed[i];
      if (Math.abs(correction) < 1e-7) continue;
      this.anchor[i].value += correction;
      this.anchor[i].target = this.anchor[i].value;
      this.anchor[i].velocity = 0;
    }
    this.safe = allowed;
  }

  /** Path following: place the eye (still subject to the constraint) and steer the view. */
  drive(position: Vec3Tuple, yaw: number | null) {
    this.setMode('look');
    position.forEach((v, i) => this.anchor[i].reset(v));
    if (yaw !== null) this.yaw.target = this.yaw.value + angleDelta(this.yaw.value, yaw);
  }

  /** Turn toward a pose without moving. */
  aim(yaw: number, pitch: number) {
    this.setAim(yaw, pitch, this.fov.target);
  }

  // ---- commands -----------------------------------------------------------

  setMode(mode: CameraMode, orbitDistance = this.sceneScale * 0.5) {
    if (mode === this.mode) return;
    const d = mode === 'orbit' ? orbitDistance : 0;
    // Re-express current and target poses around the new anchor. The eye does not move.
    for (const key of ['value', 'target'] as const) {
      const pose = this.poseFrom(key);
      const f = forwardOf(pose.yaw, pose.pitch);
      for (let i = 0; i < 3; i++) this.anchor[i][key] = pose.position[i] + f[i] * d;
      this.distance[key] = d;
    }
    this.anchor.forEach((s) => (s.velocity = 0));
    this.distance.velocity = 0;
    this.mode = mode;
  }

  /** Place the camera immediately (scene load). */
  jumpTo(pose: CameraPose) {
    this.mode = 'look';
    pose.position.forEach((v, i) => this.anchor[i].reset(v));
    this.yaw.reset(pose.yaw);
    this.pitch.reset(clamp(pose.pitch, this.config.minPitch, this.config.maxPitch));
    this.distance.reset(0);
    this.fov.reset(pose.fov);
    this.transitioning = false;
    this.safe = [...pose.position];
  }

  /** Glide to an eye pose in Look mode. */
  transitionTo(pose: CameraPose) {
    this.setMode('look');
    pose.position.forEach((v, i) => (this.anchor[i].target = v));
    this.setAim(pose.yaw, pose.pitch, pose.fov);
    this.transitioning = true;
  }

  /** Glide to an overview in Orbit mode. */
  transitionToOrbit(view: OrbitView) {
    // adopt orbit mode around the point currently ahead, so the glide starts from here
    const pose = this.getPose();
    const ahead = Math.hypot(...pose.position.map((v, i) => v - view.pivot[i]));
    this.setMode('orbit', Math.max(ahead, this.sceneScale * 0.05));
    view.pivot.forEach((v, i) => (this.anchor[i].target = v));
    this.distance.target = view.distance;
    this.setAim(view.yaw, view.pitch, view.fov);
    this.transitioning = true;
  }

  private setAim(yaw: number, pitch: number, fov: number) {
    this.yaw.target = this.yaw.value + angleDelta(this.yaw.value, yaw);
    this.pitch.target = clamp(pitch, this.config.minPitch, this.config.maxPitch);
    this.fov.target = fov;
  }

  // ---- frame update -------------------------------------------------------

  private springs() {
    return [...this.anchor, this.yaw, this.pitch, this.distance, this.fov];
  }

  update(dt: number) {
    // a background tab can hand us a huge step
    const step = clamp(dt, 0, 0.1);
    this.motion?.(step);
    const smooth = this.transitioning ? this.config.transitionTime : this.config.damping;
    for (const s of this.springs()) s.update(step, smooth);
    this.enforce();
    if (this.transitioning && this.springs().every((s) => s.settled(1e-3))) {
      this.transitioning = false;
    }
  }
}

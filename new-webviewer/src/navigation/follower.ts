/**
 * Walk a polyline with limited acceleration and a deceleration into the destination.
 * Integrated in small fixed substeps so motion does not depend on the frame rate.
 */
import { DEG, type Vec3Tuple } from '../utils/math';

export interface FollowState {
  position: Vec3Tuple;
  /** Heading toward the path ahead, degrees (0 looks down -Z). Null when standing. */
  yaw: number | null;
  done: boolean;
}

export class PathFollower {
  private lengths: number[] = [0];
  private travelled = 0;
  private velocity = 0;

  /**
   * @param points eye positions, at least two
   * @param speed units per second
   * @param acceleration units per second squared
   * @param lookahead how far ahead the walker looks, units
   */
  constructor(
    private points: Vec3Tuple[],
    public speed: number,
    private acceleration: number,
    private lookahead: number,
    initialSpeed = 0,
  ) {
    this.velocity = Math.min(initialSpeed, speed);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      this.lengths.push(this.lengths[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
  }

  get currentSpeed() {
    return this.velocity;
  }

  get length() {
    return this.lengths[this.lengths.length - 1];
  }

  private at(distance: number): Vec3Tuple {
    const d = Math.max(0, Math.min(distance, this.length));
    let i = 1;
    while (i < this.points.length - 1 && this.lengths[i] < d) i++;
    const span = this.lengths[i] - this.lengths[i - 1];
    const t = span > 0 ? (d - this.lengths[i - 1]) / span : 1;
    const a = this.points[i - 1];
    const b = this.points[i];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  update(dt: number): FollowState {
    let remaining = Math.min(Math.max(dt, 0), 0.1);
    while (remaining > 1e-9) {
      const h = Math.min(remaining, 1 / 240);
      remaining -= h;
      const left = this.length - this.travelled;
      // never faster than can still stop in the distance left
      const braking = Math.sqrt(2 * this.acceleration * Math.max(left, 0));
      this.velocity = Math.min(this.velocity + this.acceleration * h, this.speed, braking);
      this.travelled = Math.min(this.length, this.travelled + Math.max(this.velocity, this.speed * 0.03) * h);
    }
    const done = this.length - this.travelled < 1e-4;
    const position = this.at(this.travelled);
    const ahead = this.at(this.travelled + this.lookahead);
    const dx = ahead[0] - position[0];
    const dz = ahead[2] - position[2];
    const yaw = Math.hypot(dx, dz) > this.lookahead * 0.25 ? Math.atan2(-dx, -dz) / DEG : null;
    return { position, yaw, done };
  }
}

/**
 * Critically damped spring, integrated analytically, so the motion is identical at any
 * frame rate and never overshoots. It starts and stops gently, unlike a plain lerp.
 */
export class Spring {
  value: number;
  target: number;
  velocity = 0;

  constructor(value = 0) {
    this.value = value;
    this.target = value;
  }

  /** Jump to a value with no motion. */
  reset(value: number) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  /** Move the whole frame of reference (value and goal) without disturbing motion. */
  shift(delta: number) {
    this.value += delta;
    this.target += delta;
  }

  /** @param smoothTime approximate time to settle, in seconds. */
  update(dt: number, smoothTime: number) {
    if (smoothTime <= 0) {
      this.reset(this.target);
      return;
    }
    // ~95% settled after smoothTime
    const omega = 4.74 / smoothTime;
    const x = this.value - this.target;
    const temp = (this.velocity + omega * x) * dt;
    const decay = Math.exp(-omega * dt);
    this.value = this.target + (x + temp) * decay;
    this.velocity = (this.velocity - omega * temp) * decay;
  }

  settled(epsilon = 1e-4) {
    return Math.abs(this.value - this.target) < epsilon && Math.abs(this.velocity) < epsilon * 10;
  }
}

/**
 * Smoothing and quality of the tracked pose that guidance uses. The picture itself is drawn
 * straight from the device pose, so none of this adds delay to what the user sees.
 */
import { wrapDegrees } from './transform';

/** One Euro filter: heavy smoothing while still, almost none while moving, so no visible lag. */
export class OneEuro {
  private last: number | null = null;
  private slope = 0;
  private time = 0;

  constructor(
    /** Hz: lower is smoother when nearly still. */
    private minCutoff = 1.2,
    /** How quickly smoothing relaxes with speed. */
    private beta = 0.8,
  ) {}

  reset() {
    this.last = null;
    this.slope = 0;
  }

  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  /** @param t seconds, increasing */
  filter(value: number, t: number): number {
    if (this.last === null) {
      this.last = value;
      this.time = t;
      return value;
    }
    const dt = Math.max(t - this.time, 1e-3);
    this.time = t;
    const rate = (value - this.last) / dt;
    this.slope += OneEuro.alpha(1, dt) * (rate - this.slope);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.slope);
    this.last += OneEuro.alpha(cutoff, dt) * (value - this.last);
    return this.last;
  }
}

/** The same filter for a heading in degrees: it never swings the long way round. */
export class OneEuroAngle {
  private inner: OneEuro;
  private unwrapped: number | null = null;

  constructor(minCutoff = 2, beta = 0.05) {
    this.inner = new OneEuro(minCutoff, beta);
  }

  reset() {
    this.inner.reset();
    this.unwrapped = null;
  }

  filter(degrees: number, t: number): number {
    this.unwrapped = this.unwrapped === null ? degrees : this.unwrapped + wrapDegrees(degrees - this.unwrapped);
    return wrapDegrees(this.inner.filter(this.unwrapped, t));
  }
}

export type TrackingQuality = 'good' | 'limited' | 'lost';

export interface TrackingInput {
  /** Seconds. */
  t: number;
  /** WebXR's `emulatedPosition`: the position is guessed from orientation only. */
  emulated: boolean;
  /** No pose at all in this frame. */
  missing: boolean;
  /** Tracked horizontal position in metres. */
  x: number;
  z: number;
}

/**
 * Decides whether the position can be trusted. Poor tracking is reported, never smoothed over:
 * an emulated position, a missing pose or a jump no walker can make all count against it.
 */
export class TrackingMonitor {
  /** A person does not move faster than this; more is a tracking jump. Metres per second. */
  static MAX_SPEED = 4;
  /** Longer than this without a good pose is "lost". Seconds. */
  static LOST_AFTER = 1.5;

  private lastGood: { t: number; x: number; z: number } | null = null;
  private lastBad: number | null = null;
  jumps = 0;

  reset() {
    this.lastGood = null;
    this.lastBad = null;
    this.jumps = 0;
  }

  /** @returns the quality, and whether this sample can be used as the user's position. */
  update(s: TrackingInput): { quality: TrackingQuality; usable: boolean } {
    if (s.missing || s.emulated) {
      this.lastBad ??= s.t;
      return { quality: s.t - this.lastBad > TrackingMonitor.LOST_AFTER ? 'lost' : 'limited', usable: false };
    }
    const prev = this.lastGood;
    if (prev) {
      const dt = Math.max(s.t - prev.t, 1e-3);
      if (Math.hypot(s.x - prev.x, s.z - prev.z) / dt > TrackingMonitor.MAX_SPEED && dt < 1) {
        // a relocalisation jump: do not follow it silently
        this.jumps++;
        this.lastBad ??= s.t;
        this.lastGood = { t: s.t, x: s.x, z: s.z };
        return { quality: 'limited', usable: false };
      }
    }
    this.lastGood = { t: s.t, x: s.x, z: s.z };
    const recovering = this.lastBad !== null && s.t - this.lastBad < 1;
    if (!recovering) this.lastBad = null;
    return { quality: recovering ? 'limited' : 'good', usable: true };
  }
}

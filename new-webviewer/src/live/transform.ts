/**
 * The bridge between the phone's tracking space (WebXR, metres, arbitrary origin and heading)
 * and the digital twin's space (viewer world, arbitrary units, Y up).
 *
 * Both spaces are right-handed with Y up, so the whole relationship is a rotation about the
 * vertical axis, a uniform scale and a translation:
 *
 *     model = scale · Ry(theta) · xr + translation
 *
 * Yaw follows the camera code: degrees about +Y, 0 looks down -Z, forward = (-sin, 0, -cos).
 * Rotating a tracked heading by `theta` therefore gives the model heading: yawModel = yawXr + theta.
 *
 * No rendering code, no WebXR types: this file is plain maths so it can be tested exactly.
 */
import { DEG, type Vec3Tuple } from '../utils/math';

export const wrapDegrees = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Heading of a horizontal direction (dx, dz), in the camera's yaw convention. */
export const yawOfVector = (dx: number, dz: number) => Math.atan2(-dx, -dz) / DEG;

export interface Heading {
  yaw: number;
  pitch: number;
}

type Quat = { x: number; y: number; z: number; w: number };

const rotate = (q: Quat, v: Vec3Tuple): Vec3Tuple => {
  // v' = v + 2w(u × v) + 2u × (u × v), u = (x, y, z)
  const { x, y, z, w } = q;
  const cx = y * v[2] - z * v[1], cy = z * v[0] - x * v[2], cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + y * cz - z * cy),
    v[1] + 2 * (w * cy + z * cx - x * cz),
    v[2] + 2 * (w * cz + x * cy - y * cx),
  ];
};

/**
 * Where a tracked device is looking, as a yaw and pitch (roll is dropped: the twin's camera
 * never rolls).
 *
 * The heading must not wobble when the phone is tilted. Tipping the phone up or down shrinks
 * the horizontal part of its forward axis (and loses it altogether when it points at the floor)
 * but leaves its sideways axis horizontal. Both carry the same heading.
 */
export function headingOf(q: Quat): Heading {
  const f = rotate(q, [0, 0, -1]);
  const r = rotate(q, [1, 0, 0]);
  const pitch = Math.asin(Math.max(-1, Math.min(1, f[1]))) / DEG;
  // the forward direction that the sideways axis implies is (r.z, -r.x)
  // the forward axis is exact whatever the roll, so it carries the heading unless the phone is
  // tipped steeply; only then does the sideways axis join in, more the steeper the tip
  const k = Math.max(0, 1 - Math.hypot(f[0], f[2]) / 0.5);
  const x = f[0] + k * r[2];
  const z = f[2] - k * r[0];
  if (Math.hypot(x, z) > 0.2) return { yaw: yawOfVector(x, z), pitch };
  const up = rotate(q, [0, 1, 0]);
  const sign = f[1] < 0 ? 1 : -1;
  return { yaw: yawOfVector(up[0] * sign, up[2] * sign), pitch };
}

export interface Placement {
  /** Rotation of the tracking space about the vertical axis, degrees. */
  yaw: number;
  /** Model units per tracked metre. */
  scale: number;
  translation: Vec3Tuple;
}

/** A calibrated mapping from tracking space into model space. Immutable. */
export class XrToModel {
  private readonly cos: number;
  private readonly sin: number;

  constructor(readonly placement: Placement) {
    this.cos = Math.cos(placement.yaw * DEG);
    this.sin = Math.sin(placement.yaw * DEG);
  }

  get scale() {
    return this.placement.scale;
  }

  position(p: Vec3Tuple): Vec3Tuple {
    const { scale, translation: t } = this.placement;
    return [scale * (p[0] * this.cos + p[2] * this.sin) + t[0], scale * p[1] + t[1], scale * (-p[0] * this.sin + p[2] * this.cos) + t[2]];
  }

  /** The inverse: a model point as the phone would see it. */
  toXr(p: Vec3Tuple): Vec3Tuple {
    const { scale, translation: t } = this.placement;
    const x = (p[0] - t[0]) / scale, y = (p[1] - t[1]) / scale, z = (p[2] - t[2]) / scale;
    return [x * this.cos - z * this.sin, y, x * this.sin + z * this.cos];
  }

  heading(h: Heading): Heading {
    return { yaw: wrapDegrees(h.yaw + this.placement.yaw), pitch: h.pitch };
  }

  /** A horizontal distance in model units, from metres of walking. */
  fromMetres(m: number) {
    return m * this.placement.scale;
  }

  /**
   * The same mapping, moved so that tracked point `at` lands on model point `target`
   * (horizontally). Used to re-anchor at a known node without changing rotation or scale.
   */
  anchoredAt(at: Vec3Tuple, target: Vec3Tuple): XrToModel {
    const now = this.position(at);
    const t = this.placement.translation;
    return new XrToModel({ ...this.placement, translation: [t[0] + target[0] - now[0], t[1], t[2] + target[2] - now[2]] });
  }
}

export interface Anchor {
  /** Tracked position when the user stood on the known spot. */
  xr: Vec3Tuple;
  /** The known spot, on the floor, in model space. */
  model: Vec3Tuple;
}

export interface HeadingCalibration {
  anchor: Anchor;
  /** Tracked heading of the device at that moment. */
  deviceYaw: number;
  /** Model heading the user was asked to face (towards the next navigation node). */
  modelYaw: number;
  /** Model units per metre. */
  scale: number;
  /** Height of the tracking space's floor in tracked metres: 0 for `local-floor`, else estimated. */
  xrFloorY: number;
}

/** Stand on a known spot and face a known direction. */
export function calibrateFromHeading(c: HeadingCalibration): XrToModel {
  const yaw = wrapDegrees(c.modelYaw - c.deviceYaw);
  const probe = new XrToModel({ yaw, scale: c.scale, translation: [0, 0, 0] }).position(c.anchor.xr);
  return new XrToModel({
    yaw,
    scale: c.scale,
    translation: [c.anchor.model[0] - probe[0], c.anchor.model[1] - c.scale * c.xrFloorY, c.anchor.model[2] - probe[2]],
  });
}

export interface TwoPointCalibration {
  a: Anchor;
  b: Anchor;
  xrFloorY: number;
  /** Fixes the scale to the model's own when set; otherwise it is measured from the two points. */
  scale?: number;
}

export type CalibrationError = 'too-close';

/**
 * Stand on two known spots. This gives rotation from the line between them (much more precise
 * than a hand-held heading) and, unless a scale is supplied, the scale as well.
 */
export function calibrateFromTwoPoints(c: TwoPointCalibration, minSeparation = 1.5): XrToModel | CalibrationError {
  const dx = c.b.xr[0] - c.a.xr[0], dz = c.b.xr[2] - c.a.xr[2];
  const mx = c.b.model[0] - c.a.model[0], mz = c.b.model[2] - c.a.model[2];
  const tracked = Math.hypot(dx, dz);
  if (tracked < minSeparation) return 'too-close';
  const scale = c.scale ?? Math.hypot(mx, mz) / tracked;
  return calibrateFromHeading({
    anchor: c.a,
    deviceYaw: yawOfVector(dx, dz),
    modelYaw: yawOfVector(mx, mz),
    scale,
    xrFloorY: c.xrFloorY,
  });
}

/** How far a measured walk differs from the model's scale: 0.1 means the model is 10% off. */
export const scaleError = (modelUnitsPerMetre: number, measured: number) => Math.abs(measured - modelUnitsPerMetre) / modelUnitsPerMetre;

import { describe, expect, it } from 'vitest';
import { forwardOf } from '../src/camera/CameraController';
import { OneEuro, OneEuroAngle, TrackingMonitor } from '../src/live/filter';
import { buildInstructions, guidanceAt, manoeuvreOf } from '../src/live/instructions';
import { calibrateFromHeading, calibrateFromTwoPoints, headingOf, scaleError, wrapDegrees, XrToModel, yawOfVector } from '../src/live/transform';
import { DEG, type Vec3Tuple } from '../src/utils/math';

const close = (a: number[], b: number[], eps = 1e-6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], -Math.log10(eps)));

const quatY = (deg: number) => ({ x: 0, y: Math.sin((deg * DEG) / 2), z: 0, w: Math.cos((deg * DEG) / 2) });
const quatX = (deg: number) => ({ x: Math.sin((deg * DEG) / 2), y: 0, z: 0, w: Math.cos((deg * DEG) / 2) });
const mul = (a: ReturnType<typeof quatY>, b: ReturnType<typeof quatY>) => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});

describe('heading maths', () => {
  it('uses the camera convention: yaw 0 looks down -Z, positive turns left', () => {
    expect(yawOfVector(0, -1)).toBeCloseTo(0);
    expect(yawOfVector(-1, 0)).toBeCloseTo(90);
    expect(yawOfVector(1, 0)).toBeCloseTo(-90);
    const f = forwardOf(90, 0);
    expect(yawOfVector(f[0], f[2])).toBeCloseTo(90);
  });

  it('reads yaw and pitch from a device orientation', () => {
    const h = headingOf(mul(quatY(30), quatX(20)));
    expect(h.yaw).toBeCloseTo(30);
    expect(h.pitch).toBeCloseTo(20);
    // turning the device left by 90 degrees matches a camera yaw of +90
    expect(headingOf(quatY(90)).yaw).toBeCloseTo(90);
  });

  it('keeps a sensible heading when the phone points at the floor', () => {
    const h = headingOf(mul(quatY(40), quatX(-89)));
    expect(h.yaw).toBeCloseTo(40, 0);
    expect(h.pitch).toBeLessThan(-80);
    const up = headingOf(mul(quatY(-70), quatX(89)));
    expect(up.yaw).toBeCloseTo(-70, 0);
  });
});

describe('heading under tilt', () => {
  const quatZ = (deg: number) => ({ x: 0, y: 0, z: Math.sin((deg * DEG) / 2), w: Math.cos((deg * DEG) / 2) });

  it('keeps the same heading whatever the pitch, even close to straight down', () => {
    for (const pitch of [-88, -80, -60, -30, 0, 30, 60, 80, 88]) {
      const h = headingOf(mul(quatY(55), quatX(pitch)));
      expect(h.yaw).toBeCloseTo(55, 3);
    }
  });

  it('keeps the heading when the phone is also rolled', () => {
    for (const roll of [-80, -45, 0, 45, 80]) {
      const q = mul(mul(quatY(-35), quatX(-50)), quatZ(roll));
      expect(Math.abs(headingOf(q).yaw + 35)).toBeLessThan(25);
    }
    // pure tilt plus a small roll stays within a degree or two
    expect(headingOf(mul(mul(quatY(-35), quatX(-50)), quatZ(5))).yaw).toBeCloseTo(-35, 0);
  });
});

describe('XrToModel', () => {
  const t = new XrToModel({ yaw: 37, scale: 2.5, translation: [10, 3, -4] });

  it('round-trips positions', () => {
    const p: Vec3Tuple = [1.2, 1.4, -3.3];
    close(t.toXr(t.position(p)), p);
  });

  it('scales distances and turns directions', () => {
    const a = t.position([0, 0, 0]);
    const b = t.position([0, 0, -2]);
    expect(Math.hypot(b[0] - a[0], b[2] - a[2])).toBeCloseTo(5);
    // walking along the tracked forward axis goes along the model heading `yaw`
    expect(yawOfVector(b[0] - a[0], b[2] - a[2])).toBeCloseTo(37);
    expect(t.heading({ yaw: 10, pitch: 5 })).toEqual({ yaw: 47, pitch: 5 });
  });

  it('wraps headings', () => {
    expect(wrapDegrees(190)).toBeCloseTo(-170);
    expect(new XrToModel({ yaw: 170, scale: 1, translation: [0, 0, 0] }).heading({ yaw: 20, pitch: 0 }).yaw).toBeCloseTo(-170);
  });
});

describe('calibration from a known spot and direction', () => {
  // the user stands on model point P facing model heading 125 degrees; the phone calls
  // that place (0.7, 0, 1.9) and the way it faces yaw -20
  const P: Vec3Tuple = [14, 0.5, -8];
  const cal = calibrateFromHeading({ anchor: { xr: [0.7, 1.4, 1.9], model: P }, deviceYaw: -20, modelYaw: 125, scale: 1.8, xrFloorY: 0 });

  it('puts the start on the chosen spot at floor height', () => {
    const p = cal.position([0.7, 0, 1.9]);
    close([p[0], p[2]], [P[0], P[2]]);
    expect(p[1]).toBeCloseTo(P[1]);
  });

  it('maps the device heading onto the chosen model heading', () => {
    expect(cal.heading({ yaw: -20, pitch: 0 }).yaw).toBeCloseTo(125);
  });

  it('a walk of 3 m straight ahead covers 3 m of model', () => {
    const f = forwardOf(-20, 0);
    const end = cal.position([0.7 + f[0] * 3, 0, 1.9 + f[2] * 3]);
    expect(Math.hypot(end[0] - P[0], end[2] - P[2])).toBeCloseTo(5.4);
    expect(yawOfVector(end[0] - P[0], end[2] - P[2])).toBeCloseTo(125);
  });

  it('measures the floor from the phone when the tracking space has no floor', () => {
    const local = calibrateFromHeading({ anchor: { xr: [0, 1.3, 0], model: P }, deviceYaw: 0, modelYaw: 0, scale: 2, xrFloorY: 1.3 - 1.4 });
    // phone height above the model floor is 1.4 m, i.e. 2.8 units
    expect(local.position([0, 1.3, 0])[1]).toBeCloseTo(P[1] + 2.8);
  });
});

describe('calibration from two known spots', () => {
  it('recovers rotation and scale from the line between them', () => {
    const truth = new XrToModel({ yaw: -63, scale: 1.75, translation: [4, 0.2, 9] });
    const a: Vec3Tuple = [0.3, 0, 0.1], b: Vec3Tuple = [3.1, 0, -4.2];
    const fit = calibrateFromTwoPoints({ a: { xr: a, model: truth.position(a) }, b: { xr: b, model: truth.position(b) }, xrFloorY: 0 });
    expect(fit).not.toBe('too-close');
    const m = fit as XrToModel;
    expect(m.placement.yaw).toBeCloseTo(-63);
    expect(m.placement.scale).toBeCloseTo(1.75);
    close(m.position([2, 0, 2]), truth.position([2, 0, 2]));
  });

  it('refuses points that are too close to give a direction', () => {
    expect(calibrateFromTwoPoints({ a: { xr: [0, 0, 0], model: [0, 0, 0] }, b: { xr: [0.5, 0, 0], model: [1, 0, 0] }, xrFloorY: 0 })).toBe('too-close');
  });

  it('keeps a given scale instead of measuring one', () => {
    const fit = calibrateFromTwoPoints({ a: { xr: [0, 0, 0], model: [0, 0, 0] }, b: { xr: [0, 0, -4], model: [0, 0, -10] }, xrFloorY: 0, scale: 2 }) as XrToModel;
    expect(fit.placement.scale).toBe(2);
    expect(scaleError(2, 2.5)).toBeCloseTo(0.25);
  });

  it('re-anchors at a node without changing rotation or scale', () => {
    const cal = new XrToModel({ yaw: 20, scale: 2, translation: [0, 0, 0] });
    const drifted = cal.anchoredAt([5, 0, -5], [30, 0, -30]);
    expect(drifted.placement.yaw).toBe(20);
    close(drifted.position([5, 0, -5]), [30, 0, -30]);
  });
});

describe('turn-by-turn instructions', () => {
  // an L route in 1 unit = 1 m: 10 m along -Z, then 6 m along -X (a left turn), then back
  const path: Vec3Tuple[] = [[0, 0, 0], [0, 0, -10], [-6, 0, -10], [-6, 0, -16]];

  it('classifies headings', () => {
    expect(manoeuvreOf(5)).toBe('straight');
    expect(manoeuvreOf(40)).toBe('slight-left');
    expect(manoeuvreOf(-90)).toBe('right');
    expect(manoeuvreOf(90)).toBe('left');
    expect(manoeuvreOf(170)).toBe('u-turn');
  });

  it('writes the directions from the waypoints', () => {
    const steps = buildInstructions(path, 1, 'Stage', [{ name: 'Door', position: [0, 0, -10.5] }]);
    expect(steps.map((s) => s.kind)).toEqual(['start', 'left', 'right', 'arrive']);
    expect(steps[0].text).toBe('Walk straight 10 m to Door');
    expect(steps[1].text).toBe('Turn left, then walk 6.0 m to Point 3');
    expect(steps[2].text).toBe('Turn right, then walk 6.0 m to Stage');
    expect(steps[3].text).toBe('Arrive at Stage');
  });

  it('scales distances by units per metre', () => {
    const big = path.map((p) => p.map((v) => v * 4) as Vec3Tuple);
    const steps = buildInstructions(big, 4, 'Stage');
    expect(steps[0].metres).toBeCloseTo(10);
  });

  it('ignores a small bend', () => {
    const bent: Vec3Tuple[] = [[0, 0, 0], [0, 0, -5], [0.5, 0, -10], [0.5, 0, -15]];
    expect(buildInstructions(bent, 1, 'X').map((s) => s.kind)).toEqual(['start', 'arrive']);
  });
});

describe('guidance along the route', () => {
  const path: Vec3Tuple[] = [[0, 0, 0], [0, 0, -10], [-6, 0, -10]];
  const steps = buildInstructions(path, 1, 'Stage');

  it('counts down to the next turn and the destination', () => {
    const g = guidanceAt(path, steps, [0, 0, -4], 1);
    expect(g.next?.kind).toBe('left');
    expect(g.toNext).toBeCloseTo(6);
    expect(g.remaining).toBeCloseTo(12);
    expect(g.headline).toBe('Turn left at Point 2');
    expect(g.arrived).toBe(false);
  });

  it('moves on to the arrival after the corner', () => {
    const g = guidanceAt(path, steps, [-3, 0, -10], 1);
    expect(g.next?.kind).toBe('arrive');
    expect(g.toNext).toBeCloseTo(3);
    expect(g.done).toBeGreaterThan(0.6);
  });

  it('knows when it has arrived and how far off the line the user is', () => {
    expect(guidanceAt(path, steps, [-5.5, 0, -10], 1).arrived).toBe(true);
    expect(guidanceAt(path, steps, [2, 0, -5], 1).off).toBeCloseTo(2);
  });
});

describe('smoothing and tracking quality', () => {
  it('removes jitter while standing still but follows a walk closely', () => {
    const f = new OneEuro();
    let out = 0;
    const jitter = [0.02, -0.02, 0.03, -0.03, 0.02, -0.02];
    jitter.forEach((j, i) => (out = f.filter(j, i / 30)));
    expect(Math.abs(out)).toBeLessThan(0.02);
    // 1.4 m/s for two seconds: the output stays within 15 cm of the truth
    const g = new OneEuro();
    let worst = 0;
    for (let i = 0; i <= 60; i++) {
      const truth = 1.4 * (i / 30);
      worst = Math.max(worst, Math.abs(g.filter(truth, i / 30) - truth));
    }
    expect(worst).toBeLessThan(0.15);
  });

  it('smooths headings across the +-180 seam without spinning', () => {
    const f = new OneEuroAngle();
    f.filter(178, 0);
    const out = f.filter(-178, 0.033);
    expect(Math.abs(wrapDegrees(out - 180))).toBeLessThan(5);
  });

  it('reports guessed positions and impossible jumps instead of trusting them', () => {
    const m = new TrackingMonitor();
    expect(m.update({ t: 0, emulated: false, missing: false, x: 0, z: 0 })).toEqual({ quality: 'good', usable: true });
    expect(m.update({ t: 0.5, emulated: true, missing: false, x: 0, z: 0 })).toEqual({ quality: 'limited', usable: false });
    expect(m.update({ t: 2.5, emulated: true, missing: false, x: 0, z: 0 }).quality).toBe('lost');
    m.reset();
    m.update({ t: 0, emulated: false, missing: false, x: 0, z: 0 });
    expect(m.update({ t: 0.1, emulated: false, missing: false, x: 3, z: 0 }).usable).toBe(false);
    expect(m.jumps).toBe(1);
  });
});

/**
 * The live navigation pipeline end to end, without a browser: a pretend phone in its own
 * tracking space is calibrated onto the real route engine and walked along it.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LiveSession, type LiveHost } from '../src/live/LiveSession';
import type { PoseSample } from '../src/live/poseSource';
import { SimulatedPoseSource } from '../src/live/poseSource';
import { yawOfVector, type XrToModel } from '../src/live/transform';
import { buildNavGrid } from '../src/navigation/navgrid';
import { Navigator } from '../src/navigation/navigator';
import type { Poi } from '../src/navigation/poi';
import { CollisionWorld } from '../src/spatial/collision';
import { parseFloorPlan, planToMesh } from '../src/spatial/plan';
import { DEG, type Vec3Tuple } from '../src/utils/math';

const plan = parseFloorPlan(readFileSync('public/demo/rooms.spatial.json').toString());

function setup(unit = 1) {
  const grid = buildNavGrid(new CollisionWorld(planToMesh(plan), 1));
  const pois: Poi[] = [
    { id: 'door', name: 'Entrance', category: 'Other', level: 0, position: [1, 0, 0.6] },
    { id: 'lab', name: 'Lab', category: 'Other', level: 0, position: [9, 1, 0.6] },
  ];
  let feet: Vec3Tuple = [1, 0, 0.6];
  const views: { eye: Vec3Tuple; yaw: number; pitch: number }[] = [];
  const marks: string[] = [];
  const navigator = new Navigator(
    () => ({ grid, unitsPerMeter: unit, feet, yaw: 0 }),
    (id) => pois.find((p) => p.id === id),
  );
  const host: LiveHost = {
    ready: () => true,
    unitsPerMeter: () => unit,
    pois: () => pois,
    navigator,
    currentFeet: () => feet,
    floorAt: () => null,
    snap: (p) => p,
    setView: (eye, yaw, pitch, f) => {
      feet = f;
      views.push({ eye, yaw, pitch });
    },
    setPerformance: () => {},
    holdLive: () => {},
    currentPose: () => ({ eye: [feet[0], feet[1] + 1.4, feet[2]], yaw: -90 }),
    beginLive: () => marks.push('begin'),
    endLive: () => marks.push('end'),
    overlay: () => null,
    route: {
      setRoute: () => marks.push('route'),
      setProgress: () => {},
      setNextTurn: () => {},
      setUser: () => {},
      clear: () => marks.push('clear'),
    },
    requestFrame: () => {},
  };
  const live = new LiveSession(host);
  const priv = live as unknown as { onSample(s: PoseSample): void; guide(): void; transform: XrToModel | null };
  let t = 0;
  /** Deliver the phone at a tracked position and heading for `seconds`, at 30 frames a second. */
  const feed = (position: Vec3Tuple, yaw: number, seconds = 0.4, extra: Partial<PoseSample> = {}) => {
    for (let i = 0; i < Math.max(1, Math.round(seconds * 30)); i++) {
      t += 1 / 30;
      priv.onSample({ t, position, heading: { yaw, pitch: 0 }, emulated: false, missing: false, ...extra });
    }
    priv.guide();
  };
  return { live, host, views, marks, priv, feed, navigator, grid, pois };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function calibrated(unit = 1) {
  const s = setup(unit);
  await s.live.open('lab');
  s.live.setStart('door');
  s.live.begin('simulated');
  await flush();
  // the phone's own space: somewhere else, turned another way
  const origin: Vec3Tuple = [3.2, 1.4, -2.5];
  s.feed(origin, 25);
  expect(s.live.getSnapshot().canLock).toBe(true);
  s.live.lock();
  return { ...s, origin };
}

describe('live navigation', () => {
  it('plans from the chosen start and says where to face', async () => {
    const s = setup();
    await s.live.open('lab');
    s.live.setStart('door');
    const snap = s.live.getSnapshot();
    expect(snap.error).toBeNull();
    expect(snap.routeMetres).toBeGreaterThan(6);
    expect(snap.instructions[0].kind).toBe('start');
    expect(snap.instructions.at(-1)?.text).toBe('Arrive at Lab');
    // the route leaves the door going roughly east (+x), which is yaw -90
    expect(Math.abs((s.live as unknown as { facingYaw: number }).facingYaw + 90)).toBeLessThan(10);
    s.live.close();
  });

  it('calibrates: the start spot is where the phone stood, facing the way shown', async () => {
    const { live, views, priv, origin } = await calibrated();
    expect(live.getSnapshot().phase).toBe('tracking');
    const last = views.at(-1)!;
    expect(last.eye[0]).toBeCloseTo(1, 1);
    expect(last.eye[2]).toBeCloseTo(0.6, 1);
    expect(Math.abs(last.yaw + 90)).toBeLessThan(10);
    // the inverse maps the model start back onto the phone's start
    const back = priv.transform!.toXr([1, 0, 0.6]);
    expect(back[0]).toBeCloseTo(origin[0], 3);
    expect(back[2]).toBeCloseTo(origin[2], 3);
  });

  it('turns and walks in the twin as the phone does', async () => {
    const { live, views, feed, origin } = await calibrated();
    const before = live.getSnapshot().guidance!.remaining;
    // walk 4 m straight ahead along the phone's heading (yaw 25)
    const f = [-Math.sin(25 * DEG), -Math.cos(25 * DEG)];
    for (let i = 1; i <= 30; i++) feed([origin[0] + f[0] * (4 * i) / 30, 1.4, origin[2] + f[1] * (4 * i) / 30], 25, 0.1);
    feed([origin[0] + f[0] * 4, 1.4, origin[2] + f[1] * 4], 25, 0.6);
    const after = live.getSnapshot().guidance!.remaining;
    expect(before - after).toBeGreaterThan(3.7);
    expect(before - after).toBeLessThan(4.2);
    const eye = views.at(-1)!.eye;
    expect(eye[0]).toBeGreaterThan(4.5);
    expect(eye[0]).toBeLessThan(5.2);
    // turn the phone left by 90 degrees: the twin's view turns left by 90 too
    const p: Vec3Tuple = [origin[0] + f[0] * 4, 1.4, origin[2] + f[1] * 4];
    const yaw0 = views.at(-1)!.yaw;
    feed(p, 25 + 90, 1.5);
    const turned = views.at(-1)!.yaw - yaw0;
    expect(turned).toBeGreaterThan(85);
    expect(turned).toBeLessThan(91);
  });

  it('uses the model scale: the same walk covers more model units when units are small', async () => {
    const { live, views, feed, origin } = await calibrated(4);
    const f = [-Math.sin(25 * DEG), -Math.cos(25 * DEG)];
    feed([origin[0] + f[0] * 2, 1.4, origin[2] + f[1] * 2], 25, 1);
    // 2 m of walking is 8 model units at 4 units per metre
    const eye = views.at(-1)!.eye;
    expect(Math.hypot(eye[0] - 1, eye[2] - 0.6)).toBeGreaterThan(6.5);
    expect(live.getSnapshot().unitsPerMeter).toBe(4);
  });

  it('plans a new route after the user stays off the route, but not after a blip', async () => {
    const { live, feed, host, priv, origin } = await calibrated();
    host.navigator.strayDelay = 0;
    const before = host.navigator.planCount;
    // 3.5 m to the side of the route, in the phone's own space
    const t = priv.transform!;
    const away = t.toXr([1, 0, 4.4]);
    feed([away[0], origin[1], away[2]], 25, 0.5);
    feed([away[0], origin[1], away[2]], 25, 0.5);
    expect(host.navigator.planCount).toBeGreaterThan(before);
    expect(live.getSnapshot().reroutes).toBe(1);
    live.close();
  });

  it('holds the position and says so when tracking degrades', async () => {
    const { live, views, feed, origin } = await calibrated();
    feed(origin, 25, 0.3);
    const held = views.length;
    feed([origin[0] + 5, 1.4, origin[2]], 25, 0.6, { emulated: true });
    expect(live.getSnapshot().quality).toBe('limited');
    expect(views.length).toBe(held);
    feed([origin[0] + 5, 1.4, origin[2]], 25, 2, { emulated: true });
    expect(live.getSnapshot().quality).toBe('lost');
    expect(views.length).toBe(held);
    live.close();
  });

  it('announces arrival at the destination', async () => {
    const { live, feed, priv } = await calibrated();
    const dest = priv.transform!.toXr([8.8, 0, 0.6]);
    // arrive in steps, as a walker would
    for (let i = 1; i <= 20; i++) {
      const t = priv.transform!;
      const p = t.toXr([1 + (7.8 * i) / 20, 0, 0.6]);
      feed([p[0], 1.4, p[2]], 25, 0.2);
    }
    feed([dest[0], 1.4, dest[2]], 25, 1);
    expect(live.getSnapshot().phase).toBe('arrived');
    live.close();
  });

  it('can be recalibrated, restarted and closed, handing the camera back', async () => {
    const { live, marks, feed, origin } = await calibrated();
    live.recalibrate();
    expect(live.getSnapshot().phase).toBe('aligning');
    feed(origin, 120, 0.4);
    live.lock();
    expect(live.getSnapshot().phase).toBe('tracking');
    live.restart();
    expect(live.getSnapshot().phase).toBe('setup');
    live.close();
    expect(live.getSnapshot().phase).toBe('off');
    expect(marks.at(-1)).toBe('end');
  });

  it('re-aims the twin when the user faces along the route and taps Align direction', async () => {
    const { live, views, feed, origin } = await calibrated();
    // the user actually faced 70 degrees off, so the twin is turned wrongly; they face along the route
    feed(origin, 25 + 70, 0.5);
    const wrong = views.at(-1)!.yaw;
    live.alignDirection();
    feed(origin, 25 + 70, 0.6);
    const right = views.at(-1)!.yaw;
    expect(Math.abs(right + 90)).toBeLessThan(15);
    expect(Math.abs(wrong - right)).toBeGreaterThan(40);
    // the position did not move
    expect(views.at(-1)!.eye[0]).toBeCloseTo(1, 0);
  });

  it('carries tracking through a door: pauses while the next space loads, then re-anchors there', async () => {
    const { live, views, feed, origin } = await calibrated();
    live.suspend('Lab');
    expect(live.getSnapshot().phase).toBe('transition');
    const held = views.length;
    feed([origin[0] + 3, 1.4, origin[2] - 2], 25, 0.5);
    expect(views.length).toBe(held);
    // the viewer put the visitor at the new door (here: wherever the fake host says), the phone stands there too
    live.rebase();
    expect(live.getSnapshot().phase).toBe('tracking');
    const eye = views.at(-1)!.eye;
    expect(eye[0]).toBeCloseTo(1, 0);
    // from here the phone's movement moves the twin again
    feed([origin[0] + 3, 1.4, origin[2] - 2], 25, 0.3);
    const before = views.at(-1)!.eye.slice();
    feed([origin[0] + 3 + 1.5, 1.4, origin[2] - 2], 25, 1);
    const after = views.at(-1)!.eye;
    expect(Math.hypot(after[0] - before[0], after[2] - before[2])).toBeGreaterThan(1);
    live.close();
  });

  it('does not announce arrival at a door that only leads on', async () => {
    const { live, feed, priv } = await calibrated();
    live.expectDoor = true;
    const dest = priv.transform!.toXr([8.8, 0, 0.6]);
    for (let i = 1; i <= 20; i++) {
      const p = priv.transform!.toXr([1 + (7.8 * i) / 20, 0, 0.6]);
      feed([p[0], 1.4, p[2]], 25, 0.2);
    }
    feed([dest[0], 1.4, dest[2]], 25, 1);
    expect(live.getSnapshot().phase).toBe('tracking');
    live.close();
  });

  it('moves the position to where the camera says when two matches agree and tracking does not', async () => {
    const { live, host, feed, origin, priv } = await calibrated();
    (host as { snap: (p: Vec3Tuple) => Vec3Tuple | null }).snap = (p) => [p[0], 0, p[2]];
    feed(origin, 25, 0.5);
    const relocalise = (priv as unknown as { relocalise(fix: object, sample: PoseSample): void }).relocalise.bind(live);
    const sample = (x: number, z: number, t: number): PoseSample => ({ t, position: [x, 1.4, z], heading: { yaw: 25, pitch: 0 }, emulated: false, missing: false });
    const f = [-Math.sin(25 * DEG), -Math.cos(25 * DEG)];
    const model = priv.transform!;
    // the camera places the user 2 m east of where tracking has them, and facing the same way
    const a = sample(origin[0], origin[2], 100);
    const here = model.position(a.position);
    const fix1 = { position: [here[0] + 2, 1.4, here[2]], yaw: model.heading(a.heading).yaw, pitch: 0, inliers: 40 };
    relocalise(fix1, a);
    // a second match after walking 1 m forward: the same 2 m offset
    const b = sample(origin[0] + f[0], origin[2] + f[1], 101.5);
    const there = model.position(b.position);
    relocalise({ position: [there[0] + 2, 1.4, there[2]], yaw: model.heading(b.heading).yaw, pitch: 0, inliers: 40 }, b);
    const fixed = priv.transform!.position(b.position);
    expect(fixed[0]).toBeCloseTo(there[0] + 2, 1);
    expect(fixed[2]).toBeCloseTo(there[2], 1);
    expect(live.getSnapshot().message).toMatch(/corrected/);
    live.close();
  });

  it('ignores a single odd match and matches that already agree', async () => {
    const { live, host, feed, origin, priv } = await calibrated();
    (host as { snap: (p: Vec3Tuple) => Vec3Tuple | null }).snap = (p) => [p[0], 0, p[2]];
    feed(origin, 25, 0.5);
    const relocalise = (priv as unknown as { relocalise(fix: object, sample: PoseSample): void }).relocalise.bind(live);
    const a: PoseSample = { t: 100, position: origin, heading: { yaw: 25, pitch: 0 }, emulated: false, missing: false };
    const model = priv.transform!;
    const here = model.position(origin);
    relocalise({ position: [here[0] + 3, 1.4, here[2]], yaw: -65, pitch: 0, inliers: 40 }, a); // one match only
    expect(priv.transform).toBe(model);
    relocalise({ position: [here[0], 1.4, here[2]], yaw: model.heading(a.heading).yaw, pitch: 0, inliers: 40 }, { ...a, t: 105 }); // agrees
    expect(priv.transform).toBe(model);
    live.close();
  });

  it('refuses to calibrate while the phone is looking at the floor', async () => {
    const s = setup();
    await s.live.open('lab');
    s.live.setStart('door');
    s.live.begin('simulated');
    await flush();
    s.priv.onSample({ t: 1, position: [0, 1.4, 0], heading: { yaw: 0, pitch: -80 }, emulated: false, missing: false });
    s.live.lock();
    expect(s.live.getSnapshot().phase).toBe('aligning');
    expect(s.live.getSnapshot().error).toMatch(/upright/);
    s.live.close();
  });

  it('measures scale by walking between two known spots', async () => {
    const { live, feed, origin, priv } = await calibrated();
    // a model that is 25% too small: 5 m of walking corresponds to the model's 4 m-looking route
    const t = priv.transform!;
    const target = live.getSnapshot().instructions[1].at;
    const away = Math.hypot(target[0] - 1, target[2] - 0.6);
    const walk = away * 1.25;
    const f = [-Math.sin(25 * DEG), -Math.cos(25 * DEG)];
    // stand at the next waypoint in the phone's own space (heading unchanged)
    feed([origin[0] + f[0] * walk, 1.4, origin[2] + f[1] * walk], 25, 1);
    void t;
    live.measureScale();
    const check = live.getSnapshot().scaleCheck;
    expect(check).not.toBeNull();
    expect(check!.measured).toBeCloseTo(0.8, 1);
    live.applyMeasuredScale();
    expect(live.getSnapshot().scaleSource).toBe('measured');
    live.close();
  });

  it('exposes a labelled simulation, never real tracking', () => {
    const sim = new SimulatedPoseSource();
    expect(sim.kind).toBe('simulated');
    expect(yawOfVector(0, -1)).toBeCloseTo(0);
  });
});

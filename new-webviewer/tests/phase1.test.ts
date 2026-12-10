import { describe, expect, it } from 'vitest';
import { CameraController } from '../src/camera/CameraController';
import { Spring } from '../src/camera/spring';
import { parsePlyHeader } from '../src/scene/plyHeader';
import { analysePly } from '../src/scene/samplePly';
import { detectRoomBox } from '../src/scene/roomBox';
import { defaultUpAxis, orientationQuat, rotatePoints } from '../src/scene/orientation';

const run = (camera: CameraController, seconds: number, hz = 60) => {
  for (let i = 0; i < Math.round(seconds * hz); i++) camera.update(1 / hz);
};

describe('spring', () => {
  it('is frame-rate independent', () => {
    const at = (hz: number) => {
      const s = new Spring(0);
      s.target = 10;
      for (let i = 0; i < hz / 4; i++) s.update(1 / hz, 0.5);
      return s.value;
    };
    expect(at(240)).toBeCloseTo(at(32), 6);
  });
  it('approaches without overshoot', () => {
    const s = new Spring(0);
    s.target = 1;
    for (let i = 0; i < 300; i++) {
      s.update(1 / 60, 0.3);
      expect(s.value).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(s.value).toBeCloseTo(1, 4);
  });
});

describe('camera', () => {
  const start = { position: [1, 2, 3] as [number, number, number], yaw: 30, pitch: -5, fov: 80 };

  it('look drag turns without moving the eye', () => {
    const c = new CameraController();
    c.jumpTo(start);
    c.rotate(200, 50);
    run(c, 1);
    const pose = c.getPose();
    pose.position.forEach((v, i) => expect(v).toBeCloseTo(start.position[i], 6));
    expect(pose.yaw).not.toBeCloseTo(start.yaw, 1);
  });

  it('clamps pitch', () => {
    const c = new CameraController();
    c.jumpTo(start);
    c.rotate(0, 1e5);
    run(c, 1);
    expect(c.getPose().pitch).toBeLessThanOrEqual(c.config.maxPitch);
  });

  it('switching modes never jumps', () => {
    const c = new CameraController();
    c.jumpTo(start);
    c.setMode('orbit', 4);
    c.getPose().position.forEach((v, i) => expect(v).toBeCloseTo(start.position[i], 6));
    c.rotate(100, 0);
    run(c, 1);
    const before = c.getPose().position;
    c.setMode('look');
    c.getPose().position.forEach((v, i) => expect(v).toBeCloseTo(before[i], 6));
  });

  it('transitions take the short way round and arrive', () => {
    const c = new CameraController();
    c.jumpTo({ ...start, yaw: 350 });
    c.transitionTo({ ...start, yaw: 10 });
    expect(c.getTargetPose().yaw).toBeCloseTo(370, 6);
    run(c, 2);
    expect(c.getPose().yaw).toBeCloseTo(370, 2);
  });
});

const header = (props: string[], count = 1, format = 'binary_little_endian') =>
  `ply\nformat ${format} 1.0\nelement vertex ${count}\n${props.map((p) => `property float ${p}`).join('\n')}\nend_header\n`;
const GAUSSIAN = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
const parse = (text: string, extra = 1000) => parsePlyHeader(new TextEncoder().encode(text), text.length + extra);

describe('PLY validation', () => {
  it('accepts a Gaussian PLY and reads SH degree', () => {
    const rest = Array.from({ length: 45 }, (_, i) => `f_rest_${i}`);
    const info = parse(header([...GAUSSIAN, ...rest]));
    expect(info.shDegree).toBe(3);
    expect(info.splatCount).toBe(1);
  });
  it('rejects point clouds, ascii, truncation, odd SH and missing fields', () => {
    expect(() => parse(header(['x', 'y', 'z']))).toThrow(/point cloud/);
    expect(() => parse(header(GAUSSIAN, 1, 'ascii'))).toThrow(/ascii/);
    expect(() => parse(header(GAUSSIAN, 1000), 10)).toThrow(/truncated/);
    expect(() => parse(header([...GAUSSIAN, 'f_rest_0']))).toThrow(/spherical/);
    expect(() => parse(header(GAUSSIAN.filter((p) => p !== 'rot_3')))).toThrow(/rot_3/);
  });
  it('samples opaque positions', async () => {
    const values = new Float32Array(2 * GAUSSIAN.length);
    values.set([1, 2, 3], 0);
    values[6] = 5; // opaque
    values.set([4, 5, 6], GAUSSIAN.length);
    values[GAUSSIAN.length + 6] = -5; // transparent: skipped
    const result = await analysePly(new Blob([header(GAUSSIAN, 2), values]));
    expect([...result.samples]).toEqual([1, 2, 3]);
  });
});

describe('orientation', () => {
  it('maps each up axis to world +Y', () => {
    const axes = { '-y': [0, -1, 0], '+y': [0, 1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] } as const;
    for (const [up, v] of Object.entries(axes)) {
      const out = rotatePoints(new Float32Array(v), orientationQuat({ up: up as '+z', tiltX: 0, tiltZ: 0 }));
      expect(out[1]).toBeCloseTo(1, 5);
    }
  });
  it('honours the Nerfstudio hint', () => {
    expect(defaultUpAxis('ply', '+z')).toBe('+z');
    expect(defaultUpAxis('ply', null)).toBe('-y');
    expect(defaultUpAxis('spz', null)).toBe('+y');
  });
});

describe('room rectangle', () => {
  it('finds a rotated room and ignores floaters', () => {
    let seed = 11;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const yaw = (25 * Math.PI) / 180;
    const out: number[] = [];
    const add = (u: number, y: number, v: number) =>
      out.push(u * Math.cos(yaw) - v * Math.sin(yaw) + 2, y, u * Math.sin(yaw) + v * Math.cos(yaw) - 1);
    for (let i = 0; i < 3000; i++) {
      const u = r() * 8 - 4, v = r() * 4 - 2, y = r() * 3;
      add(u, 0, v);
      add(u, 3, v);
      add(u, y, r() < 0.5 ? -2 : 2);
      add(r() < 0.5 ? -4 : 4, y, v);
      if (i % 60 === 0) add(r() * 60 - 30, r() * 20 - 8, r() * 60 - 30);
    }
    const box = detectRoomBox(new Float32Array(out))!;
    expect(box.centerX).toBeCloseTo(2, 0);
    expect(box.centerZ).toBeCloseTo(-1, 0);
    expect((box.yaw * 180) / Math.PI).toBeCloseTo(25, 0);
    expect(box.halfX).toBeCloseTo(4, 0);
    expect(box.halfZ).toBeCloseTo(2, 0);
  });
});

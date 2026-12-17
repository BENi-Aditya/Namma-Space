/** The WebXR pose source against a stand-in for the browser's XR API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkSupport, explainSessionError, WebXrPoseSource, type PoseSample } from '../src/live/poseSource';
import { DEG } from '../src/utils/math';

type Listener = () => void;

function fakeXr(options: { floor?: boolean; supported?: boolean; denyWith?: Error } = {}) {
  const requested: { mode: string; init: any }[] = [];
  const spaces: string[] = [];
  const listeners = new Map<string, Listener[]>();
  let frameCallback: ((time: number, frame: unknown) => void) | null = null;
  let pose: unknown = null;
  const session = {
    renderState: { baseLayer: { framebuffer: null } },
    visibilityState: 'visible',
    updateRenderState: vi.fn(),
    requestReferenceSpace: async (type: string) => {
      spaces.push(type);
      if (type === 'local-floor' && options.floor === false) throw new Error('unsupported');
      return { type };
    },
    requestAnimationFrame: (cb: (time: number, frame: unknown) => void) => {
      frameCallback = cb;
      return 1;
    },
    addEventListener: (name: string, cb: Listener) => listeners.set(name, [...(listeners.get(name) ?? []), cb]),
    removeEventListener: (name: string, cb: Listener) => listeners.set(name, (listeners.get(name) ?? []).filter((l) => l !== cb)),
    end: vi.fn(async () => listeners.get('end')?.forEach((l) => l())),
  };
  const xr = {
    isSessionSupported: async (mode: string) => mode === 'immersive-ar' && options.supported !== false,
    requestSession: async (mode: string, init: unknown) => {
      requested.push({ mode, init });
      if (options.denyWith) throw options.denyWith;
      return session;
    },
  };
  const gl = { makeXRCompatible: async () => {}, bindFramebuffer() {}, clearColor() {}, clear() {}, FRAMEBUFFER: 1, COLOR_BUFFER_BIT: 2 };
  vi.stubGlobal('navigator', { xr });
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => gl, width: 0, height: 0 }) });
  vi.stubGlobal('XRWebGLLayer', class {});
  const frame = (time: number, p: unknown) => {
    pose = p;
    frameCallback?.(time, { getViewerPose: () => pose });
  };
  return { requested, spaces, session, frame, fire: (name: string) => listeners.get(name)?.forEach((l) => l()) };
}

// a quaternion turning `degrees` about +Y (turning left, like a camera yaw)
const yawQuat = (degrees: number) => ({ x: 0, y: Math.sin((degrees * DEG) / 2), z: 0, w: Math.cos((degrees * DEG) / 2) });
const viewPose = (x: number, y: number, z: number, yaw: number, emulated = false) => ({
  transform: { position: { x, y, z }, orientation: yawQuat(yaw) },
  emulatedPosition: emulated,
  views: [{ projectionMatrix: Float32Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 / Math.tan(35 * DEG) : i === 5 ? 1 / Math.tan(30 * DEG) : 0)) }],
});

afterEach(() => vi.unstubAllGlobals());

describe('WebXR support', () => {
  it('reports a device that offers immersive AR', async () => {
    fakeXr();
    expect((await checkSupport()).state).toBe('ok');
  });

  it('explains a device without AR, a browser without WebXR and an insecure page', async () => {
    fakeXr({ supported: false });
    expect((await checkSupport()).state).toBe('no-ar');
    vi.stubGlobal('navigator', {});
    expect((await checkSupport()).state).toBe('no-api');
    vi.stubGlobal('window', { isSecureContext: false });
    expect((await checkSupport()).state).toBe('insecure');
  });

  it('turns session errors into advice', () => {
    expect(explainSessionError(new DOMException('x', 'NotAllowedError'))).toMatch(/camera/i);
    expect(explainSessionError(new DOMException('x', 'NotSupportedError'))).toMatch(/Google Play Services for AR/);
    expect(explainSessionError(new DOMException('x', 'InvalidStateError'))).toMatch(/already/);
  });
});

describe('WebXrPoseSource', () => {
  const overlay = {} as HTMLElement;

  it('asks for an immersive AR session with the floor and a DOM overlay', async () => {
    const xr = fakeXr();
    const source = new WebXrPoseSource(overlay);
    await source.start();
    expect(xr.requested[0].mode).toBe('immersive-ar');
    expect(xr.requested[0].init.optionalFeatures).toEqual(expect.arrayContaining(['local-floor']));
    expect(xr.requested[0].init.requiredFeatures).toContain('dom-overlay');
    expect(xr.requested[0].init.domOverlay.root).toBe(overlay);
    expect(xr.spaces).toEqual(['local-floor']);
    expect(source.floorTracked).toBe(true);
  });

  it('requires raw camera permission for hall matching and rejects missing camera bindings', async () => {
    const xr = fakeXr();
    const source = new WebXrPoseSource(overlay, () => {});
    await expect(source.start()).rejects.toThrow('cannot read AR camera frames');
    expect(xr.requested[0].init.requiredFeatures).toContain('camera-access');
  });

  it('falls back to a plain local space when the device has no floor estimate', async () => {
    const xr = fakeXr({ floor: false });
    const source = new WebXrPoseSource(overlay);
    await source.start();
    expect(xr.spaces).toEqual(['local-floor', 'local']);
    expect(source.floorTracked).toBe(false);
  });

  it('turns each frame\'s viewer pose into a sample', async () => {
    const xr = fakeXr();
    const source = new WebXrPoseSource(overlay);
    const samples: PoseSample[] = [];
    source.onSample((s) => samples.push(s));
    await source.start();
    xr.frame(1000, viewPose(1.5, 1.3, -2, 35));
    expect(samples).toHaveLength(1);
    expect(samples[0].position).toEqual([1.5, 1.3, -2]);
    expect(samples[0].heading.yaw).toBeCloseTo(35, 3);
    expect(samples[0].emulated).toBe(false);
    expect(samples[0].fov?.vertical).toBeCloseTo(60, 3);
    expect(samples[0].fov?.horizontal).toBeCloseTo(70, 3);
  });

  it('flags guessed positions and frames with no pose', async () => {
    const xr = fakeXr();
    const source = new WebXrPoseSource(overlay);
    const samples: PoseSample[] = [];
    source.onSample((s) => samples.push(s));
    await source.start();
    xr.frame(1000, viewPose(0, 1.4, 0, 0, true));
    xr.frame(1033, null);
    expect(samples[0].emulated).toBe(true);
    expect(samples[1].missing).toBe(true);
  });

  it('says so when the session is interrupted, and not when the user stops it', async () => {
    const xr = fakeXr();
    const a = new WebXrPoseSource(overlay);
    const ends: { reason: string; message?: string }[] = [];
    a.onEnd((e) => ends.push(e));
    await a.start();
    xr.fire('end');
    expect(ends[0].reason).toBe('interrupted');
    expect(ends[0].message).toMatch(/interrupted/);

    const b = new WebXrPoseSource(overlay);
    b.onEnd((e) => ends.push(e));
    await b.start();
    b.stop();
    await Promise.resolve();
    expect(ends[1].reason).toBe('user');
  });

  it('reports a refused camera as an error the caller can explain', async () => {
    fakeXr({ denyWith: new DOMException('denied', 'NotAllowedError') });
    const source = new WebXrPoseSource(overlay);
    await expect(source.start()).rejects.toThrow();
  });
});

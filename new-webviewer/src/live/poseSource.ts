/// <reference types="webxr" />
/**
 * Where tracked poses come from. Two sources, never confused with each other:
 *
 *  - `WebXrPoseSource` asks the browser for an `immersive-ar` session and reads the real
 *    6DoF pose of the phone with `XRFrame.getViewerPose()` on every frame.
 *  - `SimulatedPoseSource` is for desktop testing. It invents a pose from keys or buttons in
 *    an arbitrary tracking space. Everything downstream treats it like a phone, but it reports
 *    `kind: 'simulated'` so the interface labels it and it is never called live tracking.
 */
import { DEG, type Vec3Tuple } from '../utils/math';
import { headingOf, type Heading } from './transform';

import {hallCamera, type Fix} from './hallCamera';
export interface PoseSample {
  /** Seconds, increasing. */
  t: number;
  /** Tracked position in metres (eye of the device). */
  position: Vec3Tuple;
  heading: Heading;
  /** WebXR's `emulatedPosition`: no real position, only orientation. */
  emulated: boolean;
  /** The frame carried no pose. */
  missing: boolean;
  /** Vertical and horizontal field of view of the device camera, degrees, when known. */
  view?: XRView;
  fov?: { vertical: number; horizontal: number };
}

export type SourceEnd = { reason: 'user' | 'interrupted' | 'error'; message?: string };

export interface PoseSource {
  readonly kind: 'webxr' | 'simulated';
  /** The tracking space has a real floor at y = 0 (`local-floor`). */
  readonly floorTracked: boolean;
  start(): Promise<void>;
  stop(): void;
  /** Called for every frame. Returns an unsubscribe function. */
  onSample(callback: (sample: PoseSample) => void): () => void;
  onEnd(callback: (end: SourceEnd) => void): () => void;
}

// ---- support ---------------------------------------------------------------------------

export type SupportState = 'checking' | 'ok' | 'insecure' | 'no-api' | 'no-ar' | 'error';

export interface Support {
  state: SupportState;
  message: string;
}

/** Whether this browser can start a real AR tracking session. Starting needs a user gesture. */
export async function checkSupport(): Promise<Support> {
  if (typeof window === 'undefined' || !window.isSecureContext) return { state: 'insecure', message: 'Live navigation needs a secure (HTTPS) page.' };
  const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
  if (!xr) {
    const apple = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent ?? '');
    return {
      state: 'no-api',
      message: apple
        ? 'iPhones and iPads cannot do AR tracking in any browser (Chrome on iPhone uses Safari\u2019s engine). Open this page in Google Chrome on an Android phone that supports ARCore.'
        : 'This browser has no WebXR. Open this page in Google Chrome on an Android phone that supports ARCore.',
    };
  }
  try {
    if (!(await xr.isSessionSupported('immersive-ar'))) {
      return {
        state: 'no-ar',
        message: 'This device cannot start an AR session. It needs a phone supported by Google Play Services for AR (ARCore), with that app installed and up to date.',
      };
    }
    return { state: 'ok', message: 'AR tracking is available on this device.' };
  } catch (err) {
    return { state: 'error', message: `Could not check AR support: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Plain-language reasons for the errors `requestSession` throws. */
export function explainSessionError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  const text = err instanceof Error ? err.message : String(err);
  if (name === 'NotAllowedError' || /permission|denied/i.test(text)) {
    return 'Camera access was refused. Allow the camera for this site (Chrome menu, Site settings) and try again: AR tracking cannot work without it.';
  }
  if (name === 'NotSupportedError' || /not supported|unavailable/i.test(text)) {
    return 'AR is not available. On Android, install or update “Google Play Services for AR” from the Play Store and try again.';
  }
  if (name === 'SecurityError') return 'The browser refused AR here. The page must be opened over HTTPS and be in the foreground.';
  if (name === 'InvalidStateError') return 'Another AR session is already running. Close it and try again.';
  return `The AR session could not start. ${text}`;
}

// ---- WebXR -----------------------------------------------------------------------------

export class WebXrPoseSource implements PoseSource {
  readonly kind = 'webxr' as const;
  floorTracked = true;
  private session: XRSession | null = null;
  private space: XRReferenceSpace | XRBoundedReferenceSpace | null = null;
  private gl: WebGLRenderingContext | null = null;
  private samples = new Set<(s: PoseSample) => void>();
  private ends = new Set<(e: SourceEnd) => void>();
  private ending: SourceEnd['reason'] | null = null;
  private firstFrame = 0;

  /**
   * @param overlay element shown over the camera view during the session (the page is hidden
   *   otherwise). It must contain everything the user needs to see.
   */
  private scanner?: ReturnType<typeof hallCamera>;
  finishScan() { this.scanner?.stop(); this.scanner=undefined; }
  /** Seconds between camera checks (0: as fast as they finish). Slower while walking, to spare the battery. */
  scanGap = 0;
  private lastScan = -Infinity;
  constructor(private overlay: HTMLElement, private locate?: (fix:Fix|null,sample:PoseSample)=>void, private failure?:()=>void, private model?: string) {}

  async start() {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    if (!xr) throw new Error('This browser has no WebXR.');
    const init: XRSessionInit & { domOverlay?: { root: Element } } = {
      requiredFeatures: this.locate ? ['dom-overlay','camera-access'] : ['dom-overlay'],
      optionalFeatures: ['local-floor'],
      domOverlay: { root: this.overlay },
    };
    const session = await xr.requestSession('immersive-ar', init);
    this.session = session;
    this.ending = null;

    // A session needs a render layer, but the picture is drawn by the page itself into the
    // overlay, so this one stays empty and transparent.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const gl = canvas.getContext('webgl', { alpha: true, xrCompatible: true }) as WebGLRenderingContext | null;
    if (!gl) {
      await session.end().catch(() => {});
      throw new Error('WebGL is unavailable, so an AR session cannot be created.');
    }
    this.gl = gl;
    try {
      await (gl as WebGLRenderingContext & { makeXRCompatible?: () => Promise<void> }).makeXRCompatible?.();
      session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl, { alpha: true }) });
      try {
        this.space = await session.requestReferenceSpace('local-floor');
        this.floorTracked = true;
      } catch {
        // no floor estimate on this device: the start height is assumed instead
        this.space = await session.requestReferenceSpace('local');
        this.floorTracked = false;
      }
    } catch (err) {
      await session.end().catch(() => {});
      throw err;
    }

    if(this.locate) {
      try {this.scanner=hallCamera(session,gl,this.locate,this.failure!,this.model);}
      catch {await session.end().catch(()=>{});throw Error('This device cannot read AR camera frames.');}
    }
    session.addEventListener('end', this.sessionEnded);
    session.addEventListener('visibilitychange', this.onVisibility);
    this.firstFrame = 0;
    session.requestAnimationFrame(this.frame);
  }

  private onVisibility = () => {
    // a system dialog or the app switcher is in front: poses stop being valid until it returns
    if (this.session?.visibilityState === 'hidden') this.emit({ t: performance.now() / 1000, position: [0, 0, 0], heading: { yaw: 0, pitch: 0 }, emulated: false, missing: true });
  };

  private sessionEnded = () => {
    const reason = this.ending ?? 'interrupted';
    this.session?.removeEventListener('end', this.sessionEnded);
    this.session?.removeEventListener('visibilitychange', this.onVisibility);
    this.session = null;
    this.space = null;
    this.finishScan();
    this.gl = null;
    this.ends.forEach((cb) =>
      cb(reason === 'user' ? { reason } : { reason, message: 'The AR session was interrupted (another app, a call or the screen turning off). Start it again to continue.' }),
    );
  };

  private emit(sample: PoseSample) {
    if(sample.view && !this.ending && sample.t-this.lastScan>=this.scanGap){
      this.lastScan=sample.t;
      this.scanner?.capture(sample);
    }
    this.samples.forEach((cb) => cb(sample));
  }

  private frame = (time: number, frame: XRFrame) => {
    const session = this.session;
    if (!session) return;
    session.requestAnimationFrame(this.frame);
    // keep the unused layer clear so nothing but the camera feed and the page shows through
    const gl = this.gl;
    if (gl) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, session.renderState.baseLayer?.framebuffer ?? null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    if (!this.firstFrame) this.firstFrame = time;
    const t = time / 1000;
    const pose = this.space ? frame.getViewerPose(this.space) : null;
    if (!pose) {
      this.emit({ t, position: [0, 0, 0], heading: { yaw: 0, pitch: 0 }, emulated: false, missing: true });
      return;
    }
    const { position: p, orientation: q } = pose.transform;
    const view = pose.views[0];
    let fov: PoseSample['fov'];
    if (view) {
      const m = view.projectionMatrix;
      fov = { vertical: (2 * Math.atan(1 / m[5])) / DEG, horizontal: (2 * Math.atan(1 / m[0])) / DEG };
    }
    this.emit({
      t,
      position: [p.x, p.y, p.z],
      heading: headingOf(q),
      emulated: pose.emulatedPosition,
      missing: false,
      view,
      fov,
    });
  };

  stop() {
    const session = this.session;
    if (!session) return;
    this.ending = 'user';
    void session.end().catch(() => {});
  }

  onSample(callback: (sample: PoseSample) => void) {
    this.samples.add(callback);
    return () => void this.samples.delete(callback);
  }

  onEnd(callback: (end: SourceEnd) => void) {
    this.ends.add(callback);
    return () => void this.ends.delete(callback);
  }
}

// ---- simulation ------------------------------------------------------------------------

export interface SimulatedControls {
  /** -1..1 */
  forward: number;
  turn: number;
  strafe: number;
}

/**
 * Desktop stand-in for the phone. Its tracking space deliberately starts somewhere odd (an
 * offset and a turned heading) so that calibration really has to work, as on a phone.
 */
export class SimulatedPoseSource implements PoseSource {
  readonly kind = 'simulated' as const;
  readonly floorTracked = true;
  /** Metres per second. */
  speed = 1.3;
  /** Degrees per second. */
  turnRate = 70;
  controls: SimulatedControls = { forward: 0, turn: 0, strafe: 0 };
  /** Test hook: pretend tracking is degraded. */
  emulated = false;
  missing = false;
  private pos: Vec3Tuple = [2.4, 1.4, -1.1];
  private yaw = 140;
  private pitch = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private last = 0;
  private samples = new Set<(s: PoseSample) => void>();
  private ends = new Set<(e: SourceEnd) => void>();
  private detach: (() => void) | null = null;

  async start() {
    this.last = performance.now();
    const keys = new Set<string>();
    const update = () => {
      const down = (k: string) => (keys.has(k) ? 1 : 0);
      this.controls = {
        forward: down('w') + down('arrowup') - down('s') - down('arrowdown'),
        strafe: down('d') - down('a'),
        turn: down('q') + down('arrowleft') - down('e') - down('arrowright'),
      };
    };
    const onKey = (e: KeyboardEvent, on: boolean) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
      const key = e.key.toLowerCase();
      if (!['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) return;
      if (on) keys.add(key);
      else keys.delete(key);
      update();
      e.preventDefault();
    };
    const down = (e: KeyboardEvent) => onKey(e, true);
    const up = (e: KeyboardEvent) => onKey(e, false);
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', down);
      window.addEventListener('keyup', up);
      this.detach = () => {
        window.removeEventListener('keydown', down);
        window.removeEventListener('keyup', up);
      };
    }
    // stepped by hand when there is no window (tests)
    if (typeof window !== 'undefined') this.timer = window.setInterval(() => this.step(), 1000 / 30);
  }

  /** Advance the simulation (also called directly by tests). */
  step(dt = Math.min((performance.now() - this.last) / 1000, 0.1)) {
    this.last = performance.now();
    const { forward, strafe, turn } = this.controls;
    this.yaw += turn * this.turnRate * dt;
    const fx = -Math.sin(this.yaw * DEG), fz = -Math.cos(this.yaw * DEG);
    const rx = Math.cos(this.yaw * DEG), rz = -Math.sin(this.yaw * DEG);
    this.pos = [this.pos[0] + (fx * forward + rx * strafe) * this.speed * dt, this.pos[1], this.pos[2] + (fz * forward + rz * strafe) * this.speed * dt];

    this.samples.forEach((cb) =>
      cb({ t: this.last / 1000, position: [...this.pos], heading: { yaw: this.yaw, pitch: this.pitch }, emulated: this.emulated, missing: this.missing, fov: { vertical: 60, horizontal: 90 } }),
    );
  }

  /** Test hook: teleport the simulated phone in its own tracking space. */
  place(position: Vec3Tuple, yaw: number) {
    this.pos = [...position];
    this.yaw = yaw;
  }

  stop() {
    clearInterval(this.timer);
    this.detach?.();
    this.detach = null;
    this.controls = { forward: 0, turn: 0, strafe: 0 };
    this.ends.forEach((cb) => cb({ reason: 'user' }));
  }

  onSample(callback: (sample: PoseSample) => void) {
    this.samples.add(callback);
    return () => void this.samples.delete(callback);
  }

  onEnd(callback: (end: SourceEnd) => void) {
    this.ends.add(callback);
    return () => void this.ends.delete(callback);
  }
}

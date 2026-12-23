/**
 * Live 3D Navigation: ties a pose source (the phone's WebXR tracking, or the labelled desktop
 * simulation) to the viewer. It owns the calibration, turns each tracked pose into a place in
 * the digital twin, and keeps guidance (route, directions, off-route) in step with it.
 *
 * Framework-free. React reads `getSnapshot()` and re-renders a few times a second at most; the
 * per-frame work (transform, smoothing, camera, marker) never touches React.
 */
import {drawGuide} from './cameraGuide';
import type {Fix} from './hallCamera';
import {wrapDegrees} from './transform';
import type { Poi } from '../navigation/poi';
import type { NavigationState, Navigator } from '../navigation/navigator';
import type { Vec3Tuple } from '../utils/math';
import { OneEuro, OneEuroAngle, TrackingMonitor, type TrackingQuality } from './filter';
import { buildInstructions, guidanceAt, type Guidance, type Instruction } from './instructions';
import { checkSupport, explainSessionError, SimulatedPoseSource, WebXrPoseSource, type PoseSample, type PoseSource, type Support } from './poseSource';
import { calibrateFromHeading, calibrateFromTwoPoints, scaleError, yawOfVector, type XrToModel } from './transform';

/** What the live session needs from the viewer. */
export interface LiveHost {
  ready(): boolean;
  unitsPerMeter(): number;
  pois(): Poi[];
  navigator: Pick<Navigator, 'choose' | 'start' | 'stop' | 'update' | 'refresh' | 'get' | 'subscribe' | 'plannedPath' | 'planCount' | 'offRoute' | 'strayDelay' | 'onReroute'>;
  /** The visitor's floor position now. */
  currentFeet(): Vec3Tuple;
  /** The walkable floor at a point, or null. */
  floorAt(point: Vec3Tuple): Vec3Tuple | null;
  /** The nearest spot a person can stand, within a few metres of a point, or null. */
  snap(point: Vec3Tuple): Vec3Tuple | null;
  /** Put the viewer's camera at an eye pose; `feet` is where guidance counts the visitor to be. */
  setView(eye: Vec3Tuple, yaw: number, pitch: number, feet: Vec3Tuple, fov?: number): void;
  /** Keep live tracking alive while another space is loaded (a scene reset must not end it). */
  holdLive(on: boolean): void;
  /** The camera's eye pose now: where the viewer put the visitor (after entering a space). */
  currentPose(): { eye: Vec3Tuple; yaw: number };
  /** Lighter drawing while a phone is tracking, so frames keep up with the movement. */
  setPerformance(on: boolean): void;
  /** Free the camera from the mouse, keys and collision while live; and give it back. */
  beginLive(): void;
  endLive(): void;
  /** Element shown over the camera view in an AR session. */
  hall?(): boolean;
  /** The model whose landmark map matches the camera, when there is one. */
  landmarkModel?(): string | null;
  overlay(): HTMLElement | null;
  route: {
    setRoute(path: Vec3Tuple[], unitsPerMeter: number): void;
    setProgress(segment: number, feet: Vec3Tuple): void;
    setNextTurn(point: Vec3Tuple | null): void;
    setUser(feet: Vec3Tuple | null, yaw: number): void;
    clear(): void;
  };
  requestFrame(): void;
}

export type LivePhase = 'off' | 'setup' | 'starting' | 'aligning' | 'tracking' | 'arrived' | 'transition';

export interface ScaleCheck {
  measured: number;
  model: number;
  /** Fraction the model's scale is off by. */
  error: number;
}

export interface LiveSnapshot {
  phase: LivePhase;
  mode: 'webxr' | 'simulated' | null;
  support: Support;
  startId: string | 'here' | 'map';
  startName: string;
  /** Where the user starts (floor point), the way they must face, and the planned route, for the map. */
  start: Vec3Tuple | null;
  facingYaw: number;
  path: Vec3Tuple[];
  destinationId: string | null;
  destinationName: string;
  error: string | null;
  /** Something the user should know, not an error ("Route updated"). */
  message: string | null;
  quality: TrackingQuality;
  /** Aligning: the phone is ready to be used as the starting point. */
  canLock: boolean;
  /** Where the user must face to calibrate, as a short description. */
  facing: string;
  routeMetres: number;
  /** Model units per metre in use, and where it came from. */
  unitsPerMeter: number;
  scaleSource: 'model' | 'measured';
  scaleCheck: ScaleCheck | null;
  instructions: Instruction[];
  guidance: Guidance | null;
  /** Off the route and a new one will be planned if the user stays. */
  straying: boolean;
  reroutes: number;
  floorTracked: boolean;
  /** A building: the destination and the doors come from the building's journey. */
  campus: boolean;
  /** Where the user is going next in a building (a door or the destination), for the interface. */
  entering: string;
}

const NO_SUPPORT: Support = { state: 'checking', message: 'Checking this device…' };
/** A hand-held phone is about this high when no floor is tracked. Metres. */
const ASSUMED_HEIGHT = 1.4;
/** Tolerance of the tracked path, metres: wider than the walking viewer's. */
const LIVE_OFF_ROUTE = 2;
/** How long the user must stay off the route before it is replanned. */
const LIVE_STRAY_MS = 4000;
/** Seconds between camera checks once walking. */
const RESCAN_SECONDS = 1.5;
const GUIDE_MS = 100;
/** How long the camera looks for the phone's position before offering the map. */
const SCAN_SECONDS = 25;
/** How far ahead of the start the user is asked to face. Metres. */
const FACE_AHEAD = 2.5;

const INITIAL: LiveSnapshot = {
  phase: 'off',
  mode: null,
  support: NO_SUPPORT,
  startId: 'map',
  startName: 'Your chosen spot',
  start: null,
  facingYaw: 0,
  path: [],
  destinationId: null,
  destinationName: '',
  error: null,
  message: null,
  quality: 'good',
  canLock: false,
  facing: '',
  routeMetres: 0,
  unitsPerMeter: 1,
  scaleSource: 'model',
  scaleCheck: null,
  instructions: [],
  guidance: null,
  straying: false,
  reroutes: 0,
  floorTracked: true,
  campus: false,
  entering: '',
};

export class LiveSession {
  private snapshot = INITIAL;
  private listeners = new Set<() => void>();
  private guideCanvas: HTMLCanvasElement | null = null;
  private previousFix: {fix:Fix; sample:PoseSample} | null = null;
  private scanTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * The camera could not tell where the phone is (a bare wall, poor light, or a phone that will not
   * share its camera): end the scan and let the user mark their spot on the map, which always works.
   */
  fallbackToMap(reason: string) {
    if (!this.source) return;
    this.noCamera = true;
    this.hasStart = false;
    this.restart();
    this.set({ message: `${reason} Tap the map where you are standing.` });
  }

  /** This phone cannot read the AR camera, so positions are chosen on the map instead. */
  private noCamera = false;
  get automatic(){return !this.campus && !this.noCamera && !!this.host.hall?.();}

  private pendingFix: {fix:Fix; sample:PoseSample} | null = null;
  private lastCorrection = -Infinity;

  /**
   * While walking, the camera keeps matching the room. When two matches agree with each other but not
   * with where the phone's own tracking puts the user, the tracking is moved to where the camera says.
   */
  private relocalise(fix:Fix|null,sample:PoseSample){
    const t=this.transform;
    if(!t || !fix || !this.source || sample.t-this.lastCorrection<3)return;
    const unit=t.scale;
    const spot=this.host.snap(fix.position);
    const inliers=(fix as Fix&{inliers?:number}).inliers??0;
    if(!spot || inliers<18 || Math.abs(fix.pitch-sample.heading.pitch)>10 ||
       fix.position[1]-spot[1]<.55*unit || fix.position[1]-spot[1]>2.3*unit)return;
    const here=t.position(sample.position);
    const off=Math.hypot(fix.position[0]-here[0],fix.position[2]-here[2])/unit;
    const turn=Math.abs(wrapDegrees(t.heading(sample.heading).yaw-fix.yaw));
    if(off<.4 && turn<6){this.pendingFix=null;return;}   // tracking agrees with the camera
    if(off>10){this.pendingFix=null;return;}
    const prev=this.pendingFix;
    this.pendingFix={fix,sample};
    if(!prev || sample.t-prev.sample.t>12 || sample.t<=prev.sample.t)return;
    // the earlier match, carried forward by the phone's own movement, must land on this one
    const carried=calibrateFromHeading({anchor:{xr:prev.sample.position,model:prev.fix.position},
      deviceYaw:prev.sample.heading.yaw,modelYaw:prev.fix.yaw,scale:unit,xrFloorY:prev.sample.position[1]});
    const p=carried.position(sample.position);
    if(Math.hypot(p[0]-fix.position[0],p[2]-fix.position[2])>.5*unit ||
       Math.abs(wrapDegrees(carried.heading(sample.heading).yaw-fix.yaw))>7)return;
    this.transform=calibrateFromHeading({anchor:{xr:sample.position,model:spot},deviceYaw:sample.heading.yaw,
      modelYaw:fix.yaw,scale:unit,xrFloorY:this.xrFloorY});
    this.resetFilters();
    this.pendingFix=null;
    this.lastCorrection=sample.t;
    this.flash('Position corrected from the camera.');
  }

  private locate(fix:Fix|null,sample:PoseSample){
    if(this.snapshot.phase==='tracking'){this.relocalise(fix,sample);return;}
    if(this.snapshot.phase!=='aligning' || !(this.source instanceof WebXrPoseSource))return;
    const unit=this.host.unitsPerMeter();
    const spot=fix && this.host.snap(fix.position);
    const previous=this.previousFix;
    this.previousFix=null;
    if(!fix || !spot || !this.snapshot.canLock || Math.abs(fix.pitch-sample.heading.pitch)>10 ||
       Math.hypot(spot[0]-fix.position[0],spot[2]-fix.position[2])>.55*unit ||
       fix.position[1]-spot[1]<.55*unit || fix.position[1]-spot[1]>2.3*unit){
      this.set({message:'Looking for a match. Slowly point at distinctive signs, doors or the stage.'});
      return;
    }
    this.previousFix={fix,sample};
    if(!previous || sample.t-previous.sample.t>20 || sample.t<=previous.sample.t){
      this.set({message:'Checking your position. Hold the phone steady.'});
      return;
    }
    const predicted=calibrateFromHeading({anchor:{xr:previous.sample.position,model:previous.fix.position},
      deviceYaw:previous.sample.heading.yaw,modelYaw:previous.fix.yaw,scale:unit,xrFloorY:previous.sample.position[1]});
    const p=predicted.position(sample.position);
    if(Math.hypot(p[0]-fix.position[0],p[2]-fix.position[2])>.45*unit ||
       Math.abs(wrapDegrees(predicted.heading(sample.heading).yaw-fix.yaw))>6)return;
    this.startFeet=spot;
    this.hasStart=true;
    this.facingOverride=fix.yaw;
    this.preview();
    if(this.snapshot.error){this.hasStart=false;return;}
    this.lock(sample);
    // keep looking while walking: the camera corrects drift and a start that was a little off
    this.source.scanGap = RESCAN_SECONDS;
  }

  private source: PoseSource | null = null;
  private detach: (() => void)[] = [];
  private transform: XrToModel | null = null;
  private anchor: { xr: Vec3Tuple; model: Vec3Tuple } | null = null;
  private xrFloorY = 0;
  private phoneHeight = ASSUMED_HEIGHT;
  private latest: PoseSample | null = null;
  private fx = new OneEuro(1.5, 1.2);
  private fz = new OneEuro(1.5, 1.2);
  private fy = new OneEuro(1, 0.2);
  private fyaw = new OneEuroAngle(4, 0.15);
  private fpitch = new OneEuro(3, 0.3);
  private monitor = new TrackingMonitor();
  private jumps = 0;
  private feet: Vec3Tuple | null = null;
  private startFeet: Vec3Tuple = [0, 0, 0];
  private hasStart = false;
  /** In a building the journey owns the destination, and doors hand over to the next space. */
  campus = false;
  /** The current leg ends at a door, not at the destination: reaching it is not arriving. */
  expectDoor = false;
  /** A facing the user set on the map; otherwise the way the route leaves the start. */
  private facingOverride: number | null = null;
  private floorY: number | null = null;
  private facingYaw = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private planCount = -1;
  private path: Vec3Tuple[] = [];
  private lastKey = '';
  private stopping = false;

  constructor(private host: LiveHost) {}

  // ---- React bridge ---------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  private set(patch: Partial<LiveSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  private flashTimer: ReturnType<typeof setTimeout> | undefined;

  /** A notice that fades after a few seconds. */
  private flash(message: string, error = false) {
    globalThis.clearTimeout(this.flashTimer);
    this.set(error ? { error: message, message: null } : { message, error: null });
    this.flashTimer = globalThis.setTimeout(() => this.set(error ? { error: null } : { message: null }), 6000);
  }

  get active() {
    return this.snapshot.phase !== 'off';
  }

  // ---- setup ----------------------------------------------------------------

  /** Open the setup step: choose where you are and where you are going. */
  async open(destinationId?: string | null) {
    if (this.active || !this.host.ready()) return;
    this.host.beginLive();
    const unit = this.host.unitsPerMeter();
    this.set({ ...INITIAL, phase: 'setup', unitsPerMeter: unit, support: NO_SUPPORT, campus: this.campus });
    this.startFeet = this.host.currentFeet();
    this.hasStart = false;
    const dest = destinationId ?? this.host.navigator.get().destination;
    if (dest) this.setDestination(dest);
    const support = await checkSupport();
    if (this.snapshot.phase !== 'off') this.set({ support });
  }

  setStart(id: string | 'here') {
    if (this.snapshot.phase !== 'setup') return;
    const poi = id === 'here' ? null : this.host.pois().find((p) => p.id === id);
    if (id !== 'here' && !poi) return;
    const at = poi ? (poi.destination?.position ?? poi.position) : this.host.currentFeet();
    const spot = this.host.snap(at);
    if (!spot) {
      this.set({ startId: id, startName: poi ? poi.name : 'Where I am now', error: 'That place is not on the walkable floor. Tap the map where you are standing instead.' });
      return;
    }
    this.startFeet = spot;
    this.hasStart = true;
    this.facingOverride = null;
    this.set({ startId: id, startName: poi ? poi.name : 'Where I am now', start: spot, error: null });
    this.preview();
  }

  /** The user turned the facing arrow on the map to the way they really face. */
  setFacing(yaw: number) {
    if (this.snapshot.phase !== 'setup' || !this.hasStart) return;
    this.facingOverride = yaw;
    this.preview();
  }

  /** The user tapped the map where they are standing. */
  setStartAt(point: Vec3Tuple) {
    if (this.snapshot.phase !== 'setup') return;
    const spot = this.host.snap(point);
    if (!spot) {
      this.set({ error: 'Tap the grey walkable floor on the map, where you are standing.' });
      return;
    }
    this.startFeet = spot;
    this.hasStart = true;
    this.facingOverride = null;
    this.set({ startId: 'map', startName: 'Your chosen spot', start: spot, error: null });
    this.preview();
  }

  setDestination(id: string) {
    if (this.snapshot.phase !== 'setup') return;
    const poi = this.host.pois().find((p) => p.id === id);
    if (!poi) return;
    this.set({ destinationId: id, destinationName: poi.name, error: null });
    this.host.navigator.choose(id);
    this.preview();
  }

  /** Show the twin from the start spot, looking along the first leg of the route. */
  private preview() {
    const { destinationId } = this.snapshot;
    if (!destinationId || !this.hasStart) return;
    const unit = this.host.unitsPerMeter();
    const nav = this.host.navigator;
    nav.offRoute = 0.6;
    nav.strayDelay = 0;
    // first plan from the start spot, facing wherever (only the first leg matters here)
    this.host.setView([this.startFeet[0], this.startFeet[1] + 1.4 * unit, this.startFeet[2]], 0, 0, this.startFeet);
    nav.refresh();
    const state = nav.get();
    const path = nav.plannedPath;
    if (state.status === 'failed' || path.length < 2) {
      this.host.route.clear();
      this.set({ error: state.message ?? 'No route from there to that destination.', routeMetres: 0, instructions: [], facing: '', path: [] });
      return;
    }
    this.path = path;
    this.planCount = nav.planCount;
    // the way to face: along the route, a few metres ahead
    let left = FACE_AHEAD * unit;
    let aim = path[path.length - 1];
    for (let i = 0; i + 1 < path.length; i++) {
      const len = Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][2] - path[i][2]);
      if (len >= left) {
        const t = left / len;
        aim = [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1], path[i][2] + (path[i + 1][2] - path[i][2]) * t];
        break;
      }
      left -= len;
    }
    this.facingYaw = this.facingOverride ?? yawOfVector(aim[0] - path[0][0], aim[2] - path[0][2]);
    const steps = this.instructionsFor(path);
    const first = steps[1];
    this.host.setView([this.startFeet[0], this.startFeet[1] + 1.4 * unit, this.startFeet[2]], this.facingYaw, 0, this.startFeet);
    this.host.route.setRoute(path, unit);
    this.host.route.setProgress(0, this.startFeet);
    this.host.route.setUser(this.startFeet, this.facingYaw);
    this.host.route.setNextTurn(first?.at ?? null);
    this.host.requestFrame();
    const metres = state.metres;
    this.set({
      error: null,
      path,
      facingYaw: this.facingYaw,
      routeMetres: metres,
      instructions: steps,
      facing: this.facingOverride !== null ? 'the way the arrow on the map points' : first ? `towards ${first.label}, the first waypoint on the route` : `towards ${this.snapshot.destinationName}`,
    });
  }

  private instructionsFor(path: Vec3Tuple[]): Instruction[] {
    const landmarks = this.host.pois().map((p) => ({ name: p.name, position: p.position }));
    return buildInstructions(path, this.host.unitsPerMeter(), this.snapshot.destinationName, landmarks);
  }

  // ---- starting -------------------------------------------------------------

  /**
   * Start tracking. Call straight from a tap: browsers only allow an AR session from a user
   * gesture, so nothing may be awaited before this.
   */
  begin(mode: 'webxr' | 'simulated') {
    const s = this.snapshot;
    if (s.phase !== 'setup' || !s.destinationId || (!this.hasStart && !this.automatic)) return;
    if (s.error && !this.automatic) return;
    const overlay = mode==='webxr' ? this.host.overlay()?.querySelector<HTMLElement>('.ns-live-overlay') : null;
    this.guideCanvas=overlay?.querySelector<HTMLCanvasElement>('.ns-ar-guide')??null;
    if (mode === 'webxr' && (!overlay || s.support.state !== 'ok')) {
      this.set({ error: s.support.message });
      return;
    }
    const source = mode === 'webxr' ? new WebXrPoseSource(overlay!,this.automatic ? (fix,sample)=>this.locate(fix,sample) : undefined,()=>{
      this.restart();
      this.set({error:'Camera matching failed. Check AR camera permissions and reload the page.'});
    }, this.host.landmarkModel?.() ?? undefined) : new SimulatedPoseSource();
    this.source = source;
    this.stopping = false;
    this.set({ phase: 'starting', mode, error: null, message: null, quality: 'limited', canLock: false });
    if (mode === 'webxr') this.host.setPerformance(true);
    this.detach = [source.onSample((sample) => this.onSample(sample)), source.onEnd((end) => this.onEnd(end))];
    source.start().then(
      () => {
        if (this.source !== source) return;
        this.monitor.reset();
        this.set({ phase: 'aligning', floorTracked: source.floorTracked, message: null });
        if (this.automatic && mode === 'webxr') this.scanTimer = globalThis.setTimeout(() => this.snapshot.phase === 'aligning' && this.fallbackToMap('The camera could not recognise this spot.'), SCAN_SECONDS * 1000);
        this.timer = globalThis.setInterval(() => this.guide(), GUIDE_MS);
      },
      (err) => {
        if (this.source !== source) return;
        this.cleanupSource();
        // a phone that will not hand over the camera image can still navigate: the user marks their spot
        const noCamera = this.automatic && mode === 'webxr' && (err instanceof DOMException ? err.name === 'NotSupportedError' : /camera/i.test(String((err as Error)?.message)));
        if (noCamera) {
          this.noCamera = true;
          this.hasStart = false;
          this.set({ phase: 'setup', mode: null, error: null, message: 'This phone does not let the page read the AR camera, so it cannot find you by itself. Tap the map where you are standing.' });
          return;
        }
        this.set({ phase: 'setup', mode: null, error: mode === 'webxr' ? explainSessionError(err) : String(err instanceof Error ? err.message : err) });
      },
    );
  }

  /** The simulation, exposed so the interface and tests can drive it. */
  get simulation(): SimulatedPoseSource | null {
    return this.source instanceof SimulatedPoseSource ? this.source : null;
  }

  private cleanupSource() {
    globalThis.clearTimeout(this.scanTimer);
    this.guideCanvas = null;
    this.host.setPerformance(false);
    this.detach.forEach((d) => d());
    this.detach = [];
    globalThis.clearInterval(this.timer);
    this.timer = undefined;
    if(this.source instanceof WebXrPoseSource)this.source.finishScan();
    this.source = null;
    this.guideCanvas=null;
    this.previousFix=null;
    if(this.automatic){this.hasStart=false;this.facingOverride=null;}
  }

  // ---- calibration ----------------------------------------------------------

  /**
   * The user stands on the start spot facing the way shown: take that pose as the anchor between
   * the phone's space and the twin's.
   */
  lock(sample = this.latest) {
    const s = this.snapshot;
    if (s.phase !== 'aligning' || !this.source) return;
    if (!sample || sample.missing || sample.emulated) {
      this.set({ error: 'Tracking is not ready yet. Move the phone slowly and look at textured surfaces, then try again.' });
      return;
    }
    if (Math.abs(sample.heading.pitch) > 60) {
      this.set({ error: 'Hold the phone upright and look straight ahead, not at the floor or ceiling, then tap again.' });
      return;
    }
    const unit = s.scaleSource === 'measured' && this.transform ? this.transform.scale : this.host.unitsPerMeter();
    this.xrFloorY = this.source.floorTracked ? 0 : sample.position[1] - ASSUMED_HEIGHT;
    this.phoneHeight = Math.min(2.2, Math.max(0.7, sample.position[1] - this.xrFloorY));
    this.anchor = { xr: sample.position, model: this.startFeet };
    this.transform = calibrateFromHeading({
      anchor: this.anchor,
      deviceYaw: sample.heading.yaw,
      modelYaw: this.facingYaw,
      scale: unit,
      xrFloorY: this.xrFloorY,
    });
    this.resetFilters();
    this.monitor.reset();
    this.jumps = 0;
    this.floorY = null;
    const nav = this.host.navigator;
    nav.offRoute = LIVE_OFF_ROUTE;
    nav.strayDelay = LIVE_STRAY_MS;
    nav.onReroute = () => {
      this.set({ reroutes: this.snapshot.reroutes + 1 });
      this.flash('You left the route: a new one was planned.');
    };
    this.feet = this.startFeet;
    if (nav.get().status === 'ready') nav.start();
    this.set({ phase: 'tracking', error: null, message: null, scaleCheck: null, straying: false, reroutes: 0 });
    this.applySample(sample);
    this.guide();
  }

  /** Calibrate again (the twin and the room have drifted apart): back to standing on a known spot. */
  recalibrate() {
    if (this.snapshot.phase !== 'tracking' && this.snapshot.phase !== 'arrived') return;
    this.transform = null;
    this.feet = null;
    const nav = this.host.navigator;
    nav.offRoute = 0.6;
    nav.strayDelay = 0;
    nav.onReroute = null;
    this.set({ phase: 'aligning', message: null, error: null, guidance: null, scaleCheck: null });
    this.preview();
  }

  /** At a waypoint the user knows: move the twin to it, keeping rotation and scale. */
  reanchor() {
    const sample = this.latest;
    const t = this.transform;
    if (!t || !sample || !this.feet || this.snapshot.phase !== 'tracking') return;
    const unit = t.scale;
    let best: Vec3Tuple | null = null;
    let d = 2.5 * unit;
    for (const p of this.path) {
      const away = Math.hypot(p[0] - this.feet[0], p[2] - this.feet[2]);
      if (away < d) {
        d = away;
        best = p;
      }
    }
    if (!best) {
      this.set({ error: 'You are not near a waypoint of the route. Walk to a marked turn or the start and try again.', message: null });
      return;
    }
    this.transform = t.anchoredAt(sample.position, best);
    this.resetFilters();
    this.flash('Position corrected to the waypoint.');
  }

  /**
   * Facing the wrong way is the commonest reason the twin and the room disagree. The user turns
   * to face along the planned route and taps: the position stays, the rotation is set so that the way
   * the phone points is the way the route goes from here.
   */
  alignDirection() {
    const sample = this.latest;
    const t = this.transform;
    const feet = this.feet;
    if (this.snapshot.phase !== 'tracking' || !sample || !t || !feet || sample.missing || sample.emulated) return;
    if (Math.abs(sample.heading.pitch) > 60) {
      this.flash('Hold the phone upright, looking ahead along the planned route, then tap Align direction.', true);
      return;
    }
    const unit = t.scale;
    const g = guidanceAt(this.path, this.snapshot.instructions, feet, unit);
    // aim at the route 2.5 m ahead of the user
    let left = 2.5 * unit;
    let aim = this.path[this.path.length - 1];
    for (let i = g.segment; i + 1 < this.path.length; i++) {
      const from: Vec3Tuple = i === g.segment ? feet : this.path[i];
      const len = Math.hypot(this.path[i + 1][0] - from[0], this.path[i + 1][2] - from[2]);
      if (len >= left) {
        const k = left / len;
        aim = [from[0] + (this.path[i + 1][0] - from[0]) * k, 0, from[2] + (this.path[i + 1][2] - from[2]) * k];
        break;
      }
      left -= len;
    }
    const modelYaw = yawOfVector(aim[0] - feet[0], aim[2] - feet[2]);
    this.transform = calibrateFromHeading({
      anchor: { xr: sample.position, model: [feet[0], feet[1], feet[2]] },
      deviceYaw: sample.heading.yaw,
      modelYaw,
      scale: unit,
      xrFloorY: this.xrFloorY,
    });
    this.resetFilters();
    this.flash('Direction set: you are facing along the route.');
  }

  /** Known-distance check: standing on the next waypoint, compare the walked distance with the model's. */
  measureScale() {
    const sample = this.latest;
    const anchor = this.anchor;
    if (this.snapshot.phase !== 'tracking' || !sample || !anchor || !this.feet) return;
    // the marked turn (or the destination) the user says they are standing on
    const unit = this.host.unitsPerMeter();
    let waypoint: Vec3Tuple | null = null;
    let d = 3 * unit;
    for (const i of this.snapshot.instructions) {
      if (i.kind === 'start') continue;
      const away = Math.hypot(i.at[0] - this.feet[0], i.at[2] - this.feet[2]);
      if (away < d) {
        d = away;
        waypoint = i.at;
      }
    }
    if (!waypoint) {
      this.set({ error: 'Stand on a marked turn of the route (or the destination), then measure.', scaleCheck: null });
      return;
    }
    const fit = calibrateFromTwoPoints({ a: anchor, b: { xr: sample.position, model: waypoint }, xrFloorY: this.xrFloorY });
    if (fit === 'too-close') {
      this.set({ error: 'Walk at least 3 m from the start to the next marked turn first, then measure.', scaleCheck: null });
      return;
    }
    const model = unit;
    this.pendingFit = fit;
    this.set({ error: null, scaleCheck: { measured: fit.scale, model, error: scaleError(model, fit.scale) } });
  }

  private pendingFit: XrToModel | null = null;

  applyMeasuredScale() {
    if (!this.pendingFit) return;
    this.transform = this.pendingFit;
    this.pendingFit = null;
    this.resetFilters();
    this.set({ scaleSource: 'measured', scaleCheck: null });
    this.flash('Using the scale measured by walking.');
  }

  keepModelScale() {
    this.pendingFit = null;
    this.set({ scaleCheck: null });
  }

  private resetFilters() {
    [this.fx, this.fy, this.fz, this.fpitch].forEach((f) => f.reset());
    this.fyaw.reset();
  }

  // ---- frames ---------------------------------------------------------------

  private onSample(sample: PoseSample) {
    const canvas=this.guideCanvas;
    canvas?.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height);
    this.latest=sample.view ? {...sample,view:undefined} : sample;
    const phase = this.snapshot.phase;
    if (phase === 'aligning' || phase === 'starting') {
      const verdict = this.monitor.update({ t: sample.t, emulated: sample.emulated, missing: sample.missing, x: sample.position[0], z: sample.position[2] });
      const canLock = verdict.usable && Math.abs(sample.heading.pitch) <= 60;
      if (verdict.quality !== this.snapshot.quality || canLock !== this.snapshot.canLock) this.set({ quality: verdict.quality, canLock });
      return;
    }
    if (phase === 'tracking' || phase === 'arrived') this.applySample(sample);
  }

  /** Per frame: transform, smooth, move the camera and the marker. No React. */
  private applySample(sample: PoseSample) {
    const t = this.transform;
    if (!t) return;
    const verdict = this.monitor.update({ t: sample.t, emulated: sample.emulated, missing: sample.missing, x: sample.position[0], z: sample.position[2] });
    if (verdict.quality !== this.snapshot.quality) this.set({ quality: verdict.quality });
    if (this.monitor.jumps !== this.jumps) {
      this.jumps = this.monitor.jumps;
      this.flash(this.automatic ? 'Tracking jumped. Stop and reopen AR Directions to scan again.' : 'Tracking jumped, so the position may be off. Stand on a marked point and tap Fix position, or recalibrate.', true);
    }
    // never present a guess as the user's position
    if (!verdict.usable) return;
    const m = t.position(sample.position);
    const h = t.heading(sample.heading);
    const x = this.fx.filter(m[0], sample.t);
    const z = this.fz.filter(m[2], sample.t);
    const y = this.fy.filter(m[1], sample.t);
    const yaw = this.fyaw.filter(h.yaw, sample.t);
    const pitch = this.fpitch.filter(h.pitch, sample.t);
    const unit = t.scale;
    const feetY = y - this.phoneHeight * unit;
    // the floor under the user is looked up in guide() ten times a second, not every frame
    const feet: Vec3Tuple = [x, this.floorY ?? feetY, z];
    this.feet = feet;
    const landscape = typeof window !== 'undefined' && window.innerWidth > window.innerHeight;
    const fov = sample.fov ? (landscape ? sample.fov.horizontal : sample.fov.vertical) : undefined;
    this.host.setView([x, y, z], yaw, pitch, [x, feetY, z], fov);
    this.host.route.setUser(feet, yaw);
    if(sample.view && this.guideCanvas && this.snapshot.phase==='tracking' && !this.snapshot.straying && !sample.missing && !sample.emulated){
      drawGuide(this.guideCanvas,sample.view,t,this.path,this.snapshot.guidance?.segment??0,feet,this.host.pois().filter(p=>!p.hidden),this.snapshot.destinationId);
    }
    this.host.requestFrame();
  }

  /** ~10 Hz: guidance from the latest position. Cheap unless the route or the user moved. */
  private guide() {
    const phase = this.snapshot.phase;
    if (phase !== 'tracking' || !this.feet) return;
    const nav = this.host.navigator;
    nav.update();
    const state: NavigationState = nav.get();
    if (this.campus && state.destination && state.destination !== this.snapshot.destinationId) {
      // a new leg of the journey (the next door, or the destination in a new space)
      this.set({ destinationId: state.destination, destinationName: state.name });
      this.planCount = -1;
    }
    if (nav.planCount !== this.planCount) {
      this.planCount = nav.planCount;
      this.path = nav.plannedPath;
      this.set({ instructions: this.instructionsFor(this.path) });
      this.host.route.setRoute(this.path, this.host.unitsPerMeter());
    }
    const unit = this.transform?.scale ?? this.host.unitsPerMeter();
    const floor = this.host.floorAt(this.feet);
    this.floorY = floor ? floor[1] : null;
    const g = guidanceAt(this.path, this.snapshot.instructions, this.feet, unit);
    this.host.route.setProgress(g.segment, this.feet);
    this.host.route.setNextTurn(g.next ? g.next.at : null);
    const key = `${g.next?.waypoint}|${g.toNext.toFixed(1)}|${g.remaining.toFixed(0)}|${state.straying}|${g.arrived}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.set({ guidance: g, straying: state.straying, routeMetres: g.remaining });
    }
    if (g.arrived && !this.expectDoor) this.set({ phase: 'arrived', message: `You have arrived at ${this.snapshot.destinationName}.` });
  }

  // ---- buildings --------------------------------------------------------------

  /** The journey ended here (a whole space was the destination). */
  arrive(name: string) {
    if (this.snapshot.phase !== 'tracking') return;
    this.host.navigator.stop();
    this.set({ phase: 'arrived', destinationName: name, message: `You have arrived at ${name}.` });
  }

  /** The destination changed outside (the journey's next leg, or another room was opened). */
  syncDestination() {
    if (this.snapshot.phase !== 'setup') return;
    // a room was loaded since: the camera belongs to live navigation again
    this.host.beginLive();
    const dest = this.host.navigator.get().destination;
    if (!dest) return;
    const poi = this.host.pois().find((p) => p.id === dest);
    if (!poi) return;
    this.set({ destinationId: dest, destinationName: poi.name });
    this.preview();
  }

  /** The visitor is in another room: the start spot belonged to the last one. */
  resetStart() {
    if (this.snapshot.phase !== 'setup') return;
    this.hasStart = false;
    this.facingOverride = null;
    this.path = [];
    this.host.route.clear();
    this.set({ start: null, path: [], instructions: [], routeMetres: 0, facing: '', error: null });
  }

  /**
   * A door is being walked through and the next space is loading. Tracking carries on in the
   * background; nothing moves the camera until `rebase`.
   */
  suspend(entering = '') {
    if (this.snapshot.phase !== 'tracking' && this.snapshot.phase !== 'arrived') return;
    this.host.holdLive(true);
    this.host.route.clear();
    this.host.route.setUser(null, 0);
    this.feet = null;
    this.floorY = null;
    this.set({ phase: 'transition', entering, guidance: null, straying: false, message: null });
  }

  /**
   * The new space is on screen and the viewer has put the visitor at its door. The phone is where
   * the visitor really stands, so this pose becomes the anchor between the phone's space and the
   * new space's, with the new space's scale.
   */
  rebase() {
    const sample = this.latest;
    if (this.snapshot.phase !== 'transition' || !this.source) return;
    if (!sample || sample.missing || sample.emulated) {
      this.flash('Tracking is not steady yet. Stand still at the door for a moment.', true);
      return;
    }
    const pose = this.host.currentPose();
    this.host.holdLive(false);
    this.host.beginLive();
    if (this.source.kind === 'webxr') this.host.setPerformance(true);
    const unit = this.host.unitsPerMeter();
    const feet = this.host.currentFeet();
    this.startFeet = feet;
    // stairs or a lift may have changed the phone's height: the floor is the same distance below it
    this.xrFloorY = sample.position[1] - this.phoneHeight;
    this.transform = calibrateFromHeading({
      anchor: { xr: sample.position, model: feet },
      deviceYaw: sample.heading.yaw,
      modelYaw: pose.yaw,
      scale: unit,
      xrFloorY: this.xrFloorY,
    });
    this.anchor = { xr: sample.position, model: feet };
    this.feet = feet;
    this.floorY = null;
    this.planCount = -1;
    this.path = [];
    this.lastKey = '';
    this.resetFilters();
    this.monitor.reset();
    this.jumps = 0;
    const nav = this.host.navigator;
    nav.offRoute = LIVE_OFF_ROUTE;
    nav.strayDelay = LIVE_STRAY_MS;
    nav.onReroute = () => {
      this.set({ reroutes: this.snapshot.reroutes + 1 });
      this.flash('You left the route: a new one was planned.');
    };
    this.set({ phase: 'tracking', unitsPerMeter: unit, entering: '', error: null, message: null, scaleCheck: null });
    this.applySample(sample);
  }

  // ---- ending ---------------------------------------------------------------

  private onEnd(end: { reason: 'user' | 'interrupted' | 'error'; message?: string }) {
    if (this.stopping) return;
    // the session ended by itself: the browser, a call or the user leaving the app
    this.cleanupSource();
    const wasTracking = this.snapshot.phase === 'tracking' || this.snapshot.phase === 'arrived' || this.snapshot.phase === 'aligning';
    this.transform = null;
    this.feet = null;
    this.host.route.setUser(null, 0);
    this.set({
      phase: 'setup',
      mode: null,
      guidance: null,
      error: end.message ?? (end.reason === 'user' ? null : 'Tracking stopped.'),
      message: wasTracking ? 'Tracking stopped, so the position is no longer known. Restart AR directions.' : null,
    });
    this.host.navigator.offRoute = 0.6;
    this.host.navigator.strayDelay = 0;
    this.host.navigator.onReroute = null;
    this.preview();
  }

  /** Stop tracking and return to the start step. */
  restart() {
    if (!this.source) return;
    const source = this.source;
    this.stopping = true;
    this.cleanupSource();
    source.stop();
    this.stopping = false;
    this.transform = null;
    this.feet = null;
    this.host.route.setUser(null, 0);
    this.host.navigator.offRoute = 0.6;
    this.host.navigator.strayDelay = 0;
    this.host.navigator.onReroute = null;
    this.set({ phase: 'setup', mode: null, guidance: null, message: null, error: null, scaleCheck: null, straying: false, scaleSource: 'model' });
    this.preview();
  }

  /** Leave live navigation altogether and give the viewer back its own controls. */
  close() {
    if (this.snapshot.phase === 'off') return;
    const source = this.source;
    this.stopping = true;
    this.cleanupSource();
    source?.stop();
    this.stopping = false;
    this.transform = null;
    this.feet = null;
    this.latest = null;
    this.host.navigator.stop();
    this.host.navigator.offRoute = 0.6;
    this.host.navigator.strayDelay = 0;
    this.host.navigator.onReroute = null;
    this.host.route.clear();
    this.host.route.setUser(null, 0);
    this.host.holdLive(false);
    this.host.endLive();
    this.planCount = -1;
    this.lastKey = '';
    this.set({ ...INITIAL, campus: this.campus });
  }

}

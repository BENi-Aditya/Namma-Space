/**
 * Framework-free orchestration of one viewer surface: scene lifecycle, camera, input and
 * orientation. React only renders the snapshot; it never re-renders per frame.
 */
import { runCleanup } from '../cleanup/runCleanup';
import type { CleanupResult } from '../cleanup/cleanPly';
import type { CleanupOptions } from '../cleanup/filters';
import { CameraController, type CameraPose } from '../camera/CameraController';
import { NO_CONSTRAINT } from '../camera/constraints';
import { DebugOverlay } from '../overlay/DebugOverlay';
import type { AgentConfig } from '../spatial/collision';
import { detectLevels, type LevelEstimate } from '../spatial/floorDetect';
import { parseFloorPlan } from '../spatial/plan';
import type { FloorPlan } from '../spatial/types';
import { GeometryController, type GeometryState } from './GeometryController';
import { detectRoomBox, roomBoxFromFootprint, type RoomBox } from '../scene/roomBox';
import { NavigationController, type TravelResult } from './NavigationController';
import { navGridTriangles } from '../navigation/navgrid';
import { parsePois, type Poi } from '../navigation/poi';
import type { CameraMode } from '../camera/CameraConfig';
import { attachInput } from '../camera/InputController';
import { defaultUpAxis, orientationQuat, rotatePoints, type Orientation } from '../scene/orientation';
import { computeSceneLayout, layoutFromBounds, type SceneLayout } from '../scene/sceneLayout';
import { prepareScene, type PreparedScene } from '../scene/SceneLoader';
import { readSavedView, writeSavedView, type SceneViewConfig } from './savedView';
import { SplatRenderer, type RendererPreference } from './SplatRenderer';

export interface SceneInfo {
  name: string;
  size: number;
  format: string;
  splatCount: number | null;
  shDegree: number | null;
  comments: string[];
  invalidFraction: number;
  loadSeconds: number;
}

export interface Snapshot {
  status: 'empty' | 'loading' | 'ready' | 'error';
  stage: string;
  progress: number;
  error: string | null;
  info: SceneInfo | null;
  mode: CameraMode;
  orientation: Orientation | null;
  hasSavedView: boolean;
  geometry: GeometryState | null;
  collisionEnabled: boolean;
  /** Camera is walking with collision. */
  walking: boolean;
  showCollision: boolean;
  showWalkable: boolean;
  agent: AgentConfig;
  cleanup: CleanupState;
  notice: string | null;
  showPath: boolean;
  /** Hide splats outside the room. */
  roomOnly: boolean;
  /** Metres kept around the room in the overview. */
  roomMargin: number;
  speed: number;
  pois: Poi[];
  /** Incremented on camera cuts so the UI can cross-fade. */
  cut: number;
}

export interface CleanupState {
  busy: boolean;
  progress: number;
  result: Omit<CleanupResult, 'blob' | 'removedSample'> | null;
  /** The cleaned copy is what is on screen. */
  applied: boolean;
}

const NO_CLEANUP: CleanupState = { busy: false, progress: 0, result: null, applied: false };

function readPlan(file: File): FloorPlan | null {
  try {
    const saved = localStorage.getItem(planKey(file));
    return saved ? parseFloorPlan(saved) : null;
  } catch (err) {
    console.warn('Could not restore the saved floor plan:', err);
    return null;
  }
}

const poiKey = (file: File) => `namma.pois:${file.name}:${file.size}`;

const TRAVEL_MESSAGES: Record<Exclude<TravelResult, 'moving' | 'not-floor'>, string> = {
  blocked: 'That spot cannot be stood on.',
  unreachable: 'There is no walkable route to that spot.',
  unavailable: 'Navigation needs collision geometry with a walkable floor.',
};

const planKey = (file: File) => `namma.plan:${file.name}:${file.size}`;

const INITIAL: Snapshot = {
  status: 'empty',
  stage: '',
  progress: 0,
  error: null,
  info: null,
  mode: 'look',
  orientation: null,
  hasSavedView: false,
  geometry: null,
  collisionEnabled: true,
  walking: false,
  showCollision: false,
  showWalkable: false,
  agent: { radius: 0.25, eyeHeight: 1.6, stepHeight: 0.35 },
  cleanup: NO_CLEANUP,
  notice: null,
  showPath: true,
  roomOnly: true,
  roomMargin: 0.3,
  speed: 1.4,
  pois: [],
  cut: 0,
};

export class ViewerSession {
  readonly camera = new CameraController();
  readonly geometry = new GeometryController(this.camera);
  private overlay: DebugOverlay | null = null;
  private path: [number, number, number][] | null = null;
  readonly navigation = new NavigationController(this.camera, {
    onPath: (path) => {
      this.path = path;
      this.overlay?.set({ path: this.snapshot.showPath ? path : null });
    },
    onMarker: (marker) => this.overlay?.set({ marker }),
  });
  private cleanupBlob: Blob | null = null;
  private cleanupSample: Float32Array | null = null;
  private cleanupAbort: AbortController | null = null;
  rendererPreference: RendererPreference = 'webgpu';

  private snapshot: Snapshot = INITIAL;
  private listeners = new Set<() => void>();
  private renderer: SplatRenderer | null = null;
  private prepared: PreparedScene | null = null;
  private layout: SceneLayout | null = null;
  /** Position sample of the current scene, file space. */
  private samples: Float32Array | null = null;
  private scanRoom: RoomBox | null = null;
  private abort: AbortController | null = null;
  private stage: HTMLElement | null = null;
  private detachInput: (() => void) | null = null;

  constructor(preference?: RendererPreference) {
    if (preference) this.rendererPreference = preference;
  }

  // ---- React bridge -------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  private set(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** @param stage element the canvas is built in; @param surface element receiving input. */
  mount(stage: HTMLElement, surface: HTMLElement) {
    this.stage = stage;
    this.detachInput = attachInput(surface, this.camera, (x, y) => {
      if (!this.snapshot.walking) return;
      const result = this.navigation.click(x, y, surface.clientWidth, surface.clientHeight);
      this.report(result);
    });
    this.overlay = new DebugOverlay(stage, () => this.camera.getPose());
    return () => {
      this.detachInput?.();
      this.overlay?.destroy();
      this.overlay = null;
      this.dispose();
      this.stage = null;
    };
  }

  // ---- scene lifecycle ----------------------------------------------------

  async load(file: File, viewConfig?: SceneViewConfig) {
    if (!this.stage) return;
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const started = performance.now();
    const previousStatus = this.renderer ? 'ready' : 'empty';
    this.set({ status: 'loading', stage: 'Checking file', progress: 0, error: null });

    let prepared: PreparedScene;
    try {
      prepared = await prepareScene(file, (f) => this.set({ progress: Math.round(f * 100) }), abort.signal);
    } catch (err) {
      if (abort.signal.aborted) return;
      // a rejected file leaves the current scene on screen
      this.set({ status: previousStatus === 'ready' ? 'ready' : 'error', error: message(err) });
      return;
    }
    if (abort.signal.aborted) return;

    // free the old scene's GPU memory before allocating the new one
    this.disposeRenderer();
    this.resetScene();
    this.prepared = prepared;
    this.layout = null;
    this.set({ stage: 'Loading splats', progress: 0, info: null });

    const fail = (text: string) => {
      if (abort.signal.aborted) return;
      abort.abort();
      this.disposeRenderer();
      this.set({ status: 'error', error: `The renderer could not load this scene. ${text}` });
    };

    const saved = viewConfig ?? readSavedView(file);
    const orientation: Orientation = readPlan(file)?.orientation ?? saved?.orientation ?? {
      up: defaultUpAxis(prepared.format, prepared.analysis?.info.upHint),
      tiltX: 0,
      tiltZ: 0,
    };

    let isLoaded = false;
    const onLoaded = () => {
      if (!this.renderer || abort.signal.aborted) return;
      const info = prepared.analysis?.info;
      this.samples = prepared.analysis?.samples ?? this.renderer.sampleCenters();
      this.applyOrientation(orientation);
      this.camera.jumpTo(saved?.start ?? this.layout!.start);
      this.restorePlan();
      this.restorePois();
      this.set({
        status: 'ready',
        mode: 'look',
        orientation,
        hasSavedView: !!readSavedView(file),
        info: {
          name: file.name,
          size: file.size,
          format: prepared.format,
          splatCount: info?.splatCount ?? null,
          shDegree: info?.shDegree ?? null,
          comments: info?.comments ?? [],
          invalidFraction: prepared.analysis?.invalidFraction ?? 0,
          loadSeconds: (performance.now() - started) / 1000,
        },
      });
    };

    try {
      const renderer = await this.createRenderer(file, prepared.format, abort.signal, {
        onLoaded: () => {
          isLoaded = true;
          onLoaded();
        },
        onError: fail,
      });
      if (!renderer) return;
      renderer.setOrientation(orientationQuat(orientation));
      if (isLoaded) onLoaded();
    } catch (err) {
      if (!abort.signal.aborted) fail(message(err));
    }
  }

  private async createRenderer(
    file: File,
    format: string,
    signal: AbortSignal,
    events: { onLoaded(): void; onError(text: string): void },
  ): Promise<SplatRenderer | null> {
    const renderer = await SplatRenderer.create(
      {
        container: this.stage!,
        file,
        // the engine picks the parser from the extension; keep it lower case
        contentName: `scene.${format}`,
        renderer: this.rendererPreference,
        camera: this.camera,
        onProgress: (p) => !signal.aborted && this.set({ progress: p }),
        onLoaded: () => events.onLoaded(),
        onError: (text) => events.onError(text),
      },
      signal,
    );
    if (signal.aborted) {
      renderer.destroy();
      return null;
    }
    this.renderer = renderer;
    return renderer;
  }

  /** Show different splat data for the SAME scene, keeping camera, geometry and layout. */
  private async swapSplats(file: File): Promise<boolean> {
    if (!this.prepared || !this.snapshot.orientation) return false;
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    this.set({ status: 'loading', stage: 'Reloading splats', progress: 0, error: null });
    this.disposeRenderer();
    const orientation = this.snapshot.orientation;
    return new Promise<boolean>((resolve) => {
      let loaded = false;
      const done = () => {
        if (!loaded || !this.renderer || abort.signal.aborted) return;
        this.renderer.getWorldBounds();
        this.renderer.setSceneScale(this.layout!.scale);
        this.updateCrop();
        this.set({ status: 'ready' });
        resolve(true);
      };
      const fail = (text: string) => {
        this.disposeRenderer();
        this.set({ status: 'error', error: text });
        resolve(false);
      };
      this.createRenderer(file, this.prepared!.format, abort.signal, {
        onLoaded: () => {
          loaded = true;
          done();
        },
        onError: fail,
      })
        .then((renderer) => {
          renderer?.setOrientation(orientationQuat(orientation));
          done();
        })
        .catch((err) => fail(message(err)));
    });
  }

  private applyOrientation(orientation: Orientation) {
    const renderer = this.renderer;
    if (!renderer || !this.prepared) return;
    const q = orientationQuat(orientation);
    renderer.setOrientation(q);
    const full = renderer.getWorldBounds();
    const samples = this.samples;
    this.layout = samples?.length
      ? computeSceneLayout(rotatePoints(samples, q))
      : layoutFromBounds(full?.min ?? [-1, -1, -1], full?.max ?? [1, 1, 1]);
    this.scanRoom = samples?.length ? detectRoomBox(rotatePoints(samples, q)) : null;
    this.frameRoom();
    this.camera.sceneScale = this.layout.scale;
    renderer.setSceneScale(this.layout.scale);
    this.updateCrop('look');
  }

  // ---- room-only display ----------------------------------------------------

  /** The hand-drawn plan wins over the estimate from the scan. */
  private roomBox(): RoomBox | null {
    const plan = this.geometry.plan;
    const footprint = plan && this.geometry.footprint();
    if (footprint) return roomBoxFromFootprint(footprint.polygons, footprint.minY, footprint.maxY, this.scanRoom?.yaw ?? 0);
    return this.scanRoom;
  }

  /** Aim the overview at the room rather than at the floater-inflated bounds. */
  private frameRoom() {
    const box = this.roomBox();
    if (!box || !this.layout) return;
    const radius = Math.hypot(box.halfX, box.halfZ);
    this.layout.overview = {
      pivot: [box.centerX, box.floorY, box.centerZ],
      distance: radius * 2.1,
      yaw: (-box.yaw * 180) / Math.PI + (box.halfZ > box.halfX ? 90 : 0),
      pitch: -55,
      fov: 65,
    };
  }

  /**
   * Only the overview is cropped (with the ceiling lifted off). Inside the room every splat
   * is drawn: this scan's glossy floor and ceiling rely on splats far beyond their surfaces,
   * and even a loose crop left dark patches.
   */
  private updateCrop(mode: CameraMode = this.camera.mode) {
    if (!this.renderer) return;
    const box = this.roomBox();
    if (mode !== 'orbit' || !this.snapshot.roomOnly || !box) return this.renderer.setRoomCrop(null);
    const height = box.ceilingY - box.floorY;
    const metre = this.geometry.world?.unitsPerMeter ?? height / 3;
    this.renderer.setRoomCrop({
      box,
      margin: this.snapshot.roomMargin * metre,
      // the floor's appearance is partly in splats under it, some of them large
      below: 5 * metre,
      above: -height * 0.2,
      maxSize: 0,
    });
  }

  setRoomDisplay(patch: Partial<Pick<Snapshot, 'roomOnly' | 'roomMargin'>>) {
    this.set(patch);
    this.updateCrop();
  }

  dismissNotice() {
    this.set({ notice: null });
  }

  private resetScene() {
    this.cleanupAbort?.abort();
    this.cleanupBlob = null;
    this.cleanupSample = null;
    this.navigation.setWorld(null);
    this.geometry.clear();
    this.overlay?.set({ mesh: null, walkable: null, path: null, removed: null, marker: null, pois: [] });
    this.set({ pois: [], geometry: null, walking: false, cleanup: NO_CLEANUP, notice: null, mode: 'look' });
  }

  dismissError() {
    this.set({ error: null, status: this.renderer ? 'ready' : 'empty' });
  }

  private disposeRenderer() {
    this.renderer?.destroy();
    this.renderer = null;
  }

  dispose() {
    this.abort?.abort();
    this.disposeRenderer();
    this.resetScene();
    this.prepared = null;
    this.layout = null;
    this.samples = null;
    this.set(INITIAL);
  }

  // ---- view commands ------------------------------------------------------

  // ---- navigation and locations -------------------------------------------

  private report(result: TravelResult) {
    if (result === 'moving') this.set({ notice: null });
    else if (result !== 'not-floor') this.set({ notice: TRAVEL_MESSAGES[result] });
  }

  setSpeed(speed: number) {
    this.navigation.speed = speed;
    this.set({ speed });
  }

  private setPois(pois: Poi[], persist = true) {
    this.set({ pois });
    this.overlay?.set({ pois: pois.map((p) => ({ position: p.position, label: p.name })) });
    if (!persist || !this.prepared) return;
    try {
      localStorage.setItem(poiKey(this.prepared.file), JSON.stringify({ version: 1, pois }));
    } catch {
      // storage unavailable
    }
  }

  private restorePois() {
    try {
      const saved = this.prepared && localStorage.getItem(poiKey(this.prepared.file));
      if (saved) this.setPois(parsePois(saved), false);
    } catch (err) {
      console.warn('Could not restore locations:', err);
    }
  }

  async importPois(file: File) {
    try {
      this.setPois(parsePois(await file.text()));
    } catch (err) {
      this.set({ notice: `Could not import locations. ${message(err)}` });
    }
  }

  /** Record the spot the visitor is standing on as a location. */
  addPoiHere(name: string, category: string) {
    const world = this.geometry.world;
    const pose = this.camera.getPose();
    if (!world || !this.snapshot.walking || !name.trim()) return;
    const position: [number, number, number] = [pose.position[0], pose.position[1] - world.eyeHeight, pose.position[2]];
    this.setPois([
      ...this.snapshot.pois,
      {
        id: crypto.randomUUID(),
        name: name.trim(),
        category: category.trim() || 'other',
        level: 0,
        position,
        destination: { position, yaw: Math.round(pose.yaw) },
      },
    ]);
  }

  clearPois() {
    this.setPois([]);
  }

  goToPoi(id: string) {
    const poi = this.snapshot.pois.find((p) => p.id === id);
    if (!poi) return;
    if (this.camera.mode !== 'look') this.setMode('look');
    const destination = poi.destination ?? { position: poi.position };
    this.report(this.navigation.travelTo(destination.position, destination.yaw ?? null));
  }

  /** The configured or derived start view. */
  private startPose(): CameraPose {
    return readSavedView(this.prepared!.file)?.start ?? this.layout!.start;
  }

  resetCamera() {
    if (!this.layout || !this.prepared) return;
    this.navigation.stop();
    this.updateCrop('look');
    if (this.geometry.walking || this.camera.mode === 'orbit') this.cutTo(this.startPose());
    else this.camera.transitionTo(this.startPose());
    this.set({ mode: 'look' });
  }

  /** Instant camera change (with a UI fade): never glides through walls. */
  private cutTo(pose: CameraPose) {
    const walking = this.geometry.engage(pose);
    this.set({ walking, cut: this.snapshot.cut + 1 });
  }

  private lastWalkPose: CameraPose | null = null;

  setMode(mode: CameraMode) {
    if (!this.layout || mode === this.camera.mode) return;
    this.navigation.stop();
    if (mode === 'orbit') {
      this.lastWalkPose = this.camera.getTargetPose();
      this.camera.transitionToOrbit(this.layout.overview);
      this.updateCrop(mode);
      this.set({ mode, walking: false });
    } else if (this.geometry.walking || this.snapshot.roomOnly) {
      // cross-fade back rather than gliding in through the floaters
      this.updateCrop(mode);
      this.cutTo(this.lastWalkPose ?? this.startPose());
      this.set({ mode });
    } else {
      this.updateCrop(mode);
      this.camera.transitionTo(this.layout.start);
      this.set({ mode });
    }
  }

  setOrientation(orientation: Orientation) {
    if (!this.layout) return;
    const hadGeometry = !!this.geometry.world;
    if (hadGeometry) this.removeGeometry(false);
    this.applyOrientation(orientation);
    this.camera.jumpTo(this.layout!.start);
    this.set({
      orientation,
      mode: 'look',
      notice: hadGeometry ? 'Orientation changed: collision geometry was unloaded because it no longer lines up.' : null,
    });
  }

  // ---- spatial geometry ---------------------------------------------------

  private restorePlan() {
    const saved = this.prepared && readPlan(this.prepared.file);
    if (!saved) return;
    try {
      this.geometry.setPlan(saved);
      this.geometryChanged();
    } catch (err) {
      console.warn('Could not restore the saved floor plan:', err);
    }
  }

  private persistPlan() {
    if (!this.prepared) return;
    try {
      if (this.geometry.plan) localStorage.setItem(planKey(this.prepared.file), JSON.stringify(this.geometry.plan));
      else localStorage.removeItem(planKey(this.prepared.file));
    } catch {
      // storage unavailable
    }
  }

  private geometryChanged() {
    this.navigation.setWorld(this.geometry.world);
    this.refreshOverlay();
    this.frameRoom();
    this.updateCrop();
    const target = this.camera.mode === 'look' ? this.camera.getTargetPose() : (this.lastWalkPose ?? this.startPose());
    const walking = this.camera.mode === 'look' ? this.geometry.engage(target) : false;
    this.set({ geometry: this.geometry.state, walking, cut: this.snapshot.cut + 1 });
  }

  private refreshOverlay() {
    const { showCollision, showWalkable } = this.snapshot;
    this.overlay?.set({
      mesh: this.geometry.world?.mesh ?? null,
      showCollision,
      walkable: showWalkable && this.navigation.grid ? navGridTriangles(this.navigation.grid) : null,
      path: this.snapshot.showPath ? this.path : null,
    });
  }

  applyPlan(plan: FloorPlan) {
    try {
      this.geometry.setPlan({ ...plan, orientation: this.snapshot.orientation ?? undefined });
      this.persistPlan();
      this.geometryChanged();
    } catch (err) {
      this.set({ notice: message(err) });
    }
  }

  async importGeometry(file: File, coordinates: 'viewer' | 'file' = 'viewer') {
    if (!this.layout || !this.snapshot.orientation) return;
    try {
      const rotation = coordinates === 'file' ? orientationQuat(this.snapshot.orientation) : null;
      // a floor plan carries the orientation it was drawn in
      if (file.name.toLowerCase().endsWith('.json')) {
        const drawnIn = parseFloorPlan(await file.text()).orientation;
        if (drawnIn && JSON.stringify(drawnIn) !== JSON.stringify(this.snapshot.orientation)) {
          this.applyOrientation(drawnIn);
          this.camera.jumpTo(this.layout!.start);
          this.set({ orientation: drawnIn });
        }
      }
      await this.geometry.importFile(file, rotation);
      this.persistPlan();
      this.set({ notice: null });
      this.geometryChanged();
    } catch (err) {
      this.set({ notice: `Could not import geometry. ${message(err)}` });
    }
  }

  removeGeometry(forget = true) {
    this.navigation.setWorld(null);
    this.geometry.clear();
    if (forget) this.persistPlan();
    this.refreshOverlay();
    this.set({ geometry: null, walking: false });
  }

  setCollisionEnabled(enabled: boolean) {
    this.geometry.collisionEnabled = enabled;
    this.set({ collisionEnabled: enabled });
    this.navigation.stop();
    if (this.camera.mode !== 'look') return;
    if (enabled && this.geometry.world) this.geometryChanged();
    else {
      this.camera.setConstraint(NO_CONSTRAINT, false);
      this.set({ walking: false });
    }
  }

  setDisplay(patch: Partial<Pick<Snapshot, 'showCollision' | 'showWalkable' | 'showPath'>>) {
    this.set(patch);
    this.refreshOverlay();
  }

  setAgent(patch: Partial<AgentConfig>) {
    this.geometry.setAgent(patch);
    this.set({ agent: { ...this.geometry.agent } });
    if (this.geometry.world && this.camera.mode === 'look') this.geometryChanged();
  }

  setUnitsPerMeter(value: number) {
    this.geometry.setUnitsPerMeter(value);
    this.persistPlan();
    this.geometryChanged();
  }

  /** Splat positions in world space, for the floor-plan editor. */
  worldSamples(): Float32Array | null {
    if (!this.samples || !this.snapshot.orientation) return null;
    return rotatePoints(this.samples, orientationQuat(this.snapshot.orientation));
  }

  levelEstimate(): LevelEstimate | null {
    const points = this.worldSamples();
    return points ? detectLevels(points) : null;
  }

  /** Rotate the scene so the detected floor is horizontal. */
  levelToFloor() {
    const tilt = this.levelEstimate()?.tilt;
    const o = this.snapshot.orientation;
    if (!tilt || !o) {
      this.set({ notice: 'No clear floor plane was found. Use the levelling sliders instead.' });
      return;
    }
    const round = (v: number) => Math.round(v * 10) / 10;
    this.setOrientation({ ...o, tiltX: round(o.tiltX + tilt.x), tiltZ: round(o.tiltZ + tilt.z) });
  }

  // ---- Gaussian cleanup (independent of collision) -------------------------

  get canCleanUp() {
    return this.prepared?.format === 'ply';
  }

  /** World units per metre: from geometry, else assuming a 3 m storey. */
  unitsPerMeter(): number {
    if (this.geometry.world) return this.geometry.world.unitsPerMeter;
    const levels = this.levelEstimate();
    return levels ? (levels.ceilingY - levels.floorY) / 3 : 1;
  }

  /** Compute what would be removed and mark it on screen. Changes nothing. */
  async previewCleanup(options: Omit<CleanupOptions, 'region'> & { outsideMargin: number | null; verticalMargin?: number }) {
    if (!this.prepared || !this.snapshot.orientation || !this.canCleanUp) return;
    this.cleanupAbort?.abort();
    const abort = new AbortController();
    this.cleanupAbort = abort;
    const footprint = this.geometry.footprint();
    const { outsideMargin, verticalMargin, ...filters } = options;
    const q = orientationQuat(this.snapshot.orientation);
    const patch = (c: Partial<CleanupState>) => this.set({ cleanup: { ...this.snapshot.cleanup, ...c } });
    patch({ busy: true, progress: 0, result: null });
    try {
      const { blob, removedSample, ...result } = await runCleanup(
        {
          file: this.prepared.file,
          options: {
            ...filters,
            region: outsideMargin !== null && footprint ? { ...footprint, margin: outsideMargin, verticalMargin } : null,
          },
          rotation: [q.x, q.y, q.z, q.w],
        },
        (f) => patch({ progress: Math.round(f * 100) }),
        abort.signal,
      );
      this.cleanupBlob = blob;
      this.cleanupSample = removedSample;
      this.overlay?.set({ removed: this.snapshot.cleanup.applied ? null : removedSample });
      patch({ busy: false, result });
    } catch (err) {
      if (abort.signal.aborted) return;
      patch({ busy: false });
      this.set({ notice: message(err) });
    }
  }

  /** Display the cleaned copy. The original File is kept and untouched. */
  async applyCleanup() {
    if (!this.cleanupBlob || !this.prepared) return;
    this.overlay?.set({ removed: null });
    if (await this.swapSplats(new File([this.cleanupBlob], this.prepared.file.name))) {
      this.set({ cleanup: { ...this.snapshot.cleanup, applied: true } });
    }
  }

  async revertCleanup() {
    if (!this.prepared || !this.snapshot.cleanup.applied) return;
    if (await this.swapSplats(this.prepared.file)) {
      this.set({ cleanup: { ...this.snapshot.cleanup, applied: false } });
      this.overlay?.set({ removed: this.cleanupSample });
    }
  }

  hidePreview() {
    this.overlay?.set({ removed: null });
  }

  cleanedFile(): { blob: Blob; name: string } | null {
    if (!this.cleanupBlob || !this.prepared) return null;
    return { blob: this.cleanupBlob, name: this.prepared.file.name.replace(/\.ply$/i, '') + '.cleaned.ply' };
  }

  // ---- saved view ----------------------------------------------------------

  saveCurrentView(): SceneViewConfig | null {
    if (!this.prepared || !this.snapshot.orientation) return null;
    const pose = this.camera.getTargetPose();
    const config: SceneViewConfig = { start: pose, orientation: this.snapshot.orientation };
    writeSavedView(this.prepared.file, config);
    this.set({ hasSavedView: true });
    return config;
  }

  clearSavedView() {
    if (!this.prepared) return;
    writeSavedView(this.prepared.file, null);
    this.set({ hasSavedView: false });
  }

  getStats() {
    return this.renderer?.getStats() ?? null;
  }

  get quality() {
    return this.renderer?.quality ?? null;
  }

  setQuality(level: Parameters<SplatRenderer['setQuality']>[0]) {
    this.renderer?.setQuality(level);
    this.set({});
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

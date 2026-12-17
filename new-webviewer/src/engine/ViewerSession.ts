/**
 * Framework-free orchestration of one viewer surface: scene lifecycle, camera, input and
 * orientation. React only renders the snapshot; it never re-renders per frame.
 */
import { runCleanup } from '../cleanup/runCleanup';
import type { CleanupResult } from '../cleanup/cleanPly';
import type { CleanupOptions } from '../cleanup/filters';
import { CameraController, type CameraPose } from '../camera/CameraController';
import { NO_CONSTRAINT } from '../camera/constraints';
import { attachKeys } from '../camera/KeyboardMove';
import { NavMarkers } from '../overlay/NavMarkers';
import { autoFloor, graphFloor } from '../spatial/autoFloor';
import { alignToFloor } from '../spatial/floorFit';
import { DebugOverlay } from '../overlay/DebugOverlay';
import { viewOf } from '../overlay/projection';
import type { AgentConfig } from '../spatial/collision';
import { detectLevels, planLevels, type LevelEstimate } from '../spatial/floorDetect';
import { parseFloorPlan } from '../spatial/plan';
import { categoryIndex, type FloorPlan } from '../spatial/types';
import { GeometryController, type GeometryState } from './GeometryController';
import { detectRoomBox, roomBoxFromFootprint, type RoomBox } from '../scene/roomBox';
import { cropBox, cropFrame, cropOf, NO_CROP, toViewer, orientationOf, startPose, toViewState, type CropPercent } from '../library/convert';
import type { LibraryScene } from '../library/loadModel';
import { NavigationController, type TravelResult } from './NavigationController';
import { navGridTriangles } from '../navigation/navgrid';
import { parsePois, type Poi } from '../navigation/poi';
import { PoiController } from '../pois/controller';
import { Navigator, type NavContext } from '../navigation/navigator';
import { cellAt, cellCentre, isWalkable, nearestWalkable, type NavGrid } from '../navigation/navgrid';
import { toRecord, type PoiRecord } from '../pois/model';
import { browserStore, serverStore } from '../pois/store';
import { PoiLayer } from '../overlay/PoiLayer';
import { RouteLayer } from '../overlay/RouteLayer';
import { LiveSession, type LiveHost } from '../live/LiveSession';
import { PoiCursor, type SurfaceHit } from '../overlay/PoiCursor';
import type { CameraMode } from '../camera/CameraConfig';
import { attachInput } from '../camera/InputController';
import { defaultUpAxis, orientationQuat, rotatePoints, type Orientation } from '../scene/orientation';
import { computeSceneLayout, layoutFromBounds, type SceneLayout } from '../scene/sceneLayout';
import { prepareScene, type PreparedScene } from '../scene/SceneLoader';
import { readSavedView, writeSavedView, type SceneViewConfig } from './savedView';
import { SplatRenderer, type RendererPreference } from './SplatRenderer';
import type { Vec3Tuple } from '../utils/math';

export interface MapData {
  /** Walkable strips as [x0, z0, x1, z1]. */
  floor: [number, number, number, number][];
  min: [number, number];
  max: [number, number];
  /** x,z pairs of splats at wall height. */
  walls: Float32Array;
  /** Approved room names, placed on the map. */
  labels: { name: string; x: number; z: number }[];
}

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
  /** Hide splats outside the room. */
  roomOnly: boolean;
  /** Metres kept around the room in the overview. */
  roomMargin: number;
  speed: number;
  pois: Poi[];
  /** Set when the scene came from the model library. */
  library: { id: string; canSave: boolean } | null;
  crop: CropPercent;
  /** Incremented on camera cuts so the UI can cross-fade. */
  cut: number;
  /** Live navigation owns the camera: the viewer's own controls are off. */
  live: boolean;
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
  roomOnly: true,
  roomMargin: 0.3,
  speed: 1.4,
  pois: [],
  library: null,
  crop: NO_CROP,
  cut: 0,
  live: false,
};

export class ViewerSession {
  readonly camera = new CameraController();
  readonly geometry = new GeometryController(this.camera);
  private overlay: DebugOverlay | null = null;
  private markers: NavMarkers | null = null;
  private poiLayer: PoiLayer | null = null;
  private cursor: PoiCursor | null = null;
  readonly pois = new PoiController((pois) => this.set({ pois }));
  readonly navigator = new Navigator(
    () => this.navContext(),
    (id) => this.pois.get().pois.find((p) => p.id === id),
  );
  /** Which cells have furniture over them, worked out as routes ask. */
  private furniture: { grid: NavGrid; clutter: object | null; cells: Int8Array } | null = null;
  private map: { grid: NavGrid; samples: Float32Array | null; data: MapData } | null = null;
  private detachKeys: (() => void) | null = null;
  readonly navigation = new NavigationController(this.camera);
  private cleanupBlob: Blob | null = null;
  private cleanupSample: Float32Array | null = null;
  private cleanupAbort: AbortController | null = null;
  rendererPreference: RendererPreference = 'webgpu';

  /** Live 3D navigation: a phone's tracked movement drives the camera. */
  readonly live = new LiveSession(this.liveHost());
  private routeLayer: RouteLayer | null = null;
  private liveFeet: Vec3Tuple | null = null;
  private savedQuality: Parameters<SplatRenderer['setQuality']>[0] | null = null;
  private liveOverlay: HTMLElement | null = null;

  private snapshot: Snapshot = INITIAL;
  private listeners = new Set<() => void>();
  private renderer: SplatRenderer | null = null;
  private prepared: PreparedScene | null = null;
  private layout: SceneLayout | null = null;
  /** Position sample of the current scene, file space. */
  private samples: Float32Array | null = null;
  /** `samples` rotated into world space; rotating is too costly to repeat. */
  private rotated: { from: Float32Array; up: Orientation; points: Float32Array } | null = null;
  private scanRoom: RoomBox | null = null;
  private allSamples: Float32Array | null = null;
  private fileBounds: { min: [number, number, number]; max: [number, number, number] } | null = null;
  private library: LibraryScene | null = null;
  private libraryStart: CameraPose | null = null;
  /** Token of the local studio server; views can be saved to models.json with it. */
  saveToken: string | null = null;
  /** Editing without a server: changes are kept in this browser only. */
  localEdits = false;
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
      // while placing a location, a click chooses the spot instead of walking there
      if (this.pois.picking) return void this.placePoi(x, y, surface.clientWidth, surface.clientHeight);
      this.pois.select(null);
      if (!this.snapshot.walking) return;
      const result = this.navigation.click(x, y, surface.clientWidth, surface.clientHeight);
      this.report(result);
    });
    this.overlay = new DebugOverlay(stage, () => this.camera.getPose());
    this.markers = new NavMarkers(
      stage,
      surface,
      () => this.camera.getPose(),
      () => this.snapshot.status === 'ready' && this.snapshot.walking && this.camera.mode === 'look' && !this.pois.picking,
    );
    this.poiLayer = new PoiLayer(
      surface,
      this.pois,
      () => this.camera.getPose(),
      () => ({
        unitsPerMeter: this.geometry.world?.unitsPerMeter ?? 0,
        clutter: this.navigation.source?.clutter ?? null,
        destination: this.navigator.get().destination,
      }),
    );
    this.cursor = new PoiCursor(
      stage,
      surface,
      () => this.camera.getPose(),
      () => this.snapshot.status === 'ready' && this.pois.picking,
      (x, y, width, height) => this.surfaceAt(x, y, width, height),
    );
    this.detachKeys = attachKeys((intent) => this.navigation.setMoveIntent(intent));
    // ten times a second is plenty for guidance, and costs nothing while nobody moves
    const guide = setInterval(() => this.snapshot.status === 'ready' && this.navigator.update(), 100);
    return () => {
      clearInterval(guide);
      this.live.close();
      this.routeLayer?.destroy();
      this.routeLayer = null;
      this.detachInput?.();
      this.detachKeys?.();
      this.markers?.destroy();
      this.poiLayer?.destroy();
      this.cursor?.destroy();
      this.cursor = null;
      this.poiLayer = null;
      this.markers = null;
      this.overlay?.destroy();
      this.overlay = null;
      this.dispose();
      this.stage = null;
    };
  }

  // ---- scene lifecycle ----------------------------------------------------

  async load(file: File, viewConfig?: SceneViewConfig, library?: LibraryScene | null) {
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

    this.library = library ?? null;
    // a library model's saved setup wins over anything remembered in this browser
    const fromLibrary = library && (library.model.viewState || library.model.cameraUp) ? orientationOf(library.model) : null;
    const saved = viewConfig ?? (library ? null : readSavedView(file));
    const orientation: Orientation = fromLibrary ?? (library ? null : readPlan(file)?.orientation) ?? saved?.orientation ?? {
      up: defaultUpAxis(prepared.format, prepared.analysis?.info.upHint),
      tiltX: 0,
      tiltZ: 0,
    };

    let isLoaded = false;
    const onLoaded = () => {
      if (!this.renderer || abort.signal.aborted) return;
      const info = prepared.analysis?.info;
      this.allSamples = prepared.analysis?.samples ?? this.renderer.sampleCenters();
      this.fileBounds = library ? cropFrame(library.model) : null;
      const crop = library ? cropOf(library.model) : NO_CROP;
      this.set({ crop });
      this.samples = this.croppedSamples(crop);
      this.applyOrientation(orientation);
      this.applyFileCrop(crop, orientation);
      this.set({ orientation });
      if (library) this.enterLibrary(library);
      else {
        this.camera.jumpTo(saved?.start ?? this.layout!.start);
        this.restorePlan();
        this.restorePois();
      }
      this.set({
        status: 'ready',
        mode: this.camera.mode,
        orientation,
        library: library ? { id: library.model.id, canSave: !!this.saveToken } : null,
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
      // prepared.file differs from `file` for converted point clouds
      const renderer = await this.createRenderer(prepared.file, prepared.format, abort.signal, {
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
        this.applyFileCrop(this.snapshot.crop, orientation);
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

  // ---- model library -------------------------------------------------------

  private aspect() {
    return this.stage ? this.stage.clientWidth / Math.max(this.stage.clientHeight, 1) : 16 / 9;
  }

  private enterLibrary(scene: LibraryScene) {
    const start = startPose(scene.model, this.aspect());
    this.libraryStart = start;
    const pose = start ?? this.layout!.start;
    this.camera.jumpTo(pose);
    // a plan the user drew for this model wins over the built-in walkable map
    const drawn = this.prepared && readPlan(this.prepared.file);
    const fits = drawn && (!scene.geometry || (drawn.unitsPerMeter > scene.geometry.unitsPerMeter * 0.5 && drawn.unitsPerMeter < scene.geometry.unitsPerMeter * 2));
    if (scene.geometry && fits) this.restorePlan();
    else if (scene.geometry) {
      const { mesh, unitsPerMeter, name } = scene.geometry;
      const points = this.worldSamples();
      // a stepped floor already follows the scan; fitting one plane would flatten it
      this.geometry.setMesh(points && !scene.geometry.stepped ? alignToFloor(mesh, unitsPerMeter, points) : mesh, unitsPerMeter, name, scene.geometry.bodyRadius);
      this.geometryChanged();
    } else {
      this.restorePlan();
      if (!this.geometry.world) this.proxyFloor(pose, scene);
      // an object seen from outside is turned around, not walked through
      const { min, max } = this.layout!;
      const outside = pose.position.some((v, i) => v < min[i] - (max[i] - min[i]) * 0.1 || v > max[i] + (max[i] - min[i]) * 0.1);
      if (start && outside && !this.geometry.world) {
        const centre = min.map((v, i) => (v + max[i]) / 2);
        this.camera.setMode('orbit', Math.hypot(...pose.position.map((v, i) => v - centre[i])));
        this.set({ roomOnly: false });
      }
    }
    this.openLibraryPois(scene);
    this.placeMarkers();
  }

  private openLibraryPois(scene: LibraryScene) {
    const frame = orientationQuat(this.snapshot.orientation!);
    // until something is saved, the locations that came with the scan are the list
    const records = scene.saved ?? scene.pois.map((p) => toRecord({ ...p, category: 'Other' }, frame));
    if (this.localEdits) {
      const key = `namma.pois:${scene.model.id}`;
      let mine: PoiRecord[] | null = null;
      try {
        mine = (JSON.parse(localStorage.getItem(key) ?? 'null') as { pois?: PoiRecord[] } | null)?.pois ?? null;
      } catch {
        // unreadable: fall back to what is published
      }
      return this.pois.open(mine ?? records, browserStore(key), frame, null);
    }
    const store = this.saveToken && !scene.savedError ? serverStore(scene.model.id, this.saveToken) : null;
    this.pois.open(records, store, frame, scene.savedError ?? null);
  }

  /**
   * No authored walkable grid: use the model's walkway network if it has one, else estimate
   * the floor from the splats when the scene looks like a room.
   */
  private proxyFloor(pose: CameraPose, scene: LibraryScene) {
    const graph = scene.navGraph;
    let floor = null;
    if (graph) {
      const map = toViewer(scene.model);
      const nodes = Object.fromEntries(Object.entries(graph.nodes).map(([id, p]) => [id, map(p)]));
      floor = graphFloor(nodes, graph.edges ?? [], pose.position);
    } else {
      const points = this.worldSamples();
      floor = points ? autoFloor(points, pose.position) : null;
    }
    if (!floor) return;
    this.geometry.setMesh(floor.mesh, floor.unitsPerMeter, `${scene.model.name} ${graph ? 'walkways' : 'estimated floor'}`);
    this.geometryChanged();
  }

  /** Permanent circles: the scan's navigation points and locations, then the open floor. */
  private placeMarkers() {
    const world = this.geometry.world;
    if (world) {
      const map = this.library ? toViewer(this.library.model) : null;
      const authored = map ? this.library!.navPoints.map((p) => map(p)) : [];
      const pose = this.camera.getTargetPose().position;
      this.navigation.placeMarkers(pose, [...authored, ...this.snapshot.pois.map((p) => p.position)], this.worldSamples());
    }
    this.markers?.set(this.navigation.source);
  }

  private croppedSamples(crop: CropPercent): Float32Array | null {
    const all = this.allSamples;
    const box = all && this.fileBounds ? cropBox(crop, this.fileBounds.min, this.fileBounds.max) : null;
    if (!all || !box) return all;
    const out: number[] = [];
    for (let i = 0; i < all.length; i += 3) {
      if ([0, 1, 2].every((k) => all[i + k] >= box.min[k] && all[i + k] <= box.max[k])) out.push(all[i], all[i + 1], all[i + 2]);
    }
    return new Float32Array(out);
  }

  private applyFileCrop(crop: CropPercent, orientation: Orientation) {
    const box = this.fileBounds ? cropBox(crop, this.fileBounds.min, this.fileBounds.max) : null;
    const q = orientationQuat(orientation);
    this.renderer?.setFileCrop(box ? { ...box, toFile: [-q.x, -q.y, -q.z, q.w] } : null);
  }

  setCrop(crop: CropPercent) {
    if (!this.snapshot.orientation) return;
    this.set({ crop });
    this.samples = this.croppedSamples(crop);
    this.applyFileCrop(crop, this.snapshot.orientation);
  }

  /** Write the current view, levelling and crop into models.json (local studio only). */
  async saveLibraryView() {
    const model = this.library?.model;
    if (!model || !this.saveToken || !this.snapshot.orientation) return;
    const state = toViewState(model, this.camera.getTargetPose(), this.snapshot.orientation, this.snapshot.crop, this.aspect());
    try {
      const response = await fetch('/api/view-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Namma-Token': this.saveToken },
        body: JSON.stringify({ id: model.id, state }),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? `HTTP ${response.status}`);
      model.viewState = state;
      this.libraryStart = startPose(model, this.aspect());
      this.set({ notice: 'Saved as this model\u2019s default view. Commit and push to publish it.' });
    } catch (err) {
      this.set({ notice: `Could not save the view. ${message(err)}` });
    }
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
    this.pois.setFrame(q);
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
    this.live.close();
    this.cleanupAbort?.abort();
    this.cleanupBlob = null;
    this.cleanupSample = null;
    this.rotated = null;
    this.navigation.setWorld(null);
    this.geometry.clear();
    this.overlay?.set({ mesh: null, walkable: null, removed: null });
    this.pois.close();
    this.navigator.stop();
    this.furniture = null;
    this.map = null;
    this.markers?.set(null);
    this.set({ geometry: null, walking: false, cleanup: NO_CLEANUP, notice: null, mode: 'look' });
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

  /** A file opened from disk has no library entry: its locations stay in this browser. */
  private restorePois() {
    if (!this.prepared || !this.snapshot.orientation) return;
    const frame = orientationQuat(this.snapshot.orientation);
    const key = poiKey(this.prepared.file);
    let records: PoiRecord[] = [];
    let error: string | null = null;
    try {
      const saved = localStorage.getItem(key);
      const data = saved ? JSON.parse(saved) : null;
      if (data) records = data.version === 2 ? data.pois : parsePois(saved!).map((p) => toRecord(p, frame));
    } catch (err) {
      console.warn('Could not restore locations:', err);
      error = 'The locations saved in this browser could not be read.';
    }
    this.pois.open(records, browserStore(key), frame, error);
  }

  async importPois(file: File) {
    try {
      await this.pois.importAll(parsePois(await file.text()));
    } catch (err) {
      this.set({ notice: `Could not import locations. ${message(err)}` });
    }
  }

  /** The surface under a screen point: the splats there, else the walkable floor. */
  private async surfaceAt(x: number, y: number, width: number, height: number): Promise<SurfaceHit | null> {
    const pose = this.camera.getPose();
    let hit: SurfaceHit | null = (await this.renderer?.pick(x / width, y / height)) ?? null;
    const world = this.geometry.world;
    if (!hit && world) {
      const floor = categoryIndex('floor');
      const down = world.bvh.raycast(pose.position, viewOf(pose, width, height).ray(x, y), Infinity, (t) => world.categoryOf(t) === floor);
      if (down) hit = { point: down.point, normal: [0, 1, 0] };
    }
    return hit && this.insideScene(hit.point) ? hit : null;
  }

  /** Choose where a location goes. The preview reticle asks the same question. */
  private async placePoi(x: number, y: number, width: number, height: number) {
    const hit = await this.surfaceAt(x, y, width, height);
    if (hit && this.pois.picking) this.cursor?.confirm(hit);
    this.pois.place(hit?.point ?? null);
  }

  /** Rejects stray splats far outside the space. */
  private insideScene(p: [number, number, number]): boolean {
    const world = this.geometry.world;
    const bounds = world ? world.bounds : this.layout;
    if (!bounds) return false;
    const margin = world ? world.unitsPerMeter * 2 : (this.layout?.scale ?? 1) * 0.1;
    // the walkable data says nothing reliable about height
    return [0, 2].every((i) => p[i] >= bounds.min[i] - margin && p[i] <= bounds.max[i] + margin);
  }

  // ---- live 3D navigation ----------------------------------------------------

  /** The element an AR session shows over the camera view. */
  setLiveOverlay(element: HTMLElement | null) {
    this.liveOverlay = element;
  }

  private route(): RouteLayer | null {
    const app = this.renderer?.app ?? null;
    if (!app) return null;
    if (!this.routeLayer || (this.routeLayer as unknown as { app: unknown }).app !== app) {
      this.routeLayer?.destroy();
      this.routeLayer = new RouteLayer(app);
    }
    return this.routeLayer;
  }

  private liveHost(): LiveHost {
    return {
      ready: () => this.snapshot.status === 'ready' && !!this.navigation.grid,
      unitsPerMeter: () => this.geometry.world?.unitsPerMeter ?? 1,
      pois: () => this.snapshot.pois,
      navigator: this.navigator,
      currentFeet: () => {
        const eye = this.walkPose().position;
        return [eye[0], eye[1] - (this.geometry.world?.eyeHeight ?? 0), eye[2]];
      },
      floorAt: (p) => {
        const world = this.geometry.world;
        const y = world?.groundBelow(p[0], p[1] + world.stepHeight * 3, p[2], world.stepHeight * 6);
        return world && y !== null && y !== undefined ? [p[0], y, p[2]] : null;
      },
      snap: (p) => {
        const grid = this.navigation.grid;
        const world = this.geometry.world;
        if (!grid || !world) return null;
        let cell = cellAt(grid, p[0], p[2]);
        if (!isWalkable(grid, cell)) cell = nearestWalkable(grid, p[0], p[2], world.unitsPerMeter * 3);
        return cell >= 0 ? [...cellCentre(grid, cell)] as Vec3Tuple : null;
      },
      setPerformance: (on) => {
        if (on) {
          this.savedQuality ??= this.quality ?? 'default';
          this.setQuality('performance');
        } else if (this.savedQuality) {
          this.setQuality(this.savedQuality);
          this.savedQuality = null;
        }
      },
      setView: (eye, yaw, pitch, feet, fov) => {
        this.liveFeet = feet;
        this.camera.jumpTo({ position: eye, yaw, pitch, fov: fov ?? this.camera.getTargetPose().fov });
      },
      beginLive: () => {
        if (this.camera.mode !== 'look') this.setMode('look');
        this.navigation.stop();
        this.navigation.locked = true;
        this.camera.setConstraint(NO_CONSTRAINT, false);
        this.set({ walking: false, notice: null, live: true, mode: 'look' });
      },
      endLive: () => {
        this.liveFeet = null;
        this.navigation.locked = false;
        this.set({ live: false });
        if (this.geometry.world && this.snapshot.collisionEnabled) this.geometryChanged();
      },
      overlay: () => this.liveOverlay,
      hall: () => this.library?.model.id === 'auditorium_30k_room_only',
      route: {
        setRoute: (path, unit) => this.route()?.setRoute(path, unit),
        setProgress: (segment, feet) => this.routeLayer?.setProgress(segment, feet),
        setNextTurn: (point) => this.routeLayer?.setNextTurn(point),
        setUser: (feet, yaw) => this.routeLayer?.setUser(feet, yaw),
        clear: () => this.routeLayer?.clear(),
      },
      requestFrame: () => this.renderer?.requestFrame(),
    };
  }

  // ---- directions ----------------------------------------------------------

  private navContext(): NavContext {
    const world = this.geometry.world;
    const grid = this.navigation.grid;
    const pose = this.camera.mode === 'look' ? this.camera.getPose() : this.walkPose();
    const unitsPerMeter = world?.unitsPerMeter ?? 1;
    const feet: [number, number, number] = this.liveFeet ?? [pose.position[0], pose.position[1] - (world?.eyeHeight ?? 0), pose.position[2]];
    const clutter = this.navigation.source?.clutter ?? null;
    let avoid: NavContext['avoid'];
    if (grid && clutter) {
      if (this.furniture?.grid !== grid || this.furniture.clutter !== clutter) {
        this.furniture = { grid, clutter, cells: new Int8Array(grid.floor.length) };
      }
      const { cells } = this.furniture;
      avoid = (k) => (cells[k] ||= clutter.covers(cellCentre(grid, k)) ? 1 : -1) > 0;
    }
    return { grid, unitsPerMeter, avoid, feet, yaw: pose.yaw };
  }

  /** Show a location and the way to it. Nothing moves until the visitor does. */
  chooseDestination(id: string) {
    this.pois.select(id);
    this.navigator.choose(id);
  }

  /** What the floor map draws under the route: walkable strips and the scan's walls. */
  mapData(): MapData | null {
    const grid = this.navigation.grid;
    const world = this.geometry.world;
    if (!grid || !world) return null;
    const samples = this.worldSamples();
    if (this.map?.grid === grid && this.map.samples === samples) return this.map.data;
    const t = navGridTriangles(grid);
    const floor: MapData['floor'] = [];
    const min: [number, number] = [Infinity, Infinity];
    const max: [number, number] = [-Infinity, -Infinity];
    let height = 0;
    for (let i = 0; i < t.length; i += 18) {
      floor.push([t[i], t[i + 2], t[i + 6], t[i + 8]]);
      min[0] = Math.min(min[0], t[i]);
      min[1] = Math.min(min[1], t[i + 2]);
      max[0] = Math.max(max[0], t[i + 6]);
      max[1] = Math.max(max[1], t[i + 8]);
      height += t[i + 1];
    }
    if (!floor.length) return null;
    height /= floor.length;
    const walls: number[] = [];
    const low = height + world.unitsPerMeter * 0.5, high = height + world.unitsPerMeter * 2;
    for (let i = 0; samples && i < samples.length; i += 3) {
      if (samples[i + 1] < low || samples[i + 1] > high) continue;
      const x = samples[i], z = samples[i + 2];
      if (x >= min[0] && x <= max[0] && z >= min[1] && z <= max[1]) walls.push(x, z);
    }
    const frame = this.snapshot.orientation ? orientationQuat(this.snapshot.orientation) : null;
    const labels = frame
      ? (this.library?.rooms ?? []).map((room) => {
          const [x, , z] = rotatePoints(new Float32Array([room.position.x, room.position.y, 0]), frame);
          return { name: room.name, x, z };
        })
      : [];
    const data = { floor, min, max, walls: new Float32Array(walls), labels };
    this.map = { grid, samples, data };
    return data;
  }

  /** Turn toward a location and open its details. The visitor does not move. */
  locatePoi(id: string) {
    const poi = this.snapshot.pois.find((p) => p.id === id) ?? this.pois.get().pois.find((p) => p.id === id);
    if (!poi) return;
    this.pois.select(id);
    this.navigation.stop();
    if (this.camera.mode !== 'look') this.setMode('look');
    const eye = this.walkPose().position;
    const d = poi.position.map((v, i) => v - eye[i]);
    this.camera.aim((Math.atan2(-d[0], -d[2]) * 180) / Math.PI, (Math.atan2(d[1], Math.hypot(d[0], d[2])) * 180) / Math.PI);
  }

  goToPoi(id: string) {
    const poi = this.snapshot.pois.find((p) => p.id === id);
    if (!poi) return;
    if (!this.geometry.world && this.library) {
      // no floor data: turn toward it
      if (this.camera.mode !== 'look') this.setMode('look');
      const eye = this.camera.getPose().position;
      const d = poi.position.map((v, i) => v - eye[i]);
      this.camera.aim((Math.atan2(-d[0], -d[2]) * 180) / Math.PI, (Math.atan2(d[1], Math.hypot(d[0], d[2])) * 180) / Math.PI);
      return;
    }
    if (this.camera.mode !== 'look') this.setMode('look');
    const destination = poi.destination ?? { position: poi.position };
    // a location may be marked on an object or a wall: walk to the floor below it
    const world = this.geometry.world!;
    const [x, y, z] = destination.position;
    const floor = categoryIndex('floor');
    const below = world?.bvh.raycast([x, y + world.unitsPerMeter * 0.3, z], [0, -1, 0], Infinity, (t) => world.categoryOf(t) === floor);
    this.report(this.navigation.travelTo(below ? below.point : destination.position, destination.yaw ?? null, 20));
  }

  /** The configured or derived start view. */
  private startPose(): CameraPose {
    if (this.library) return this.libraryStart ?? this.layout!.start;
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
    this.applyFileCrop(this.snapshot.crop, orientation);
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
    this.navigation.setWorld(this.geometry.world, this.geometry.state?.source === 'library');
    this.refreshOverlay();
    this.frameRoom();
    this.updateCrop();
    this.markers?.set(null);
    const target = this.camera.mode === 'look' ? this.camera.getTargetPose() : (this.lastWalkPose ?? this.startPose());
    const walking = this.camera.mode === 'look' ? this.geometry.engage(target) : false;
    this.set({ geometry: this.geometry.state, agent: { ...this.geometry.agent }, walking, cut: this.snapshot.cut + 1 });
    this.placeMarkers();
  }

  private refreshOverlay() {
    const { showCollision, showWalkable } = this.snapshot;
    this.overlay?.set({
      mesh: this.geometry.world?.mesh ?? null,
      showCollision,
      walkable: showWalkable && this.navigation.grid ? navGridTriangles(this.navigation.grid) : null,
    });
  }

  applyPlan(plan: FloorPlan) {
    try {
      const from = this.walkPose().position;
      this.geometry.setPlan({ ...plan, orientation: this.snapshot.orientation ?? undefined });
      this.persistPlan();
      this.geometryChanged();
      const to = this.camera.getTargetPose().position;
      if (this.snapshot.walking && Math.hypot(to[0] - from[0], to[2] - from[2]) > this.geometry.world!.radius) {
        this.set({ notice: 'You were standing outside the walkable part of this plan, so you were moved to the nearest spot inside it.' });
      }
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
    this.markers?.set(null);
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

  setDisplay(patch: Partial<Pick<Snapshot, 'showCollision' | 'showWalkable'>>) {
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
    const { samples } = this;
    const up = this.snapshot.orientation;
    if (!samples || !up) return null;
    if (this.rotated?.from !== samples || this.rotated.up !== up) {
      this.rotated = { from: samples, up, points: rotatePoints(samples, orientationQuat(up)) };
    }
    return this.rotated.points;
  }

  /** Where the visitor stands: the camera in the walkthrough, else where it will return to. */
  walkPose(): CameraPose {
    if (this.camera.mode === 'look') return this.camera.getTargetPose();
    return this.lastWalkPose ?? this.startPose();
  }

  /** Heights and scale a new floor plan should start from. */
  planDefaults() {
    const eye = this.walkPose().position;
    const world = this.geometry.world;
    const hit = world?.bvh.raycast(eye, [0, -1, 0], Infinity, (t) => world.categoryOf(t) === categoryIndex('floor'));
    const known = world && hit ? { floorY: hit.point[1], unitsPerMeter: world.unitsPerMeter } : null;
    return planLevels(this.levelEstimate(), eye, this.geometry.agent.eyeHeight, known);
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

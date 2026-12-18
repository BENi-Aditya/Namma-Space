/**
 * Thin adapter over the official @playcanvas/supersplat-viewer. The package does all
 * Gaussian loading, sorting, SH evaluation and WebGPU/WebGL selection. This class only
 * (1) creates / destroys one viewer per scene and (2) drives its camera from our own
 * CameraController, after the viewer's internal update so ours is what gets rendered.
 */
import { createViewer, type QualityLevel, type ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { defaultSettings } from '@playcanvas/supersplat-viewer/settings';
import '@playcanvas/supersplat-viewer/viewer.css';
import { FloatPacking, WORKBUFFER_UPDATE_ONCE, type AppBase, type Entity, type Quat } from 'playcanvas';
import type { SplatColumns } from '../cleanup/eraser';
import { correctedDC } from '../cleanup/refine';
import type { GaussianColumns } from '../aiclean/pixel';
import { forwardOf, type CameraController } from '../camera/CameraController';
import type { Vec3Tuple } from '../utils/math';
import { applyRoomCrop, type FileCrop, type RoomCrop } from './roomCrop';

export type RendererPreference = 'webgpu' | 'webgl';

export interface RendererStats {
  backend: string;
  /** Rendered frames in the last second. 0 while idle: rendering is on demand. */
  fps: number;
  /** Average milliseconds between rendered frames while continuously rendering. */
  frameMs: number | null;
  width: number;
  height: number;
}

export interface SplatRendererOptions {
  container: HTMLElement;
  file: File;
  /** Filename handed to the engine; its extension selects the parser. */
  contentName: string;
  renderer: RendererPreference;
  antiAlias?: boolean;
  camera: CameraController;
  onProgress(percent: number): void;
  onLoaded(): void;
  onError(message: string): void;
}

export interface Bounds {
  min: Vec3Tuple;
  max: Vec3Tuple;
}

type XYZ = { x: number; y: number; z: number };

export class SplatRenderer {
  private handle: ViewerHandle | null = null;
  /** The engine viewer's depth picker, handed over once the scene is up. */
  private picker: { pickSurface(x: number, y: number): Promise<{ position: XYZ; normal: XYZ } | null> } | null = null;
  private host = document.createElement('div');
  private url: string;
  private destroyed = false;
  private rotation: Quat | null = null;
  private crop: RoomCrop | null = null;
  private cropDirty = false;
  private fileCrop: FileCrop | null = null;
  private appliedRotation: Entity | null = null;
  /** Scene extent for clipping planes. */
  private clipRadius = 100;
  private clipCenter: Vec3Tuple = [0, 0, 0];
  private sceneScale = 1;
  private frames: number[] = [];
  private lastUpdate = 0;

  private constructor(private options: SplatRendererOptions) {
    this.host.className = 'engine-host';
    options.container.appendChild(this.host);
    // a File is only referenced, never copied or uploaded
    this.url = URL.createObjectURL(options.file);
  }

  static async create(options: SplatRendererOptions, signal: AbortSignal): Promise<SplatRenderer> {
    const self = new SplatRenderer(options);
    try {
      await self.start();
    } catch (err) {
      self.destroy();
      throw err;
    }
    if (signal.aborted) {
      self.destroy();
      throw new DOMException('Aborted', 'AbortError');
    }
    return self;
  }

  private async start() {
    const settings = defaultSettings();
    settings.background.color = [0.043, 0.051, 0.063];

    const handle = await createViewer({
      container: this.host,
      settings,
      contentUrl: this.url,
      contentFilename: this.options.contentName,
      renderer: this.options.renderer,
      aa: this.options.antiAlias,
      ui: false,
      noanim: true,
      nofx: true,
      zstdDecoderUrl: new URL(`${import.meta.env.BASE_URL}vendor/zstd-decoder.wasm`, location.href).href,
    });
    this.handle = handle;
    const { app, state, events } = handle;

    // keyboard and gamepad belong to us
    state.inputEnabled = false;

    events.on('picker:ready', (picker: NonNullable<SplatRenderer['picker']>) => (this.picker = picker));
    events.on('progress:changed', (p: number) => this.options.onProgress(p));
    const loaded = () => this.options.onLoaded();
    if (state.loaded) loaded();
    else events.once('loaded:changed', loaded);

    // the viewer only logs load failures, so listen to the asset registry
    app.assets.on('error', (err: unknown) => {
      if (!this.destroyed) this.options.onError(String(err instanceof Error ? err.message : err));
    });

    // registered after the viewer's own handler, so our pose wins
    app.on('update', (dt: number) => this.update(dt));
    app.on('frameend', () => this.frames.push(performance.now()));
  }

  private get splatEntity(): Entity | null {
    return (this.handle?.app.root.findByName('gsplat') as Entity | null) ?? null;
  }

  private update(dt: number) {
    this.lastUpdate = performance.now();
    const handle = this.handle;
    if (!handle || this.destroyed || handle.app.xr?.active) return;

    const splat = this.splatEntity;
    if (splat && this.rotation && splat !== this.appliedRotation) {
      splat.setLocalRotation(this.rotation);
      this.appliedRotation = splat;
      handle.app.renderNextFrame = true;
    }
    if (splat?.gsplat && this.cropDirty) {
      applyRoomCrop(splat, this.crop, this.fileCrop);
      this.cropDirty = false;
      handle.app.renderNextFrame = true;
    }

    const camera = handle.app.root.findByName('camera') as Entity | null;
    if (!camera?.camera) return;
    this.options.camera.update(dt);
    const pose = this.options.camera.getPose();
    camera.setPosition(...pose.position);
    camera.setEulerAngles(pose.pitch, pose.yaw, 0);
    const device = handle.app.graphicsDevice;
    camera.camera.horizontalFov = device.width > device.height;
    camera.camera.fov = pose.fov;

    const f = forwardOf(pose.yaw, pose.pitch);
    const depth = f.reduce((sum, v, i) => sum + v * (this.clipCenter[i] - pose.position[i]), 0);
    camera.camera.nearClip = Math.min(Math.max(this.sceneScale * 0.004, 0.002), 0.2);
    camera.camera.farClip = Math.max(depth + this.clipRadius, this.sceneScale * 4);
  }

  /** Draw fewer pixels (a phone's screen has three times as many as it needs); null restores. */
  capPixelRatio(ratio: number | null) {
    const app = this.handle?.app;
    if (!app || this.destroyed) return;
    const device = app.graphicsDevice as unknown as { maxPixelRatio: number };
    this.originalRatio ??= device.maxPixelRatio;
    device.maxPixelRatio = ratio ?? this.originalRatio ?? device.maxPixelRatio;
    if (ratio === null) this.originalRatio = null;
    app.resizeCanvas();
    app.renderNextFrame = true;
  }
  private originalRatio: number | null = null;

  /** The engine application, for drawing extra things into the same scene. */
  get app(): AppBase | null {
    return this.handle?.app ?? null;
  }

  /**
   * Draw the next frame. While an AR session is open the browser may stop the page's own
   * animation frames, so when they have stalled the engine's frame is run from here instead.
   */
  requestFrame() {
    const app = this.handle?.app;
    if (!app || this.destroyed) return;
    app.renderNextFrame = true;
    if (performance.now() - this.lastUpdate > 150) (app as unknown as { tick?: () => void }).tick?.();
  }

  /** The splat surface at a screen position (0..1 from the top left), or null for empty space. */
  async pick(x: number, y: number): Promise<{ point: Vec3Tuple; normal: Vec3Tuple } | null> {
    try {
      const hit = await this.picker?.pickSurface(x, y);
      if (!hit) return null;
      const { position: p, normal: n } = hit;
      return { point: [p.x, p.y, p.z], normal: [n.x, n.y, n.z] };
    } catch (err) {
      console.warn('Could not pick a point in the scene:', err);
      return null;
    }
  }

  setOrientation(rotation: Quat) {
    this.rotation = rotation;
    this.appliedRotation = null;
    if (this.handle) this.handle.app.renderNextFrame = true;
  }

  /** Hide splats outside the room (null shows everything). */
  setRoomCrop(crop: RoomCrop | null) {
    if (!crop && !this.crop) return;
    this.crop = crop;
    this.cropDirty = true;
    if (this.handle) this.handle.app.renderNextFrame = true;
  }

  /** A library model's saved crop (null shows everything). */
  setFileCrop(crop: FileCrop | null) {
    if (!crop && !this.fileCrop) return;
    this.fileCrop = crop;
    this.cropDirty = true;
    if (this.handle) this.handle.app.renderNextFrame = true;
  }

  private get splatResource(): any {
    return this.splatEntity?.gsplat?.resource ?? null;
  }

  /** Positions and sizes as the engine holds them (its own order, file coordinates). */
  splatColumns(): (SplatColumns & { count: number }) | null {
    const data = this.splatResource?.gsplatData;
    const get = (name: string) => data?.getProp?.(name) as Float32Array | undefined;
    const [x, y, z, s0, s1, s2] = ['x', 'y', 'z', 'scale_0', 'scale_1', 'scale_2'].map(get);
    return x && y && z && s0 && s1 && s2 ? { x, y, z, s0, s1, s2, count: data.numSplats } : null;
  }

  /** Every column AI Clean needs to tell which splats are under a pixel, as the engine holds them. */
  private originalDC?: Float32Array[];
  previewRefinement(amount: Uint8Array | null, photo?: Int8Array) {
    const resource = this.splatResource;
    const cols = this.splatGaussians();
    if (!resource || !cols || !this.splatEntity?.gsplat) return;
    if (photo) {
      const dc = [0,1,2].map(c => resource.gsplatData.getProp('f_dc_'+c) as Float32Array);
      const original = this.originalDC ??= dc.map(a => a.slice());
      for (let c=0; c<3; c++) {
        dc[c].set(original[c]);
        if (amount) for (let i=0; i<amount.length; i++) {
          if (amount[i]) dc[c][i] = correctedDC(original[c][i],photo[i*3+c],amount[i]);
        }
      }
      resource.updateColorData(resource.gsplatData);
      this.setErased(this.erasedNow ?? new Uint8Array(cols.count));
    }
    // Keep CPU columns pristine for picking, erasing and exact undo.
    const original = [cols.s0, cols.s1, cols.s2] as Float32Array[];
    const saved = amount && original.map(a => a.slice());
    try {
      if (amount) for (const axis of original) {
        for (let i = 0; i < amount.length; i++) axis[i] -= amount[i] / 1000;
      }
      resource.updateTransformData(resource.gsplatData);
    } finally {
      if (saved) original.forEach((a, k) => a.set(saved[k]));
    }
    (this.splatEntity.gsplat as any).workBufferUpdate = WORKBUFFER_UPDATE_ONCE;
    if (this.handle) this.handle.app.renderNextFrame = true;
  }

  splatGaussians(): (GaussianColumns & { x: Float32Array; y: Float32Array; z: Float32Array; count: number }) | null {
    const data = this.splatResource?.gsplatData;
    const get = (name: string) => data?.getProp?.(name) as Float32Array | undefined;
    const [x, y, z, s0, s1, s2, opacity, r0, r1, r2, r3] = ['x', 'y', 'z', 'scale_0', 'scale_1', 'scale_2', 'opacity', 'rot_0', 'rot_1', 'rot_2', 'rot_3'].map(get);
    return x && y && z && s0 && s1 && s2 && opacity && r0 && r1 && r2 && r3 ? { x, y, z, s0, s1, s2, opacity, r0, r1, r2, r3, count: data.numSplats } : null;
  }

  /** The colour texture of the splats, ready to be written to. */
  private colours() {
    const resource = this.splatResource;
    const texture = resource?.streams?.getTexture?.('splatColor');
    if (!this.splatEntity?.gsplat || !texture || !resource.gsplatData) return null;
    // the engine may drop its copy after the upload: then colours have to be written again too
    const rewritten = !texture.getSource();
    if (rewritten) resource.updateColorData(resource.gsplatData);
    const data = texture.lock() as Uint16Array;
    if (rewritten) {
      // the rewrite brought back what was hidden and untinted what was tinted
      const hidden = this.erasedNow;
      if (hidden) for (let i = 0; i < hidden.length; i++) if (hidden[i]) data[i * 4 + 3] = 0;
      this.tint({ resource, data }, this.highlighted, true);
    }
    return { resource, texture, data };
  }

  private redraw(texture: { unlock(): void }) {
    texture.unlock();
    (this.splatEntity!.gsplat as any).workBufferUpdate = WORKBUFFER_UPDATE_ONCE;
    if (this.handle) this.handle.app.renderNextFrame = true;
  }

  /** What the colour texture was last told to hide, so a rewritten texture can be brought up to date. */
  private erasedNow: Uint8Array | null = null;
  private highlighted: Uint32Array | null = null;

  /** Make the marked splats (engine order) invisible, and every other one visible again. */
  setErased(erased: Uint8Array) {
    const target = this.colours();
    const alpha = target?.resource.gsplatData.getProp('opacity') as Float32Array | undefined;
    if (!target || !alpha) return;
    const { texture, data } = target;
    for (let i = 0; i < erased.length; i++) {
      if (erased[i]) data[i * 4 + 3] = 0;
      else if (data[i * 4 + 3] === 0) data[i * 4 + 3] = FloatPacking.float2Half(1 / (1 + Math.exp(-alpha[i])));
    }
    this.erasedNow = erased;
    this.tint(target, this.highlighted, true);
    this.redraw(texture);
  }

  /**
   * Tint these splats (engine order) so a selection can be seen before it is erased; null puts
   * every colour back. Only the splats concerned are written: the rest of the model is not touched.
   */
  setHighlight(rows: Uint32Array | null) {
    const target = this.colours();
    if (!target) return;
    const before = this.highlighted;
    this.highlighted = rows;
    this.tint(target, before, false);
    this.tint(target, rows, true);
    this.redraw(target.texture);
  }

  private tint(target: { resource: any; data: Uint16Array }, rows: Uint32Array | null, on: boolean) {
    if (!rows) return;
    const props = ['f_dc_0', 'f_dc_1', 'f_dc_2'].map((n) => target.resource.gsplatData.getProp(n) as Float32Array);
    const SH_C0 = 0.28209479177387814;
    // overshoot the colour a little: higher spherical harmonics are added on top by the shader
    const tint = [1.25, 0.12, 0.5];
    for (const i of rows) {
      for (let c = 0; c < 3; c++) {
        const own = props[c][i] * SH_C0 + 0.5;
        target.data[i * 4 + c] = FloatPacking.float2Half(on ? own * 0.3 + tint[c] * 0.7 : own);
      }
    }
  }

  /** The overview crop in force, if any. */
  get roomCrop(): RoomCrop | null {
    return this.crop;
  }

  setSceneScale(scale: number) {
    this.sceneScale = scale;
  }

  /** Bounds of all splats (floaters included), in world space. */
  getWorldBounds(): Bounds | null {
    const splat = this.splatEntity;
    const aabb = (splat?.gsplat?.resource as { aabb?: { center: any; halfExtents: any } } | undefined)?.aabb;
    if (!splat || !aabb) return null;
    const min: Vec3Tuple = [Infinity, Infinity, Infinity];
    const max: Vec3Tuple = [-Infinity, -Infinity, -Infinity];
    const q = this.rotation ?? splat.getRotation();
    for (let corner = 0; corner < 8; corner++) {
      const p = aabb.center.clone();
      p.x += aabb.halfExtents.x * (corner & 1 ? 1 : -1);
      p.y += aabb.halfExtents.y * (corner & 2 ? 1 : -1);
      p.z += aabb.halfExtents.z * (corner & 4 ? 1 : -1);
      q.transformVector(p, p);
      [p.x, p.y, p.z].forEach((v, i) => {
        min[i] = Math.min(min[i], v);
        max[i] = Math.max(max[i], v);
      });
    }
    this.clipCenter = min.map((v, i) => (v + max[i]) / 2) as Vec3Tuple;
    this.clipRadius = Math.hypot(...max.map((v, i) => (v - min[i]) / 2));
    return { min, max };
  }

  /**
   * Position sample (file space) for formats we cannot pre-read (SOG, SPZ), taken from the
   * data the engine keeps on the loaded resource. Returns null if unavailable.
   */
  sampleCenters(maxSamples = 200_000): Float32Array | null {
    const data = (this.splatEntity?.gsplat?.resource as { gsplatData?: any } | undefined)?.gsplatData;
    if (!data?.numSplats) return null;
    const n: number = data.numSplats;
    const step = Math.max(1, Math.floor(n / maxSamples));
    const out: number[] = [];
    try {
      if (data.positions && data.fractionalBits !== undefined) {
        // SPZ: 24-bit fixed point
        const bytes: Uint8Array = data.positions;
        const scale = 1 / (1 << data.fractionalBits);
        for (let i = 0; i < n; i += step) {
          if (data.alphas && data.alphas[i] < 77) continue;
          for (let k = 0; k < 3; k++) {
            const o = (i * 3 + k) * 3;
            out.push((((bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16)) << 8) >> 8) * scale);
          }
        }
      } else if (data.meta?.means && data.means_l?._levels?.[0]) {
        // SOG: 16-bit log-encoded positions split over two images
        const read = (image: ImageBitmap) => {
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d', { willReadFrequently: true })!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        };
        const low = read(data.means_l._levels[0]);
        const high = read(data.means_u._levels[0]);
        const { mins, maxs } = data.meta.means;
        for (let i = 0; i < n; i += step) {
          for (let k = 0; k < 3; k++) {
            const t = ((high[i * 4 + k] << 8) + low[i * 4 + k]) / 65535;
            const v = mins[k] + (maxs[k] - mins[k]) * t;
            out.push(Math.sign(v) * (Math.exp(Math.abs(v)) - 1));
          }
        }
      }
    } catch (err) {
      console.warn('Could not sample splat positions:', err);
      return null;
    }
    return out.length ? new Float32Array(out) : null;
  }

  getStats(): RendererStats | null {
    if (!this.handle || this.destroyed) return null;
    const now = performance.now();
    this.frames = this.frames.filter((t) => now - t < 1000);
    const gaps = this.frames.slice(1).map((t, i) => t - this.frames[i]).filter((g) => g < 250);
    const device = this.handle.app.graphicsDevice;
    return {
      backend: device.deviceType,
      fps: this.frames.length,
      frameMs: gaps.length > 5 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
      width: device.width,
      height: device.height,
    };
  }

  get quality(): QualityLevel | null {
    return this.handle?.state.quality ?? null;
  }

  setQuality(level: QualityLevel) {
    if (!this.handle) return;
    this.handle.state.quality = level;
    this.handle.app.renderNextFrame = true;
  }

  requestFullscreen() {
    return this.handle?.requestFullscreen();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.handle?.destroy();
    this.handle = null;
    this.host.remove();
    URL.revokeObjectURL(this.url);
  }
}

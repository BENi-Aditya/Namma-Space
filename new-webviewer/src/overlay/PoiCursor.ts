/**
 * The placement reticle of POI creation mode. A small crosshair stays exactly on the mouse;
 * a ring lies on the scanned surface under it, tilted like that surface, with a pin head on
 * the point that a click would save.
 */
import type { CameraPose } from '../camera/CameraController';
import type { Vec3Tuple } from '../utils/math';
import { viewOf } from './projection';

export interface SurfaceHit {
  point: Vec3Tuple;
  /** Unit normal of the surface, facing the camera. */
  normal: Vec3Tuple;
}

/** Surface queries render a depth pass, so they are not made every frame. */
const QUERY_MS = 70;
const ACCENT = '#ff9f43';

const cross = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3Tuple): Vec3Tuple => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const mix = (a: Vec3Tuple, b: Vec3Tuple, t: number): Vec3Tuple => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export class PoiCursor {
  private canvas = document.createElement('canvas');
  private frame = 0;
  private pointer: { x: number; y: number } | null = null;
  private asked = { key: '', at: 0, busy: false };
  private target: SurfaceHit | null | undefined;
  private shown: SurfaceHit | null = null;
  /** A chosen point ripples briefly. */
  private confirmed: { hit: SurfaceHit; at: number } | null = null;
  private active = false;
  private detach: () => void;

  constructor(
    container: HTMLElement,
    private surface: HTMLElement,
    private pose: () => CameraPose,
    private placing: () => boolean,
    private query: (x: number, y: number, width: number, height: number) => Promise<SurfaceHit | null>,
  ) {
    this.canvas.className = 'ns-overlay ns-poi-cursor';
    container.appendChild(this.canvas);
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const box = surface.getBoundingClientRect();
      this.pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const leave = () => (this.pointer = null);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerleave', leave);
    this.detach = () => {
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', leave);
    };
    const tick = (now: number) => {
      this.frame = requestAnimationFrame(tick);
      this.draw(now);
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** Visual confirmation of a saved-to-draft point. */
  confirm(hit: SurfaceHit) {
    this.confirmed = { hit, at: performance.now() };
    this.shown = this.target = hit;
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.detach();
    delete this.surface.dataset.placing;
    this.canvas.remove();
  }

  private draw(now: number) {
    const placing = this.placing();
    const rippling = !!this.confirmed && now - this.confirmed.at < 600;
    if (!placing && !rippling) {
      if (!this.active) return;
      this.active = false;
      delete this.surface.dataset.placing;
      this.target = undefined;
      this.shown = null;
      this.asked.key = '';
      this.canvas.getContext('2d')!.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    const width = this.surface.clientWidth;
    const height = this.surface.clientHeight;
    if (!width || !height) return;
    this.active = true;

    // while the view is being dragged, the normal grab cursor takes over
    const dragging = this.surface.dataset.dragging === 'true';
    const pointer = placing && !dragging ? this.pointer : null;
    if (placing && !dragging) this.surface.dataset.placing = 'true';
    else delete this.surface.dataset.placing;

    const pose = this.pose();
    if (pointer) {
      const key = `${pointer.x | 0},${pointer.y | 0}|${pose.position}|${pose.yaw}|${pose.pitch}|${pose.fov}`;
      if (key !== this.asked.key && !this.asked.busy && now - this.asked.at >= QUERY_MS) {
        this.asked = { key, at: now, busy: true };
        void this.query(pointer.x, pointer.y, width, height)
          .then((hit) => (this.target = hit))
          .finally(() => (this.asked.busy = false));
      }
    }

    // glide to the newest answer; jump when it is on a different thing altogether
    if (this.target) {
      const far = !this.shown || Math.hypot(...this.target.point.map((v, i) => v - this.shown!.point[i])) > 0.25 * Math.hypot(...this.target.point.map((v, i) => v - pose.position[i]));
      this.shown = far ? this.target : { point: mix(this.shown!.point, this.target.point, 0.45), normal: unit(mix(this.shown!.normal, this.target.normal, 0.3)) };
    } else if (this.target === null) this.shown = null;

    const ratio = Math.min(devicePixelRatio, 2);
    if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
    }
    const g = this.canvas.getContext('2d')!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    const view = viewOf(pose, width, height);

    /** A circle of about `pixels` radius lying on the surface. */
    const onSurface = (hit: SurfaceHit, pixels: number, from = 0, to = Math.PI * 2) => {
      const n = hit.normal;
      const side = unit(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const other = cross(n, side);
      const depth = view.toCamera(hit.point)[2];
      const focal = Math.max(width, height) / 2 / Math.tan((pose.fov * Math.PI) / 360);
      const radius = (pixels * depth) / focal;
      g.beginPath();
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        const a = from + ((to - from) * i) / steps;
        const p = hit.point.map((v, k) => v + (side[k] * Math.cos(a) + other[k] * Math.sin(a)) * radius) as Vec3Tuple;
        const c = view.toCamera(p);
        if (c[2] <= 1e-4) continue;
        const [x, y] = view.toScreen(c);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
    };
    const stroke = (color: string, lineWidth: number) => {
      // a dark underlay keeps white lines readable on white surfaces
      g.strokeStyle = 'rgba(0,0,0,0.45)';
      g.lineWidth = lineWidth + 2;
      g.stroke();
      g.strokeStyle = color;
      g.lineWidth = lineWidth;
      g.stroke();
    };

    if (this.shown && view.toCamera(this.shown.point)[2] > 1e-4) {
      const hit = this.shown;
      const spin = now / 900;
      onSurface(hit, 26);
      g.fillStyle = 'rgba(255,159,67,0.16)';
      g.fill();
      stroke('rgba(255,255,255,0.95)', 1.5);
      for (let i = 0; i < 3; i++) {
        const a = spin + (i * Math.PI * 2) / 3;
        onSurface(hit, 36 + Math.sin(now / 320) * 2, a, a + 0.7);
        stroke(ACCENT, 2.5);
      }
      const [x, y] = view.toScreen(view.toCamera(hit.point));
      g.beginPath();
      g.arc(x, y, 4.5, 0, Math.PI * 2);
      g.fillStyle = ACCENT;
      g.fill();
      stroke('#fff', 1.5);
    }
    if (rippling) {
      const t = (now - this.confirmed!.at) / 600;
      onSurface(this.confirmed!.hit, 26 + 46 * t);
      g.strokeStyle = `rgba(255,159,67,${1 - t})`;
      g.lineWidth = 3;
      g.stroke();
    }
    if (pointer) {
      const { x, y } = pointer;
      const missing = this.target === null;
      g.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        g.moveTo(x + dx * 5, y + dy * 5);
        g.lineTo(x + dx * 11, y + dy * 11);
      }
      stroke(missing ? '#ff5470' : '#fff', 1.5);
      const label = missing ? 'No surface here' : 'Click to place';
      g.font = '12px system-ui';
      const w = g.measureText(label).width + 16;
      const left = Math.min(x + 18, width - w - 4);
      const top = Math.min(y + 18, height - 26);
      g.fillStyle = 'rgba(20,23,28,0.88)';
      g.beginPath();
      g.roundRect(left, top, w, 22, 6);
      g.fill();
      g.fillStyle = missing ? '#ff9db0' : '#fff';
      g.textBaseline = 'middle';
      g.fillText(label, left + 8, top + 11.5);
    }
  }
}

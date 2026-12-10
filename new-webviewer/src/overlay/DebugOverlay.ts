/**
 * 2D canvas drawn over the splats: collision wireframe, walkable surface, path, markers and
 * the cleanup preview. It shares only the camera pose with the renderer. No depth test.
 */
import type { CameraPose } from '../camera/CameraController';
import { categoryIndex, type SpatialMesh } from '../spatial/types';
import type { Vec3Tuple } from '../utils/math';
import { viewOf } from './projection';

export interface OverlayContent {
  mesh: SpatialMesh | null;
  showCollision: boolean;
  /** Triangle soup of the walkable area. */
  walkable: Float32Array | null;
  path: Vec3Tuple[] | null;
  removed: Float32Array | null;
  marker: { position: Vec3Tuple; ok: boolean } | null;
  pois: { position: Vec3Tuple; label: string }[];
}

const NEAR = 0.05;
const COLORS = ['#35d07f', '#4aa8ff', '#b58cff', '#ffb02e', '#ff5470', '#ffffff'];

export class DebugOverlay {
  private canvas = document.createElement('canvas');
  private frame = 0;
  private drawn = '';
  content: OverlayContent = { mesh: null, showCollision: false, walkable: null, path: null, removed: null, marker: null, pois: [] };
  private version = 0;

  constructor(container: HTMLElement, private pose: () => CameraPose) {
    this.canvas.className = 'ns-overlay';
    container.appendChild(this.canvas);
    const tick = () => {
      this.draw();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  set(patch: Partial<OverlayContent>) {
    Object.assign(this.content, patch);
    this.version++;
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.canvas.remove();
  }

  private draw() {
    const { canvas, content } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const pose = this.pose();
    const key = `${this.version}|${width}x${height}|${pose.position}|${pose.yaw}|${pose.pitch}|${pose.fov}`;
    if (key === this.drawn) return;
    this.drawn = key;

    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const g = canvas.getContext('2d')!;
    g.scale(ratio, ratio);
    const view = viewOf(pose, width, height);

    // clip a camera-space polygon against the near plane
    const clip = (points: Vec3Tuple[], closed: boolean): Vec3Tuple[] => {
      const out: Vec3Tuple[] = [];
      const last = closed ? points.length : points.length - 1;
      for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (a[2] >= NEAR) out.push(a);
        if (i < last && a[2] >= NEAR !== b[2] >= NEAR) {
          const t = (NEAR - a[2]) / (b[2] - a[2]);
          out.push([0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as Vec3Tuple);
        }
      }
      return out;
    };
    const trace = (points: Vec3Tuple[]) => {
      points.forEach((p, i) => {
        const [x, y] = view.toScreen(p);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
    };
    const triangle = (data: Float32Array, i: number) =>
      [0, 3, 6].map((o) => view.toCamera([data[i + o], data[i + o + 1], data[i + o + 2]]));

    if (content.walkable) {
      g.fillStyle = 'rgba(53, 208, 127, 0.28)';
      g.beginPath();
      for (let i = 0; i < content.walkable.length; i += 9) {
        const poly = clip(triangle(content.walkable, i), true);
        if (poly.length < 3) continue;
        trace(poly);
        g.closePath();
      }
      g.fill();
    }

    if (content.showCollision && content.mesh) {
      const { positions, categories } = content.mesh;
      g.lineWidth = 1;
      for (let c = 0; c < COLORS.length; c++) {
        if (c === categoryIndex('floor') && content.walkable) continue;
        g.strokeStyle = COLORS[c];
        g.beginPath();
        for (let t = 0; t < categories.length; t++) {
          if (categories[t] !== c) continue;
          const poly = clip(triangle(positions, t * 9), true);
          if (poly.length < 2) continue;
          trace(poly);
          g.closePath();
        }
        g.stroke();
      }
    }

    if (content.removed) {
      g.fillStyle = '#ff2d55';
      const r = content.removed;
      for (let i = 0; i < r.length; i += 3) {
        const c = view.toCamera([r[i], r[i + 1], r[i + 2]]);
        if (c[2] < NEAR) continue;
        const [x, y] = view.toScreen(c);
        g.fillRect(x - 1.5, y - 1.5, 3, 3);
      }
    }

    if (content.path && content.path.length > 1) {
      g.strokeStyle = '#ff9f43';
      g.lineWidth = 3;
      for (let i = 0; i + 1 < content.path.length; i++) {
        const seg = clip([view.toCamera(content.path[i]), view.toCamera(content.path[i + 1])], false);
        if (seg.length < 2) continue;
        g.beginPath();
        trace(seg);
        g.stroke();
      }
    }

    const dot = (position: Vec3Tuple, color: string, label?: string) => {
      const c = view.toCamera(position);
      if (c[2] < NEAR) return;
      const [x, y] = view.toScreen(c);
      g.strokeStyle = color;
      g.lineWidth = 2.5;
      g.beginPath();
      g.ellipse(x, y, 11, 6, 0, 0, Math.PI * 2);
      g.stroke();
      if (label) {
        g.font = '12px system-ui';
        g.textAlign = 'center';
        g.fillStyle = '#fff';
        g.shadowColor = '#000';
        g.shadowBlur = 4;
        g.fillText(label, x, y - 12);
        g.shadowBlur = 0;
      }
    };
    for (const poi of content.pois) dot(poi.position, '#ffffff', poi.label);
    if (content.marker) dot(content.marker.position, content.marker.ok ? '#ff9f43' : '#ff2d55');
  }
}

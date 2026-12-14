/**
 * The two floor indicators: permanent navigation circles and the one circle under the cursor.
 * Both are rings lying flat on the floor proxy, projected with the same camera as the splats.
 * The canvas takes no pointer events, so it can never get in the way of picking.
 */
import type { CameraPose } from '../camera/CameraController';
import { cellAt, isWalkable, type NavGrid } from '../navigation/navgrid';
import type { Clutter } from '../spatial/clutter';
import type { CollisionWorld } from '../spatial/collision';
import { categoryIndex } from '../spatial/types';
import { clamp, type Vec3Tuple } from '../utils/math';
import { viewOf } from './projection';

export interface FloorPick {
  /** Where a click would walk to. */
  point: Vec3Tuple;
  /** Index of the permanent circle under the cursor, or -1. */
  marker: number;
}

export interface MarkerSource {
  world: CollisionWorld;
  grid: NavGrid;
  markers: Vec3Tuple[];
  /** Furniture, when known: it hides what is behind it. */
  clutter?: Clutter | null;
  /**
   * The mesh's walls only trace the edge of a walkable map (round a table as much as along
   * a real wall), so they must not hide anything.
   */
  openEdges?: boolean;
}

const FLOOR = categoryIndex('floor');
const NEAR = 0.02;
const SEGMENTS = 40;
/** Metres. */
const RADIUS = 0.2;
const CURSOR_RADIUS = 0.24;
/** Pixels around a drawn circle that still count as clicking it: far circles are slivers. */
const SLOP = 12;
const UNIT = Array.from({ length: SEGMENTS }, (_, i) => {
  const a = (i / SEGMENTS) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a)] as const;
});

/** Is the floor point hidden from the eye by a surface or an object? */
function hidden({ world, clutter, openEdges }: MarkerSource, eye: Vec3Tuple, point: Vec3Tuple): boolean {
  // aim just above the floor, so the floor itself does not count
  const p: Vec3Tuple = [point[0], point[1] + world.unitsPerMeter * 0.05, point[2]];
  if (!openEdges) {
    const d = p.map((v, i) => v - eye[i]) as Vec3Tuple;
    if (world.bvh.raycast(eye, d, 0.98, (t) => world.categoryOf(t) !== FLOOR)) return true;
  }
  return clutter?.blocks(eye, p) ?? false;
}

/** The drawn circle under screen pixel (x, y), or -1. */
function markerAt(source: MarkerSource, pose: CameraPose, x: number, y: number, width: number, height: number): number {
  const view = viewOf(pose, width, height);
  const radius = source.world.unitsPerMeter * RADIUS;
  const yaw = (pose.yaw * Math.PI) / 180;
  const side = [Math.cos(yaw) * radius, -Math.sin(yaw) * radius];
  const ahead = [-Math.sin(yaw) * radius, -Math.cos(yaw) * radius];
  let best = -1;
  let nearest = 1;
  source.markers.forEach((m, i) => {
    const project = (dx: number, dz: number) => {
      const c = view.toCamera([m[0] + dx, m[1], m[2] + dz]);
      return c[2] < NEAR ? null : view.toScreen(c);
    };
    const centre = project(0, 0);
    const right = project(side[0], side[1]);
    const far = project(ahead[0], ahead[1]);
    if (!centre || !right || !far) return;
    const rx = Math.hypot(right[0] - centre[0], right[1] - centre[1]) + SLOP;
    const ry = Math.hypot(far[0] - centre[0], far[1] - centre[1]) + SLOP;
    const d = Math.hypot((x - centre[0]) / rx, (y - centre[1]) / ry);
    if (d <= nearest && !hidden(source, pose.position, m)) {
      nearest = d;
      best = i;
    }
  });
  return best;
}

/** The walkable floor seen through screen pixel (x, y), or null for walls, ceiling and voids. */
export function pickFloor(source: MarkerSource, pose: CameraPose, x: number, y: number, width: number, height: number): FloorPick | null {
  const { world, grid, markers } = source;
  const on = markerAt(source, pose, x, y, width, height);
  if (on >= 0) return { point: markers[on], marker: on };
  const hit = world.bvh.raycast(
    pose.position,
    viewOf(pose, width, height).ray(x, y),
    Infinity,
    source.openEdges ? (t) => world.categoryOf(t) === FLOOR : undefined,
  );
  if (!hit || world.categoryOf(hit.triangle) !== FLOOR) return null;
  if (!isWalkable(grid, cellAt(grid, hit.point[0], hit.point[2]))) return null;
  if (source.clutter?.blocks(pose.position, hit.point)) return null;
  const snap = world.unitsPerMeter * CURSOR_RADIUS * 1.25;
  const marker = markers.findIndex((m) => Math.hypot(m[0] - hit.point[0], m[2] - hit.point[2]) < snap);
  if (marker < 0) return { point: hit.point, marker };
  return { point: markers[marker], marker };
}

export class NavMarkers {
  private canvas = document.createElement('canvas');
  private frame = 0;
  private drawn = '';
  private source: MarkerSource | null = null;
  private version = 0;
  private pointer: { x: number; y: number } | null = null;
  private pressed = false;
  /** Per-marker hover amount, 0..1, eased. */
  private glow: number[] = [];
  private last = 0;
  private detach: () => void;
  /** The cursor circle's current floor position (also read by tests). */
  cursor: Vec3Tuple | null = null;

  constructor(
    container: HTMLElement,
    private surface: HTMLElement,
    private pose: () => CameraPose,
    private visible: () => boolean,
  ) {
    this.canvas.className = 'ns-overlay ns-markers';
    container.appendChild(this.canvas);

    const move = (e: PointerEvent) => {
      // touch has no hover: taps go straight to click handling
      if (e.pointerType === 'touch') return;
      const box = surface.getBoundingClientRect();
      this.pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const leave = () => (this.pointer = null);
    const down = () => (this.pressed = true);
    const up = () => (this.pressed = false);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerleave', leave);
    surface.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    this.detach = () => {
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', leave);
      surface.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };

    const tick = (now: number) => {
      this.draw(now);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  set(source: MarkerSource | null) {
    this.source = source;
    this.glow = source ? source.markers.map(() => 0) : [];
    this.cursor = null;
    this.version++;
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.detach();
    this.canvas.remove();
  }

  private draw(now: number) {
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    const { canvas, surface } = this;
    const width = surface.clientWidth;
    const height = surface.clientHeight;
    if (!width || !height) return;
    const source = this.visible() ? this.source : null;
    const pose = this.pose();

    // no cursor circle while dragging the view
    const dragging = this.pressed && surface.dataset.dragging === 'true';
    const pick = source && this.pointer && !dragging ? pickFloor(source, pose, this.pointer.x, this.pointer.y, width, height) : null;
    this.cursor = pick?.point ?? null;
    surface.style.cursor = pick ? 'pointer' : '';

    let animating = false;
    this.glow = this.glow.map((value, i) => {
      const target = pick?.marker === i ? 1 : 0;
      const next = Math.abs(target - value) < 0.01 ? target : value + (target - value) * Math.min(1, dt * 12);
      if (next !== value) animating = true;
      return next;
    });

    const key = `${this.version}|${!!source}|${width}x${height}|${pose.position}|${pose.yaw}|${pose.pitch}|${pose.fov}|${this.cursor}`;
    if (key === this.drawn && !animating) return;
    this.drawn = key;

    const ratio = Math.min(devicePixelRatio, 2);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const g = canvas.getContext('2d')!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    if (!source) return;

    const { world, markers } = source;
    const view = viewOf(pose, width, height);
    const unit = world.unitsPerMeter;

    /** Screen outline of a horizontal circle; null when it reaches behind the camera. */
    const outline = (centre: Vec3Tuple, radius: number) => {
      const points: [number, number][] = [];
      for (const [cx, cz] of UNIT) {
        const c = view.toCamera([centre[0] + cx * radius, centre[1], centre[2] + cz * radius]);
        if (c[2] < NEAR) return null;
        points.push(view.toScreen(c));
      }
      return points;
    };
    const trace = (points: [number, number][]) => {
      points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
    };
    const ring = (centre: Vec3Tuple, radius: number, thickness: number, alpha: number, disc: number) => {
      const outer = outline(centre, radius);
      const inner = outline(centre, radius * (1 - thickness));
      if (!outer || !inner) return;
      // thickness 1 is a solid dot: nothing to cut out
      const hole = thickness < 1;
      if (disc > 0) {
        g.fillStyle = `rgba(255,255,255,${disc})`;
        g.beginPath();
        trace(inner);
        g.fill();
      }
      // a hairline of shade, so a faint white ring is not lost on a white floor
      g.lineWidth = 1;
      g.strokeStyle = `rgba(40,40,40,${alpha * 0.65})`;
      g.beginPath();
      trace(outer);
      if (hole) trace(inner);
      g.stroke();
      g.fillStyle = `rgba(255,255,255,${alpha})`;
      g.beginPath();
      trace(outer);
      if (hole) trace(inner);
      g.fill('evenodd');
    };
    markers.forEach((marker, i) => {
      const distance = Math.hypot(marker[0] - pose.position[0], marker[2] - pose.position[2]) / unit;
      const fade = clamp((18 - distance) / 8, 0, 1);
      if (fade <= 0 || hidden(source, pose.position, marker)) return;
      const glow = this.glow[i] ?? 0;
      ring(marker, unit * RADIUS * (1 + glow * 0.18), 0.2, (0.42 + glow * 0.4) * fade, 0.1 * glow * fade);
    });

    if (this.cursor) {
      // same ring language, told apart by the filled disc and centre dot
      ring(this.cursor, unit * CURSOR_RADIUS, 0.12, 0.7, 0.12);
      ring(this.cursor, unit * CURSOR_RADIUS * 0.22, 1, 0.7, 0);
    }
  }
}

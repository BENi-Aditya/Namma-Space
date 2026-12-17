/** Simple solids for the designed building model: flat-shaded triangles with a colour and a material. */
import type { Point } from './model';
import { areaOf, grow, triangles } from './shape';

/** How a surface is drawn; kept in the colour's fourth byte. */
export const MATERIAL = { plain: 0, wood: 1, tile: 2, grass: 3, carpet: 4, glow: 5, cap: 6, screen: 7, paving: 8, window: 9, stucco: 10, lamp: 11 } as const;
export type Material = keyof typeof MATERIAL;
export type Color = number;
/** Position (3 floats), normal (4 signed bytes), colour and material (4 bytes). */
export const STRIDE = 20;

export class Mesh {
  private data = new ArrayBuffer(STRIDE * 2048);
  private view = new DataView(this.data);
  count = 0;
  private frames: { x: number; y: number; z: number; c: number; s: number; k: number }[] = [{ x: 0, y: 0, z: 0, c: 1, s: 0, k: 1 }];

  bytes() {
    return new Uint8Array(this.data, 0, this.count * STRIDE);
  }

  /** Draw something at (x, y, z), turned by `angle` radians, clockwise on the plan, `k` times its size. */
  at(x: number, y: number, z: number, angle: number, draw: () => void, k = 1) {
    const f = this.frames[this.frames.length - 1];
    const c = Math.cos(angle), s = Math.sin(angle);
    this.frames.push({ x: f.x + (x * f.c - z * f.s) * f.k, y: f.y + y * f.k, z: f.z + (x * f.s + z * f.c) * f.k, c: f.c * c - f.s * s, s: f.s * c + f.c * s, k: f.k * k });
    draw();
    this.frames.pop();
  }

  private corner(p: number[], n: number[], color: Color, material: Material) {
    if ((this.count + 1) * STRIDE > this.data.byteLength) {
      const bigger = new ArrayBuffer(this.data.byteLength * 2);
      new Uint8Array(bigger).set(new Uint8Array(this.data));
      this.data = bigger;
      this.view = new DataView(bigger);
    }
    const f = this.frames[this.frames.length - 1];
    const o = this.count++ * STRIDE;
    this.view.setFloat32(o, f.x + (p[0] * f.c - p[2] * f.s) * f.k, true);
    this.view.setFloat32(o + 4, f.y + p[1] * f.k, true);
    this.view.setFloat32(o + 8, f.z + (p[0] * f.s + p[2] * f.c) * f.k, true);
    this.view.setInt8(o + 12, Math.round((n[0] * f.c - n[2] * f.s) * 127));
    this.view.setInt8(o + 13, Math.round(n[1] * 127));
    this.view.setInt8(o + 14, Math.round((n[0] * f.s + n[2] * f.c) * 127));
    this.view.setUint8(o + 16, (color >> 16) & 255);
    this.view.setUint8(o + 17, (color >> 8) & 255);
    this.view.setUint8(o + 18, color & 255);
    this.view.setUint8(o + 19, MATERIAL[material]);
  }

  /** A flat, convex face seen from the side its normal points to. */
  polygon(points: number[][], normal: number[], color: Color, material: Material = 'plain') {
    for (let i = 1; i < points.length - 1; i++) for (const p of [points[0], points[i], points[i + 1]]) this.corner(p, normal, color, material);
  }

  /** Rings with the same number of corners, one above the other, closed on top. */
  loft(rings: { poly: Point[]; y: number }[], color: Color, material: Material = 'plain', top: { color?: Color; material?: Material } = {}) {
    for (let r = 0; r + 1 < rings.length; r++) {
      const low = rings[r], high = rings[r + 1];
      const sign = areaOf(low.poly) > 0 ? -1 : 1;
      low.poly.forEach((a, i) => {
        const j = (i + 1) % low.poly.length;
        const b = low.poly[j], c = high.poly[j], d = high.poly[i];
        const e = [b[0] - a[0], 0, b[1] - a[1]], up = [d[0] - a[0], high.y - low.y, d[1] - a[1]];
        const n = [e[1] * up[2] - e[2] * up[1], e[2] * up[0] - e[0] * up[2], e[0] * up[1] - e[1] * up[0]];
        const l = (Math.hypot(...n) || 1) * sign;
        this.polygon([[a[0], low.y, a[1]], [b[0], low.y, b[1]], [c[0], high.y, c[1]], [d[0], high.y, d[1]]], n.map((v) => v / l), color, material);
      });
    }
    const { poly, y } = rings[rings.length - 1];
    for (const i of triangles(poly)) this.corner([poly[i][0], y, poly[i][1]], [0, 1, 0], top.color ?? color, top.material ?? material);
  }

  prism(poly: Point[], y0: number, y1: number, color: Color, material: Material = 'plain', top?: { color?: Color; material?: Material }) {
    this.loft([{ poly, y: y0 }, { poly, y: y1 }], color, material, top);
  }

  /** A box standing on `y`, centred on x and z. `soft` rounds its top edges off. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: Color, material: Material = 'plain', soft = 0) {
    const poly: Point[] = [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]];
    if (!soft) this.prism(poly, y, y + h, color, material);
    else this.loft([{ poly, y }, { poly, y: y + h - soft }, { poly: grow(poly, -soft), y: y + h }], color, material);
  }

  tube(x: number, y: number, z: number, r: number, h: number, color: Color, sides = 12, top = r) {
    this.loft([{ poly: ring(x, z, r, sides), y }, { poly: ring(x, z, top, sides), y: y + h }], color);
  }

  ball(x: number, y: number, z: number, r: number, color: Color, squash = 1, sides = 9) {
    this.loft([-0.85, -0.45, 0.05, 0.5, 0.85].map((t) => ({ poly: ring(x, z, r * Math.sqrt(1 - t * t), sides), y: y + r * squash * (1 + t) })), color);
  }
}

export const ring = (x: number, z: number, r: number, sides: number): Point[] =>
  Array.from({ length: sides }, (_, i) => [x + r * Math.cos((i / sides) * Math.PI * 2), z + r * Math.sin((i / sides) * Math.PI * 2)]);

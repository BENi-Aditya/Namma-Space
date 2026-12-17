/**
 * Furniture for the designed building model. Every piece stands on y = 0, centred, with its
 * back towards -z and its front towards +z. Illustrations, not a record of what is there.
 */
import type { Color, Mesh } from './mesh';

const WOOD = 0xb98a5c, DARK = 0x2b2f36, WHITE = 0xf2f0eb, STEEL = 0xa9b0b8, LEAF = 0x5f8f52;
const HALF = Math.PI / 2;

export interface Piece {
  w: number;
  d: number;
  /** Meant to stand against a wall. */
  wall?: boolean;
  draw(m: Mesh): void;
}

export const plant = (tall = 1.3): Piece => ({ w: 0.6, d: 0.6, draw(m) {
  m.tube(0, 0, 0, 0.2, 0.42, 0xe3ddd2, 10, 0.27);
  m.ball(0, 0.4, 0, 0.36, LEAF, tall * 0.62, 7);
  m.ball(0.14, 0.62, 0.1, 0.24, 0x79a866, tall * 0.7, 6);
} });

export const tree = (m: Mesh, size: number, tone: number) => {
  const leaf = [0x6f9a58, 0x5d8a50, 0x86a75e, 0x4f7d4c][tone % 4];
  m.tube(0, 0, 0, 0.13 * size, 1.5 * size, 0x7a5d43, 7, 0.08 * size);
  m.ball(0, 1.1 * size, 0, 1.05 * size, leaf, 0.95, 8);
  m.ball(0.45 * size, 1.9 * size, 0.2 * size, 0.7 * size, leaf + 0x0a0a06, 0.9, 7);
};

export const person = (shirt: Color): Piece => ({ w: 0.5, d: 0.5, draw(m) {
  m.tube(0, 0, 0, 0.13, 0.78, 0x3a4252, 8, 0.15);
  m.tube(0, 0.78, 0, 0.17, 0.6, shirt, 8, 0.19);
  m.ball(0, 1.42, 0, 0.14, 0xd8a582, 1, 8);
} });

export const seat = (m: Mesh, color: Color) => {
  m.box(0, 0, 0.02, 0.4, 0.32, 0.36, DARK);
  m.box(0, 0.32, 0.05, 0.5, 0.13, 0.46, color, 'plain', 0.04);
  m.box(0, 0.38, -0.22, 0.5, 0.58, 0.12, color, 'plain', 0.04);
};

const chair = (m: Mesh, color: Color) => {
  m.tube(0, 0, 0, 0.2, 0.05, DARK, 8, 0.05);
  m.box(0, 0.05, 0, 0.06, 0.38, 0.06, STEEL);
  m.box(0, 0.42, 0, 0.46, 0.08, 0.46, color, 'plain', 0.03);
  m.box(0, 0.5, -0.2, 0.44, 0.45, 0.07, color, 'plain', 0.03);
};

const table = (m: Mesh, w: number, d: number, h: number, color: Color) => {
  for (const x of [-1, 1]) for (const z of [-1, 1]) m.box(x * (w / 2 - 0.07), 0, z * (d / 2 - 0.07), 0.07, h - 0.06, 0.07, DARK);
  m.box(0, h - 0.06, 0, w, 0.06, d, color);
};

const monitor = (m: Mesh, w = 0.6) => {
  m.box(0, 0, 0, 0.22, 0.03, 0.18, DARK);
  m.box(0, 0, 0, 0.05, 0.2, 0.05, DARK);
  m.box(0, 0.14, -0.01, w, 0.38, 0.05, DARK);
  m.box(0, 0.17, 0.02, w - 0.06, 0.32, 0.03, 0x5fa8e8, 'screen');
};

export const sofa = (color: Color, w = 2.1): Piece => ({ w, d: 0.95, wall: true, draw(m) {
  m.box(0, 0.1, 0, w, 0.3, 0.9, color, 'plain', 0.05);
  m.box(0, 0.36, -0.34, w, 0.46, 0.24, color, 'plain', 0.07);
  for (const s of [-1, 1]) m.box(s * (w / 2 - 0.1), 0.2, 0, 0.2, 0.42, 0.9, color, 'plain', 0.06);
  const n = Math.max(1, Math.round((w - 0.4) / 0.8));
  for (let i = 0; i < n; i++) m.box((i - (n - 1) / 2) * ((w - 0.44) / n), 0.38, 0.08, (w - 0.48) / n, 0.14, 0.64, color + 0x0c0c0c, 'plain', 0.05);
} });

/** A sofa, two armchairs and a low table on a rug. */
export const lounge = (color: Color, rug: Color): Piece => ({ w: 3.4, d: 3.2, draw(m) {
  m.box(0, 0, 0, 3.3, 0.025, 3, rug, 'carpet');
  m.at(0, 0.02, -1, 0, () => sofa(color).draw(m));
  for (const s of [-1, 1]) m.at(s * 1.15, 0.02, 0.75, s * HALF, () => sofa(0xd9a05b, 0.95).draw(m));
  m.tube(0, 0.02, 0.3, 0.46, 0.34, WOOD, 14, 0.5);
  m.tube(0.1, 0.36, 0.25, 0.1, 0.12, 0xffffff, 8);
} });

export const reception = (accent: Color): Piece => ({ w: 4.2, d: 1.9, draw(m) {
  m.box(0, 0, 0.5, 3.9, 1.08, 0.5, WHITE, 'plain', 0.03);
  m.box(0, 0.1, 0.77, 3.7, 0.5, 0.05, accent);
  m.box(0, 0.68, 0.77, 3.7, 0.06, 0.04, 0xffd9a0, 'glow');
  m.box(-1.75, 0, -0.2, 0.4, 1.08, 1, WHITE, 'plain', 0.03);
  m.box(0, 1.08, 0.5, 4, 0.05, 0.62, WOOD, 'wood');
  for (const x of [-0.8, 0.8]) {
    m.at(x, 0.72, 0.15, Math.PI, () => monitor(m));
    m.at(x, 0, -0.5, 0, () => chair(m, DARK));
  }
} });

/** A workbench with a screen and parts on it. */
export const bench = (accent: Color): Piece => ({ w: 2.6, d: 1.7, draw(m) {
  m.at(0, 0, -0.2, 0, () => {
    table(m, 2.5, 0.85, 0.9, 0xe9e6df);
    m.box(0, 1.2, -0.32, 2.5, 0.05, 0.28, accent);
    for (const x of [-1.2, 1.2]) m.box(x, 0.9, -0.36, 0.05, 0.32, 0.05, STEEL);
    m.at(-0.55, 0.9, -0.05, 0, () => monitor(m));
    m.box(0.5, 0.9, 0, 0.42, 0.16, 0.3, accent);
    m.tube(0.95, 0.9, 0.1, 0.09, 0.22, 0xe0a23c, 8);
  });
  for (const x of [-0.6, 0.6]) m.at(x, 0, 0.55, Math.PI, () => chair(m, DARK));
} });

export const robotArm: Piece = { w: 1.5, d: 1.5, draw(m) {
  const orange = 0xf08a24;
  m.box(0, 0, 0, 1.3, 0.16, 1.3, 0xe7c64a);
  m.box(0, 0.16, 0, 1.1, 0.03, 1.1, DARK);
  m.tube(0, 0.19, 0, 0.3, 0.3, DARK, 12);
  m.tube(0, 0.49, 0, 0.24, 0.2, orange, 12);
  const arm = (a: number[], b: number[], r: number, color: Color) => {
    for (let i = 0; i <= 7; i++) m.ball(a[0] + ((b[0] - a[0]) * i) / 7, a[1] + ((b[1] - a[1]) * i) / 7 - r, a[2] + ((b[2] - a[2]) * i) / 7, r, color, 1, 7);
  };
  arm([0, 0.8, 0], [-0.3, 1.5, 0.1], 0.13, orange);
  arm([-0.3, 1.5, 0.1], [0.45, 1.75, 0.2], 0.1, orange);
  arm([0.45, 1.75, 0.2], [0.55, 1.35, 0.25], 0.07, DARK);
} };

/** A drone over its landing pad. */
export const drone: Piece = { w: 1.5, d: 1.5, draw(m) {
  m.tube(0, 0, 0, 0.7, 0.05, 0xf3f1ea, 24);
  m.tube(0, 0.05, 0, 0.5, 0.01, 0xf08a24, 24);
  m.tube(0, 0.06, 0, 0.38, 0.01, 0xf3f1ea, 24);
  m.box(0, 1.35, 0, 0.36, 0.14, 0.26, DARK, 'plain', 0.04);
  m.box(0, 1.35, 0.14, 0.1, 0.08, 0.04, 0x7fd4ff, 'glow');
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    for (let i = 1; i <= 4; i++) m.box(x * i * 0.1, 1.4, z * i * 0.1, 0.09, 0.05, 0.09, DARK);
    m.tube(x * 0.43, 1.46, z * 0.43, 0.24, 0.02, 0xc9d2da, 14);
  }
} };

export const meeting = (accent: Color): Piece => ({ w: 3.2, d: 2.5, draw(m) {
  m.box(0, 0, 0, 3.1, 0.02, 2.4, 0xb9c0c9, 'carpet');
  table(m, 2.2, 1, 0.75, WOOD);
  for (const x of [-0.7, 0, 0.7]) {
    m.at(x, 0, -0.8, 0, () => chair(m, accent));
    m.at(x, 0, 0.8, Math.PI, () => chair(m, accent));
  }
  m.box(0.2, 0.75, 0, 0.34, 0.02, 0.24, DARK);
} });

/** Rows of desks facing a board. */
export const classroom = (accent: Color): Piece => ({ w: 4.2, d: 4.4, draw(m) {
  m.box(0, 0.5, -2.08, 3, 1.3, 0.07, WHITE);
  m.box(0, 0.56, -2.03, 2.88, 1.18, 0.05, 0x2f5d50);
  for (const z of [-0.6, 1]) for (const x of [-1.3, 0, 1.3]) {
    m.at(x, 0, z, 0, () => table(m, 1.05, 0.5, 0.72, WOOD));
    m.at(x, 0, z + 0.55, Math.PI, () => chair(m, accent));
  }
} });

export const office = (accent: Color): Piece => ({ w: 3, d: 2.6, draw(m) {
  for (const s of [-1, 1]) m.at(0, 0, s * 0.42, s < 0 ? Math.PI : 0, () => {
    table(m, 2.8, 0.8, 0.74, 0xe9e2d6);
    for (const x of [-0.7, 0.7]) {
      m.at(x, 0.74, -0.2, 0, () => monitor(m, 0.55));
      m.at(x, 0, 0.6, Math.PI, () => chair(m, accent));
    }
  });
  m.box(0, 0.74, 0, 2.8, 0.4, 0.05, accent);
} });

export const vending: Piece = { w: 1, d: 0.85, wall: true, draw(m) {
  m.box(0, 0, 0, 0.95, 1.9, 0.78, 0xc7402d, 'plain', 0.04);
  m.box(-0.12, 0.6, 0.38, 0.58, 1.15, 0.05, 0xbfe6ff, 'screen');
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m.box(-0.33 + c * 0.14, 0.68 + r * 0.27, 0.42, 0.09, 0.16, 0.03, [0xf2b134, 0x4cb06a, 0xe85d4a, 0x3f7fd0][(r + c) % 4]);
  m.box(-0.12, 0.22, 0.38, 0.58, 0.2, 0.04, DARK);
  m.box(0.34, 1, 0.38, 0.14, 0.3, 0.04, DARK);
} };

export const lift: Piece = { w: 2.2, d: 1.1, wall: true, draw(m) {
  m.box(0, 0, -0.1, 2.1, 2.3, 0.8, 0xd8dade, 'plain', 0.03);
  for (const s of [-1, 1]) m.box(s * 0.4, 0.04, 0.32, 0.77, 1.95, 0.06, 0x8f99a5);
  m.box(0, 2.02, 0.32, 1.7, 0.07, 0.07, 0xffc46b, 'glow');
  m.box(0.95, 1, 0.31, 0.1, 0.2, 0.05, 0xffc46b, 'glow');
} };

/** Two cubicles under a coloured sign. */
export const washroom = (sign: Color): Piece => ({ w: 1.9, d: 1.5, wall: true, draw(m) {
  m.box(0, 0, 0, 1.85, 0.03, 1.4, 0xc6dde6, 'tile');
  m.box(0, 0, -0.68, 1.85, 1.5, 0.07, WHITE);
  for (const x of [-0.9, 0, 0.9]) m.box(x, 0, -0.15, 0.06, 1.5, 1.05, WHITE);
  for (const x of [-0.45, 0.45]) {
    m.tube(x, 0, -0.2, 0.15, 0.36, 0xffffff, 10, 0.19);
    m.box(x, 0.3, -0.5, 0.36, 0.4, 0.18, 0xffffff, 'plain', 0.03);
  }
  m.box(0, 1.5, 0.3, 0.5, 0.5, 0.07, sign, 'glow');
  m.box(0, 1.62, 0.35, 0.1, 0.16, 0.03, 0xffffff);
  m.box(0, 1.82, 0.35, 0.09, 0.09, 0.03, 0xffffff);
} });

export const cabinet = (accent: Color): Piece => ({ w: 1.8, d: 0.6, wall: true, draw(m) {
  m.box(0, 0, 0, 1.75, 1.35, 0.5, 0xd9cdb9);
  for (const x of [-0.58, 0, 0.58]) {
    m.box(x, 0.08, 0.26, 0.52, 1.18, 0.03, accent);
    m.box(x + 0.17, 0.6, 0.29, 0.04, 0.18, 0.03, WHITE);
  }
} });

export const shelf: Piece = { w: 1.9, d: 0.5, wall: true, draw(m) {
  m.box(0, 0, -0.18, 1.85, 1.5, 0.05, WOOD);
  for (const x of [-0.9, 0.9]) m.box(x, 0, 0, 0.05, 1.5, 0.4, WOOD);
  for (const y of [0.05, 0.52, 1, 1.45]) m.box(0, y, 0, 1.85, 0.05, 0.4, WOOD);
  const books = [0xd0644a, 0x3f6f9f, 0xe0b24f, 0x5b8c6a, 0x8a5a83, 0xe8e2d4];
  for (let r = 0; r < 3; r++) for (let i = 0; i < 11; i++) if ((i * 7 + r * 5) % 6) m.box(-0.8 + i * 0.16, 0.1 + r * 0.475, 0, 0.11, 0.26 + ((i * 3 + r) % 4) * 0.03, 0.26, books[(i + r * 2) % 6]);
} };

export const tv: Piece = { w: 2.2, d: 0.6, wall: true, draw(m) {
  m.box(0, 0, 0, 2.1, 0.42, 0.45, WOOD, 'wood');
  m.box(0, 0.62, -0.1, 1.6, 0.9, 0.06, DARK);
  m.box(0, 0.66, -0.06, 1.52, 0.82, 0.04, 0x4d86c8, 'screen');
} };

export const cafe = (accent: Color): Piece => ({ w: 1.9, d: 1.9, draw(m) {
  m.tube(0, 0, 0, 0.28, 0.04, DARK, 10);
  m.tube(0, 0, 0, 0.05, 0.72, DARK, 8);
  m.tube(0, 0.72, 0, 0.48, 0.05, WHITE, 18);
  for (let i = 0; i < 3; i++) m.at(0, 0, 0, (i / 3) * Math.PI * 2, () => m.at(0, 0, -0.75, 0, () => chair(m, accent)));
} });

export const settee = (accent: Color): Piece => ({ w: 2, d: 0.7, draw(m) {
  m.box(0, 0, 0, 1.6, 0.1, 0.4, DARK);
  m.box(0, 0.08, 0, 1.9, 0.34, 0.6, accent, 'plain', 0.06);
} });

export const planter: Piece = { w: 2.2, d: 0.8, draw(m) {
  m.box(0, 0, 0, 2.1, 0.45, 0.7, 0xe3ddd2, 'plain', 0.03);
  for (const [x, r] of [[-0.75, 0.3], [-0.25, 0.36], [0.3, 0.32], [0.78, 0.28]]) m.ball(x, 0.36, 0.04, r, r > 0.31 ? LEAF : 0x7aa763, 1.15, 7);
} };

export const podium = (m: Mesh) => {
  m.box(0, 0, 0, 0.6, 1.05, 0.4, WOOD, 'wood');
  m.box(0, 1.05, 0, 0.7, 0.06, 0.5, 0x8a623d);
};

export const tableTennis: Piece = { w: 2.8, d: 1.6, draw(m) {
  for (const x of [-1, 1]) m.box(x, 0, 0, 0.08, 0.7, 1.2, DARK);
  m.box(0, 0.7, 0, 2.74, 0.06, 1.52, 0x2c5f9e);
  m.box(0, 0.76, 0, 2.74, 0.005, 0.03, WHITE);
  m.box(0, 0.76, 0, 0.03, 0.16, 1.7, WHITE);
} };

export const piano: Piece = { w: 1.6, d: 1.2, wall: true, draw(m) {
  m.box(0, 0, -0.2, 1.5, 1.2, 0.4, 0x23201f, 'plain', 0.03);
  m.box(0, 0.62, 0.14, 1.5, 0.12, 0.36, 0x23201f);
  m.box(0, 0.74, 0.18, 1.36, 0.02, 0.2, WHITE);
  m.box(0, 0.1, 0.75, 0.8, 0.36, 0.3, DARK, 'plain', 0.04);
} };

export const keyboard: Piece = { w: 1.3, d: 0.6, draw(m) {
  for (const x of [-0.4, 0.4]) m.box(x, 0, 0, 0.05, 0.8, 0.4, STEEL);
  m.box(0, 0.8, 0, 1.25, 0.08, 0.36, DARK);
  m.box(0, 0.88, 0.05, 1.15, 0.015, 0.2, WHITE);
} };

export const drums: Piece = { w: 1.9, d: 1.6, draw(m) {
  const red = 0xb8342f, skin = 0xf4efe6, brass = 0xe0b24f;
  for (const [x, y, z, r, h] of [[0, 0.05, 0.2, 0.34, 0.5], [-0.6, 0.3, 0.1, 0.2, 0.3], [0.62, 0.2, -0.1, 0.24, 0.4], [-0.25, 0.62, 0, 0.17, 0.2], [0.25, 0.62, 0, 0.17, 0.2]]) {
    m.tube(x, y, z, r, h, red, 14);
    m.tube(x, y + h, z, r, 0.02, skin, 14);
  }
  for (const [x, z] of [[-0.85, 0.35], [0.85, 0.4]]) { m.tube(x, 0, z, 0.02, 1.15, STEEL, 6); m.tube(x, 1.15, z, 0.26, 0.02, brass, 16); }
  m.tube(0, 0, -0.6, 0.18, 0.45, DARK, 10);
} };

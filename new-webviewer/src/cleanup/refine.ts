import { eraseStroke, type EraseStroke, type Quaternion, type SplatColumns } from './eraser';

// Store shrinkage in thousandths of log scale. Overlapping strokes take the
// stronger adjustment, so repeated passes cannot progressively punch holes.
export function correctedDC(dc: number, delta: number, amount: number) {
  return dc + delta * Math.min(1, amount / 155) / (255 * 0.28209479177387814);
}

export function refineStroke(s: SplatColumns & { opacity: ArrayLike<number> }, rotation: Quaternion,
  stroke: EraseStroke, hidden: Uint8Array, strength: number, photo?: Int8Array) {
  const front = new Map<number, number>();
  const hits: number[] = [];
  let width = 0;
  eraseStroke(s, rotation, stroke, hidden, (i, cell, depth, pixels, distance, cols) => {
    width = cols;
    if (s.opacity[i] > -1.7 && depth < (front.get(cell) ?? Infinity)) front.set(cell, depth);
    if (photo || pixels > 0.65) hits.push(i, cell, depth, pixels, distance);
  });
  const rows: number[] = [], values: number[] = [];
  for (let k = 0; k < hits.length; k += 5) {
    const i = hits[k], cell = hits[k+1], depth = hits[k+2];
    const surface = front.get(cell);
    if (!surface || Math.abs(depth - surface) > surface * 0.035) continue;
    const edge = [cell-width, cell+width, cell-1, cell+1].some(n =>
      Math.abs((front.get(n) ?? surface) - surface) > surface * 0.06);
    const feather = Math.min(1, (1 - hits[k+4] / stroke.radius) * 4);
    const supported = photo && (photo[i*3] || photo[i*3+1] || photo[i*3+2]);
    const blur = Math.max(supported ? .85 : 0, Math.min(1, (hits[k+3] - 0.65) / 3));
    const amount = Math.round(strength * feather * blur * (edge ? 255 : 180));
    if (amount > 0) { rows.push(i); values.push(amount); }
  }
  return { rows: Uint32Array.from(rows), values: Uint8Array.from(values) };
}

export class Refinements {
  get paints() { return this.past.flatMap(op=>op.paint ? [op.paint] : []); }
  comparing = false;
  private past: (ReturnType<typeof refineStroke> & {paint?:import('./counter').Paint})[] = [];
  private future: typeof this.past = [];
  amount: Uint8Array | null = null;
  get count() { return this.past.length; }
  get canRedo() { return !!this.future.length; }
  constructor(private render: (amount: Uint8Array | null) => void) {}
  add(change: ReturnType<typeof refineStroke>, count: number, paint?: import('./counter').Paint) {
    if (!paint && !change.rows.length) return false;
    this.amount ??= new Uint8Array(count);
    this.past.push({...change,paint});
    this.future = [];
    this.refresh();
    return true;
  }
  undo() {
    if (this.count) this.future.push(this.past.pop()!);
    this.refresh();
  }
  redo() {
    if (this.canRedo) this.past.push(this.future.pop()!);
    this.refresh();
  }
  refresh(original = false) {
    this.comparing = original;
    const mask = this.amount;
    if (!mask) return;
    mask.fill(0);
    for (const { rows, values } of this.past) rows.forEach((i, j) => {
      mask[i] = Math.max(mask[i], values[j]);
    });
    this.render(original ? null : mask);
  }
}

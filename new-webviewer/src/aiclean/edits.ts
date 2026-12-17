/**
 * What has been erased, as a history that can be walked back and forth. Each erase is one
 * operation holding the rows it removed (engine order). An operation can be switched off
 * ("restored") and on again without touching the others, and every step can be undone.
 * Pure: no renderer, no file.
 */
export interface EditOp {
  id: number;
  label: string;
  /** Rows removed, in the engine's order. */
  rows: Uint32Array;
  /** Off: its rows are back on screen. */
  active: boolean;
}

type Step = { kind: 'erase'; op: EditOp } | { kind: 'toggle'; ids: number[] };

export class EditStack {
  private list: EditOp[] = [];
  private undone: Step[] = [];
  private done: Step[] = [];
  private next = 1;

  get ops(): readonly EditOp[] {
    return this.list;
  }

  get canUndo() {
    return this.done.length > 0;
  }

  get canRedo() {
    return this.undone.length > 0;
  }

  /** Rows on screen that are gone: those of every operation switched on. */
  get erased() {
    let n = 0;
    for (const op of this.list) if (op.active) n += op.rows.length;
    return n;
  }

  erase(label: string, rows: Uint32Array): EditOp {
    const op: EditOp = { id: this.next++, label, rows, active: true };
    this.list.push(op);
    this.done.push({ kind: 'erase', op });
    this.undone = [];
    return op;
  }

  /** Bring an operation's splats back (or erase them again). */
  toggle(id: number): boolean {
    if (!this.list.some((op) => op.id === id)) return false;
    this.flip(id);
    this.done.push({ kind: 'toggle', ids: [id] });
    this.undone = [];
    return true;
  }

  /** Bring everything back; one step to undo. */
  restoreAll(): boolean {
    const on = this.list.filter((op) => op.active);
    if (!on.length) return false;
    for (const op of on) this.flip(op.id);
    this.done.push({ kind: 'toggle', ids: on.map((op) => op.id) });
    this.undone = [];
    return true;
  }

  undo(): boolean {
    const step = this.done.pop();
    if (!step) return false;
    if (step.kind === 'erase') this.list = this.list.filter((op) => op !== step.op);
    else step.ids.forEach((id) => this.flip(id));
    this.undone.push(step);
    return true;
  }

  redo(): boolean {
    const step = this.undone.pop();
    if (!step) return false;
    if (step.kind === 'erase') this.list.push(step.op);
    else step.ids.forEach((id) => this.flip(id));
    this.done.push(step);
    return true;
  }

  clear() {
    this.list = [];
    this.undone = [];
    this.done = [];
  }

  /** One byte per row: 1 where an operation switched on removed it. */
  mask(count: number, into?: Uint8Array): Uint8Array {
    const out = into ?? new Uint8Array(count);
    for (const op of this.list) if (op.active) for (const row of op.rows) out[row] = 1;
    return out;
  }

  private flip(id: number) {
    const op = this.list.find((o) => o.id === id);
    if (op) op.active = !op.active;
  }
}

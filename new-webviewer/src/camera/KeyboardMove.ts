/** Held W A S D keys. Movement itself happens per frame in the NavigationController. */
export interface MoveIntent {
  /** -1..1; positive is forward. */
  forward: number;
  /** -1..1; positive is right. */
  right: number;
  run: boolean;
}

const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
/** Typing or working in one of these must not walk. */
const UI = 'input, select, textarea, [contenteditable], .ns-panel, .ns-poi, .ns-plan, [role="dialog"]';

/** Diagonals are normalized so they are no faster than straight lines. */
export function intentOf(held: ReadonlySet<string>, run = false): MoveIntent {
  const forward = Number(held.has('KeyW')) - Number(held.has('KeyS'));
  const right = Number(held.has('KeyD')) - Number(held.has('KeyA'));
  const length = Math.hypot(forward, right) || 1;
  return { forward: forward / length, right: right / length, run };
}

export function attachKeys(onChange: (intent: MoveIntent) => void): () => void {
  const held = new Set<string>();
  let run = false;
  const emit = () => onChange(intentOf(held, run));

  const down = (e: KeyboardEvent) => {
    run = e.shiftKey;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as Element | null)?.closest?.(UI)) return;
    if (KEYS.has(e.code)) {
      e.preventDefault();
      held.add(e.code);
    }
    emit();
  };
  const up = (e: KeyboardEvent) => {
    run = e.shiftKey;
    held.delete(e.code);
    emit();
  };
  const clear = () => {
    held.clear();
    emit();
  };

  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', clear);
  document.addEventListener('focusin', clearOnUi);
  function clearOnUi(e: FocusEvent) {
    if ((e.target as Element | null)?.closest?.(UI)) clear();
  }
  return () => {
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', clear);
    document.removeEventListener('focusin', clearOnUi);
  };
}

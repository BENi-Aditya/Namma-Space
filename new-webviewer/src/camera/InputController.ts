import type { CameraController } from './CameraController';

type PointerState = { x: number; y: number; button: number };

/** A press that stays within this many pixels, released quickly, is a click. */
const CLICK_SLOP = 6;
const CLICK_MS = 450;

/**
 * Translates pointer and wheel events on one element into camera commands.
 * The camera moves only while a pointer is held down (or the wheel turns);
 * bare mouse movement does nothing.
 */
export function attachInput(
  element: HTMLElement,
  camera: CameraController,
  /** A click (not a drag), in element pixels. */
  onClick?: (x: number, y: number) => void,
): () => void {
  const pointers = new Map<number, PointerState>();

  /** The current press, while it can still count as a click. */
  let press: { id: number; x: number; y: number; time: number } | null = null;

  const size = () => {
    camera.viewportWidth = element.clientWidth;
    camera.viewportHeight = element.clientHeight;
  };

  const down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button > 2) return;
    e.preventDefault();
    size();
    element.focus({ preventScroll: true });
    element.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
    press =
      pointers.size === 1 && e.button === 0 && !e.shiftKey
        ? { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp }
        : null;
    element.dataset.dragging = 'true';
  };

  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    // a release can be lost (e.g. over a native dialog); never keep dragging without a button
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      release(e);
      return;
    }
    // hold the view still until the press is clearly a drag, so a click does not nudge it
    if (press) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < CLICK_SLOP) return;
      press = null;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (pointers.size === 1) {
      if (p.button === 0 && !e.shiftKey) camera.rotate(dx, dy);
      else camera.pan(dx, dy);
      p.x = e.clientX;
      p.y = e.clientY;
      return;
    }
    // two fingers: pinch moves, drag pans
    const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)![1];
    const before = Math.hypot(p.x - other.x, p.y - other.y);
    const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
    camera.zoom((after - before) * 2.5);
    camera.pan(dx / 2, dy / 2);
    p.x = e.clientX;
    p.y = e.clientY;
  };

  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId);
    if (pointers.size === 0) delete element.dataset.dragging;
  };

  const up = (e: PointerEvent) => {
    if (press && press.id === e.pointerId && e.timeStamp - press.time < CLICK_MS) {
      const box = element.getBoundingClientRect();
      onClick?.(e.clientX - box.left, e.clientY - box.top);
    }
    press = null;
    release(e);
  };

  const releaseAll = () => {
    press = null;
    pointers.clear();
    delete element.dataset.dragging;
  };

  const wheel = (e: WheelEvent) => {
    e.preventDefault(); // the page must not scroll or browser-zoom
    size();
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? element.clientHeight : 1;
    // Shift+wheel is reported as horizontal scroll by some browsers
    const delta = -(e.deltaY || e.deltaX) * unit;
    if (e.shiftKey) camera.zoomLens(delta);
    else if (e.ctrlKey) camera.zoom(delta * 6); // trackpad pinch sends small ctrl+wheel deltas
    else camera.zoom(delta);
  };

  const menu = (e: Event) => e.preventDefault();

  element.addEventListener('pointerdown', down);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', release);
  element.addEventListener('lostpointercapture', release);
  element.addEventListener('wheel', wheel, { passive: false });
  element.addEventListener('contextmenu', menu);
  window.addEventListener('blur', releaseAll);

  return () => {
    element.removeEventListener('pointerdown', down);
    element.removeEventListener('pointermove', move);
    element.removeEventListener('pointerup', up);
    element.removeEventListener('pointercancel', release);
    element.removeEventListener('lostpointercapture', release);
    element.removeEventListener('wheel', wheel);
    element.removeEventListener('contextmenu', menu);
    window.removeEventListener('blur', releaseAll);
  };
}

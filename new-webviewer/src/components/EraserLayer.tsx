import { useEffect, useRef } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';

/**
 * Catches the pointer while the eraser is on: left-drag paints, and the stroke is erased on
 * release. Right-drag, middle-drag and the wheel still move the view, so blobs can be reached
 * from any side without putting the brush down.
 */
export function EraserLayer({ session, radius, minSize }: { session: ViewerSession; radius: number; minSize: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settings = useRef({ radius, minSize });
  settings.current = { radius, minSize };

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    let path: number[] | null = null;
    let view: { x: number; y: number; pan: boolean } | null = null;
    let cursor: [number, number] | null = null;

    const draw = () => {
      const ratio = devicePixelRatio || 1;
      const [w, h] = [canvas.clientWidth, canvas.clientHeight];
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, w, h);
      const r = settings.current.radius;
      if (path) {
        g.strokeStyle = g.fillStyle = 'rgba(255, 70, 90, 0.38)';
        g.lineWidth = r * 2;
        g.lineCap = g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(path[0], path[1]);
        // a single click must leave a dot
        g.lineTo(path[0] + 0.01, path[1]);
        for (let i = 2; i < path.length; i += 2) g.lineTo(path[i], path[i + 1]);
        g.stroke();
      }
      if (cursor) {
        g.strokeStyle = '#ff8d9b';
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(cursor[0], cursor[1], r, 0, 7);
        g.stroke();
      }
    };
    const at = (e: PointerEvent): [number, number] => {
      const box = canvas.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    const down = (e: PointerEvent) => {
      e.preventDefault();
      if (path || view) return;
      canvas.setPointerCapture(e.pointerId);
      if (e.button === 0) {
        session.camera.halt();
        path = at(e);
      } else view = { x: e.clientX, y: e.clientY, pan: e.button === 1 || e.shiftKey };
      cursor = at(e);
      draw();
    };
    const move = (e: PointerEvent) => {
      cursor = at(e);
      if (path) {
        const n = path.length;
        // a point every few pixels is plenty
        if (Math.hypot(cursor[0] - path[n - 2], cursor[1] - path[n - 1]) >= 3) path.push(...cursor);
      } else if (view) {
        const [dx, dy] = [e.clientX - view.x, e.clientY - view.y];
        if (view.pan) session.camera.pan(dx, dy);
        else session.camera.rotate(dx, dy);
        view = { ...view, x: e.clientX, y: e.clientY };
      }
      draw();
    };
    const up = () => {
      const done = path;
      path = view = null;
      draw();
      if (done) session.eraseAlong(done, settings.current.radius, settings.current.minSize, canvas.clientWidth, canvas.clientHeight);
    };
    const cancel = () => {
      path = view = null;
      draw();
    };
    const leave = () => {
      if (path || view) return;
      cursor = null;
      draw();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // the view must hold still while a stroke is being painted
      if (path) return;
      session.camera.zoom(-(e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 33 : 1));
    };
    const menu = (e: Event) => e.preventDefault();
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('contextmenu', menu);
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('contextmenu', menu);
    };
  }, [session]);

  return <canvas ref={ref} className="ns-eraser" aria-label="Eraser. Left-drag to erase, right-drag to turn the view." />;
}

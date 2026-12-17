import { useEffect, useRef } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';

export type AiTool = 'click' | 'brush' | 'refine';

/**
 * Catches the pointer while AI Clean is open. A click selects the object under it (Alt-click
 * takes it out of the selection); a drag turns the view, so the model can be moved around between
 * clicks. With the brush, a left drag paints more splats into the selection. Right-drag turns the
 * view, the middle button or Shift pans, the wheel zooms: the same as the eraser.
 */
export function AiCleanLayer({ session, tool, radius, strength = 0.7 }: { session: ViewerSession; tool: AiTool; radius: number; strength?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settings = useRef({ tool, radius, strength });
  settings.current = { tool, radius, strength };

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    let path: number[] | null = null;
    let drag: { x: number; y: number; pan: boolean; moved: number; start: [number, number]; alt: boolean; button: number } | null = null;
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
      const brush = settings.current.tool !== 'click';
      const r = brush ? settings.current.radius : 9;
      if (path) {
        g.strokeStyle = g.fillStyle = 'rgba(255, 60, 140, 0.35)';
        g.lineWidth = r * 2;
        g.lineCap = g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(path[0], path[1]);
        g.lineTo(path[0] + 0.01, path[1]);
        for (let i = 2; i < path.length; i += 2) g.lineTo(path[i], path[i + 1]);
        g.stroke();
      }
      if (cursor) {
        const minus = drag?.alt;
        g.strokeStyle = minus ? '#9fd4ff' : '#ff7ab8';
        g.lineWidth = 1.8;
        g.beginPath();
        g.arc(cursor[0], cursor[1], r, 0, 7);
        g.stroke();
        if (!brush) {
          // a plus (add) or a minus (take out) in the ring
          g.beginPath();
          g.moveTo(cursor[0] - 4, cursor[1]);
          g.lineTo(cursor[0] + 4, cursor[1]);
          if (!minus) {
            g.moveTo(cursor[0], cursor[1] - 4);
            g.lineTo(cursor[0], cursor[1] + 4);
          }
          g.stroke();
        }
      }
    };
    const at = (e: PointerEvent): [number, number] => {
      const box = canvas.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    const down = (e: PointerEvent) => {
      e.preventDefault();
      if (path || drag) return;
      canvas.setPointerCapture(e.pointerId);
      cursor = at(e);
      session.camera.halt();
      if (e.button === 0 && settings.current.tool !== 'click' && !e.altKey && !e.shiftKey) path = [...cursor];
      else drag = { x: e.clientX, y: e.clientY, pan: e.button === 1 || e.shiftKey, moved: 0, start: cursor, alt: e.altKey || e.ctrlKey, button: e.button };
      draw();
    };
    const move = (e: PointerEvent) => {
      cursor = at(e);
      if (path) {
        const n = path.length;
        if (Math.hypot(cursor[0] - path[n - 2], cursor[1] - path[n - 1]) >= 3) path.push(...cursor);
      } else if (drag) {
        const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
        drag.moved += Math.abs(dx) + Math.abs(dy);
        // a click that wobbles a little is still a click
        if (drag.moved > 6 || drag.button !== 0) {
          if (drag.pan) session.camera.pan(dx, dy);
          else session.camera.rotate(dx, dy);
        }
        drag.x = e.clientX;
        drag.y = e.clientY;
      }
      draw();
    };
    const up = () => {
      const stroke = path;
      const click = drag && drag.button === 0 && drag.moved <= 6 ? drag : null;
      path = drag = null;
      draw();
      if (stroke && settings.current.tool === 'refine') session.refine(stroke, settings.current.radius, canvas.clientWidth, canvas.clientHeight, settings.current.strength);
      else if (stroke) session.ai.paint(stroke, settings.current.radius, canvas.clientWidth, canvas.clientHeight);
      else if (click && settings.current.tool !== 'refine') session.ai.prompt(click.start[0], click.start[1], canvas.clientWidth, canvas.clientHeight, !click.alt);
    };
    const cancel = () => {
      path = drag = null;
      draw();
    };
    const leave = () => {
      if (path || drag) return;
      cursor = null;
      draw();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (path) return;
      session.camera.zoom(-(e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 33 : 1));
    };
    const menu = (e: Event) => e.preventDefault();
    // a bare Alt press would otherwise move focus to the browser's menu bar
    const keys = (e: KeyboardEvent) => {
      if (cursor && e.key === 'Alt') e.preventDefault();
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('contextmenu', menu);
    window.addEventListener('keydown', keys);
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('contextmenu', menu);
      window.removeEventListener('keydown', keys);
    };
  }, [session]);

  return <canvas ref={ref} className="ns-eraser" aria-label={tool === 'refine' ? 'Brush to refine the visible surface' : 'AI Clean selection'} />;
}

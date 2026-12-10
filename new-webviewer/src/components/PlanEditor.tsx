/** Draw rooms, doors, obstacles and restricted areas over a top-down view of the scan. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';
import type { FloorPlan, PlanShape, ShapeType } from '../spatial/types';

const COLORS: Record<ShapeType, string> = { room: '#4aa8ff', door: '#35d07f', obstacle: '#ffb02e', restricted: '#ff5470' };
const HELP: Record<ShapeType, string> = {
  room: 'Trace the inside face of a room’s walls.',
  door: 'Draw a small rectangle that overlaps the two rooms it connects.',
  obstacle: 'Outline furniture or pillars.',
  restricted: 'Outline areas nobody should enter.',
};

export function PlanEditor({ session, onClose }: { session: ViewerSession; onClose(): void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const samples = useMemo(() => session.worldSamples(), [session]);
  const levels = useMemo(() => session.levelEstimate(), [session]);
  const existing = session.geometry.plan;

  const [floorY, setFloorY] = useState(existing?.floorY ?? levels?.floorY ?? -1);
  const [ceilingY, setCeilingY] = useState(existing?.ceilingY ?? levels?.ceilingY ?? 1);
  const [roomHeight, setRoomHeight] = useState(existing ? (existing.ceilingY - existing.floorY) / existing.unitsPerMeter : 3);
  const [shapes, setShapes] = useState<PlanShape[]>(existing?.shapes ?? []);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [tool, setTool] = useState<ShapeType>('room');
  const [obstacleHeight, setObstacleHeight] = useState(1);
  const [view, setView] = useState(() => {
    const s = session.camera.getTargetPose().position;
    return { x: s[0], z: s[2], span: session.camera.sceneScale * 2 };
  });
  const [size, setSize] = useState({ width: 600, height: 400 });
  const drag = useRef<{ x: number; y: number; moved: boolean; button: number } | null>(null);

  const unitsPerMeter = Math.max(1e-3, (ceilingY - floorY) / roomHeight);
  const scale = Math.min(size.width, size.height) / view.span;
  const toScreen = ([x, z]: [number, number]): [number, number] => [size.width / 2 + (x - view.x) * scale, size.height / 2 + (z - view.z) * scale];
  const toWorld = (sx: number, sy: number): [number, number] => [view.x + (sx - size.width / 2) / scale, view.z + (sy - size.height / 2) / scale];

  useEffect(() => {
    const canvas = canvasRef.current!;
    const observer = new ResizeObserver(() => setSize({ width: canvas.clientWidth, height: canvas.clientHeight }));
    observer.observe(canvas);
    canvas.focus();
    return () => observer.disconnect();
  }, []);

  // wheel needs a non-passive listener to stop page scrolling
  useEffect(() => {
    const canvas = canvasRef.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      setView((v) => ({ ...v, span: Math.max(0.01, v.span * Math.exp(e.deltaY * 0.001)) }));
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    canvas.width = size.width;
    canvas.height = size.height;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#05070a';
    g.fillRect(0, 0, size.width, size.height);
    if (samples) {
      // density of splats between floor and ceiling; walls show as bright lines
      const low = floorY + (ceilingY - floorY) * 0.2;
      const high = floorY + (ceilingY - floorY) * 0.85;
      g.fillStyle = 'rgba(210, 220, 235, 0.22)';
      for (let i = 0; i < samples.length; i += 3) {
        if (samples[i + 1] < low || samples[i + 1] > high) continue;
        const [x, y] = toScreen([samples[i], samples[i + 2]]);
        if (x >= 0 && y >= 0 && x < size.width && y < size.height) g.fillRect(x, y, 1.5, 1.5);
      }
    }
    const polygon = (points: [number, number][], color: string, closed: boolean) => {
      g.beginPath();
      points.forEach((p, i) => {
        const [x, y] = toScreen(p);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
      if (closed) {
        g.closePath();
        g.fillStyle = `${color}33`;
        g.fill();
      }
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = color;
      for (const p of points) {
        const [x, y] = toScreen(p);
        g.fillRect(x - 3, y - 3, 6, 6);
      }
    };
    shapes.forEach((s) => polygon(s.points, COLORS[s.type], true));
    if (draft.length) polygon(draft, COLORS[tool], false);
    // the camera
    const pose = session.camera.getTargetPose();
    const [cx, cy] = toScreen([pose.position[0], pose.position[2]]);
    const a = (pose.yaw * Math.PI) / 180;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.arc(cx, cy, 5, 0, Math.PI * 2);
    g.moveTo(cx, cy);
    g.lineTo(cx - Math.sin(a) * 18, cy - Math.cos(a) * 18);
    g.stroke();
  });

  const closeDraft = () => {
    if (draft.length < 3) return;
    const shape: PlanShape = { type: tool, points: draft };
    if (tool === 'obstacle') shape.height = obstacleHeight * unitsPerMeter;
    setShapes([...shapes, shape]);
    setDraft([]);
  };

  const click = (sx: number, sy: number) => {
    if (draft.length >= 3) {
      const [fx, fy] = toScreen(draft[0]);
      if (Math.hypot(sx - fx, sy - fy) < 10) return closeDraft();
    }
    setDraft([...draft, toWorld(sx, sy)]);
  };

  const plan = (): FloorPlan => ({ version: 1, floorY, ceilingY, unitsPerMeter, shapes });
  const valid = shapes.some((s) => s.type === 'room') && ceilingY > floorY;
  const step = Number(((ceilingY - floorY) / 100 || 0.01).toPrecision(1));
  const number = (label: string, value: number, set: (v: number) => void, by: number) => (
    <label>
      {label}
      <input type="number" step={by} value={Number(value.toFixed(3))} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && set(e.target.valueAsNumber)} />
    </label>
  );

  return (
    <div className="ns-editor" role="dialog" aria-label="Floor plan editor">
      <div className="ns-editor-bar">
        {(Object.keys(COLORS) as ShapeType[]).map((t) => (
          <button key={t} aria-pressed={tool === t} style={{ borderColor: tool === t ? COLORS[t] : undefined }} onClick={() => { setTool(t); setDraft([]); }}>
            <i style={{ background: COLORS[t] }} />
            {t}
          </button>
        ))}
        <button disabled={draft.length < 3} onClick={closeDraft}>Close shape</button>
        <button disabled={!draft.length && !shapes.length} onClick={() => (draft.length ? setDraft(draft.slice(0, -1)) : setShapes(shapes.slice(0, -1)))}>Undo</button>
        {number('Floor Y', floorY, setFloorY, step)}
        {number('Ceiling Y', ceilingY, setCeilingY, step)}
        {number('Room height (m)', roomHeight, (v) => v > 0 && setRoomHeight(v), 0.1)}
        {tool === 'obstacle' && number('Obstacle height (m)', obstacleHeight, setObstacleHeight, 0.1)}
        <span className="ns-grow" />
        <button onClick={onClose}>Cancel</button>
        <button className="ns-primary" disabled={!valid} onClick={() => { session.applyPlan(plan()); onClose(); }}>Use this plan</button>
      </div>
      <canvas
        ref={canvasRef}
        tabIndex={0}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') closeDraft();
          else if (e.key === 'Backspace') setDraft(draft.slice(0, -1));
          else if (e.key === 'Escape') (draft.length ? setDraft([]) : onClose());
        }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.focus();
          drag.current = { x: e.clientX, y: e.clientY, moved: false, button: e.button };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          drag.current = { ...d, x: e.clientX, y: e.clientY, moved: true };
          setView((v) => ({ ...v, x: v.x - dx / scale, z: v.z - dy / scale }));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.moved || d.button !== 0) return;
          const box = e.currentTarget.getBoundingClientRect();
          click(e.clientX - box.left, e.clientY - box.top);
        }}
      />
      <p>
        {HELP[tool]} Click to add corners, click the first corner or press Enter to close. Drag to pan, scroll to zoom.
        {levels && ` Floor / ceiling were suggested from the scan (${levels.floorY.toFixed(2)} / ${levels.ceilingY.toFixed(2)}); check them.`}
      </p>
    </div>
  );
}

/** Draw rooms, doors, obstacles and restricted areas over a top-down view of the scan. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';
import { navGridTriangles } from '../navigation/navgrid';
import { colorOf } from '../pois/model';
import { planTransform } from '../spatial/planView';
import { usePois } from './PoiPanel';
import type { FloorPlan, PlanShape, ShapeType } from '../spatial/types';

const COLORS: Record<ShapeType, string> = { room: '#4aa8ff', door: '#35d07f', obstacle: '#ffb02e', restricted: '#ff5470' };
const HELP: Record<ShapeType, string> = {
  room: 'Trace the inside face of a room’s walls.',
  door: 'Draw a small rectangle that overlaps the two rooms it connects.',
  obstacle: 'Outline furniture or pillars.',
  restricted: 'Outline areas nobody should enter.',
};

/** `draw`: trace walls and obstacles. `pois`: find and select locations on the same map. */
export function PlanEditor({ session, view: purpose, onClose }: { session: ViewerSession; view: 'draw' | 'pois'; onClose(): void }) {
  const poiState = usePois(session);
  const [hover, setHover] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const samples = useMemo(() => session.worldSamples(), [session]);
  const existing = session.geometry.plan;
  const initial = useMemo(() => existing ?? session.planDefaults(), [session, existing]);
  /** The walkable area in use now, as [x0, z0, x1, z1] strips, to trace against. */
  const current = useMemo(() => {
    const grid = session.navigation.grid;
    const t = grid ? navGridTriangles(grid) : new Float32Array(0);
    const strips: [number, number, number, number][] = [];
    for (let i = 0; i < t.length; i += 18) strips.push([t[i], t[i + 2], t[i + 6], t[i + 8]]);
    return strips;
  }, [session]);

  const [floorY, setFloorY] = useState(initial.floorY);
  const [ceilingY, setCeilingY] = useState(initial.ceilingY);
  // the scale is its own value: correcting a height must not change how tall the visitor is
  const [unitsPerMeter, setUnitsPerMeter] = useState(initial.unitsPerMeter);
  const [shapes, setShapes] = useState<PlanShape[]>(existing?.shapes ?? []);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [tool, setTool] = useState<ShapeType>('room');
  const [obstacleHeight, setObstacleHeight] = useState(1);
  const [view, setView] = useState(() => {
    const bounds = session.geometry.world?.bounds;
    if (bounds) {
      const { min, max } = bounds;
      return { x: (min[0] + max[0]) / 2, z: (min[2] + max[2]) / 2, span: Math.max(max[0] - min[0], max[2] - min[2]) * 1.2 };
    }
    const s = session.walkPose().position;
    return { x: s[0], z: s[2], span: session.camera.sceneScale * 2 };
  });
  const [size, setSize] = useState({ width: 600, height: 400 });
  const drag = useRef<{ x: number; y: number; moved: boolean; button: number } | null>(null);

  const roomHeight = (ceilingY - floorY) / unitsPerMeter;
  const background = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const version = useRef(0);
  const { scale, toScreen, toWorld } = planTransform(view, size.width, size.height);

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

  /** Splats between floor and ceiling, as x,z pairs. */
  const slice = useMemo(() => {
    const out: number[] = [];
    const low = floorY + (ceilingY - floorY) * 0.2;
    const high = floorY + (ceilingY - floorY) * 0.85;
    for (let i = 0; samples && i < samples.length; i += 3) {
      if (samples[i + 1] >= low && samples[i + 1] <= high) out.push(samples[i], samples[i + 2]);
    }
    return new Float32Array(out);
  }, [samples, floorY, ceilingY]);

  // everything but the camera marker, redrawn only when it changes
  useEffect(() => {
    const canvas = background.current;
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    const g = canvas.getContext('2d')!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#05070a';
    g.fillRect(0, 0, size.width, size.height);
    g.fillStyle = 'rgba(53, 208, 127, 0.16)';
    for (const [x0, z0, x1, z1] of current) {
      const [ax, ay] = toScreen([x0, z0]);
      const [bx, by] = toScreen([x1, z1]);
      g.fillRect(ax, ay, bx - ax + 0.5, by - ay + 0.5);
    }
    // splat density; walls show as bright lines
    g.fillStyle = 'rgba(210, 220, 235, 0.22)';
    for (let i = 0; i < slice.length; i += 2) {
      const [x, y] = toScreen([slice[i], slice[i + 1]]);
      if (x >= 0 && y >= 0 && x < size.width && y < size.height) g.fillRect(x, y, 1.5, 1.5);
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
    // the same world x/z as everything else on this map
    for (const poi of session.pois.visible()) {
      const [x, y] = toScreen([poi.position[0], poi.position[2]]);
      const chosen = poi.id === poiState.selected;
      g.fillStyle = colorOf(poi.category);
      g.strokeStyle = chosen ? '#fff' : '#05070a';
      g.lineWidth = chosen ? 3 : 1.5;
      g.beginPath();
      g.arc(x, y, chosen ? 7 : 5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      if (chosen || poi.id === hover) {
        g.font = '12px system-ui';
        g.textAlign = 'center';
        g.fillStyle = '#fff';
        g.shadowColor = '#000';
        g.shadowBlur = 4;
        g.fillText(poi.name, x, y - 12);
        g.shadowBlur = 0;
      }
    }
    version.current++;
  }, [size, view, slice, current, shapes, draft, tool, poiState, hover]);

  /** The location drawn under a canvas position. */
  const poiAt = (sx: number, sy: number) =>
    session.pois.visible().find((p) => {
      const [x, y] = toScreen([p.position[0], p.position[2]]);
      return Math.hypot(sx - x, sy - y) < 10;
    })?.id ?? null;

  // the camera marker follows the camera, also while it moves on its own
  useEffect(() => {
    let frame = 0;
    let drawn = '';
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const canvas = canvasRef.current!;
      const layer = background.current;
      if (!layer.width || !layer.height) return;
      const pose = session.camera.mode === 'look' ? session.camera.getPose() : session.walkPose();
      const key = `${version.current}|${pose.position}|${pose.yaw}`;
      if (key === drawn) return;
      drawn = key;
      if (canvas.width !== layer.width || canvas.height !== layer.height) {
        canvas.width = layer.width;
        canvas.height = layer.height;
      }
      const g = canvas.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(layer, 0, 0);
      const ratio = layer.width / size.width;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      const [cx, cy] = toScreen([pose.position[0], pose.position[2]]);
      const a = (pose.yaw * Math.PI) / 180;
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(cx, cy, 5, 0, Math.PI * 2);
      g.moveTo(cx, cy);
      g.lineTo(cx - Math.sin(a) * 18, cy - Math.cos(a) * 18);
      g.stroke();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [session, size, view]);

  const closeDraft = () => {
    if (draft.length < 3) return;
    const shape: PlanShape = { type: tool, points: draft };
    if (tool === 'obstacle') shape.height = obstacleHeight * unitsPerMeter;
    setShapes([...shapes, shape]);
    setDraft([]);
  };

  const click = (sx: number, sy: number) => {
    if (purpose === 'pois') return session.pois.select(poiAt(sx, sy));
    if (draft.length >= 3) {
      const [fx, fy] = toScreen(draft[0]);
      if (Math.hypot(sx - fx, sy - fy) < 10) return closeDraft();
    }
    setDraft([...draft, toWorld(sx, sy)]);
  };

  // an outline that only needs closing counts: using the plan closes it
  const all: PlanShape[] = draft.length >= 3 ? [...shapes, { type: tool, points: draft, ...(tool === 'obstacle' && { height: obstacleHeight * unitsPerMeter }) }] : shapes;
  const plan = (): FloorPlan => ({ version: 1, floorY, ceilingY, unitsPerMeter, shapes: all });
  const missing = !all.some((s) => s.type === 'room') ? 'First draw a room: click at least 3 corners on the map.' : ceilingY <= floorY ? 'Ceiling Y must be above Floor Y.' : '';
  const step = Number(((ceilingY - floorY) / 100 || 0.01).toPrecision(1));
  const number = (label: string, value: number, set: (v: number) => void, by: number) => (
    <label>
      {label}
      <input type="number" step={by} value={Number(value.toFixed(3))} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && set(e.target.valueAsNumber)} />
    </label>
  );

  return (
    <div className="ns-editor" role="dialog" aria-label={purpose === 'pois' ? 'Floor plan' : 'Floor plan editor'}>
      {purpose === 'pois' && (
        <div className="ns-editor-bar">
          <strong>Locations on the floor plan</strong>
          <select aria-label="Filter by category" value={poiState.category} onChange={(e) => session.pois.setCategory(e.target.value)}>
            <option value="">All categories</option>
            {[...new Set(poiState.pois.map((p) => p.category))].sort().map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          {poiState.selected && <span>{poiState.pois.find((p) => p.id === poiState.selected)?.name}</span>}
          <span className="ns-grow" />
          <button onClick={onClose}>Close</button>
        </div>
      )}
      {purpose === 'draw' && <div className="ns-editor-bar">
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
        {number('Room height (m)', roomHeight, (v) => v > 0 && ceilingY > floorY && setUnitsPerMeter((ceilingY - floorY) / v), 0.1)}
        {tool === 'obstacle' && number('Obstacle height (m)', obstacleHeight, setObstacleHeight, 0.1)}
        <span className="ns-grow" />
        <button onClick={onClose}>Cancel</button>
        {missing && <small className="ns-warn">{missing}</small>}
        <button className="ns-primary" disabled={!!missing} title={missing} onClick={() => { session.applyPlan(plan()); onClose(); }}>Use this plan</button>
      </div>}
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
          if (!d) {
            const box = e.currentTarget.getBoundingClientRect();
            return setHover(poiAt(e.clientX - box.left, e.clientY - box.top));
          }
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
        {purpose === 'pois' ? 'Hover a dot for its name, click to select it.' : `${HELP[tool]} Click to add corners, click the first corner or press Enter to close.`} Drag to pan, scroll to zoom.
        {current.length > 0 && ' Green: where you can walk now.'}
        {purpose === 'draw' && !existing && ' Floor and ceiling are suggestions that keep you at your current height; check them.'}
      </p>
    </div>
  );
}

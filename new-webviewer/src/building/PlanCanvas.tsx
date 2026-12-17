/**
 * The floor plan: one floor of the building from above, in metres. This edits where spaces
 * stand, never what is inside them.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointer } from 'react';
import { colorOf } from '../pois/model';
import { useEditor, type EditorStore } from './EditorStore';
import { Icon } from './icons';
import {
  alignTo, boxOf, changeInstance, connectionsOf, cornersOf, extentOf, instanceOf, isPortal, localToPlan,
  planToLocal, poiAt, poiOnPlan, type Box, type Building, type End, type Instance, type Point, type Space,
} from './model';

/** The existing Model Editor, where POIs are made. Its changes are read again on return. */
export const openModelEditor = (modelId: string) => window.open(`viewer.html?edit=1&model=${encodeURIComponent(modelId)}`, '_blank', 'noopener');

/** World point at the centre of the canvas, and pixels per metre. */
interface View {
  x: number;
  y: number;
  ppm: number;
}

export interface PlanOptions {
  snap: boolean;
  guides: boolean;
  /** Show the floor underneath, to line storeys up. */
  below: boolean;
}

const GRID = 0.5;
const round = (v: number, step: number) => Math.round(v / step) * step;
const tidyNumber = (v: number) => Math.round(v * 1000) / 1000;
const normal = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** One metre-scale picture of a space: its scan from above, clipped to what was scanned. */
export function SpaceArt({ space, box }: { space: Space; box: Box }) {
  const path = space.outline.map((poly) => `M${poly.map((p) => p.join(' ')).join('L')}Z`).join('');
  return (
    <>
      {space.image ? (
        <image href={space.image} x={-space.width / 2} y={-space.depth / 2} width={space.width} height={space.depth} preserveAspectRatio="none" className="se-art" />
      ) : (
        <rect x={box.x - box.w / 2} y={box.y - box.d / 2} width={box.w} height={box.d} className="se-blank" />
      )}
      <path d={path} className="se-outline" vectorEffect="non-scaling-stroke" />
    </>
  );
}

type Drag = { move(e: PointerEvent, at: Point): void; end?(e: PointerEvent): void; cursor?: string };

interface Props {
  store: EditorStore;
  options: PlanOptions;
  /** A model being dragged in from the library, in client pixels. */
  incoming: { modelId: string; x: number; y: number } | null;
  /** Tells the sidebar where a drop would land; null when outside the canvas. */
  dropTarget: React.RefObject<((x: number, y: number) => Point | null) | null>;
  fitSignal: number;
}

export function PlanCanvas({ store, options, incoming, dropTarget, fitSignal }: Props) {
  const { building, floorId, selection, tool, connectFrom, spaces } = useEditor(store);
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, ppm: 14 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [cursor, setCursor] = useState<string | null>(null);
  const [pointer, setPointer] = useState<Point | null>(null);
  const [hoverSpace, setHoverSpace] = useState<string | null>(null);
  const [editingBox, setEditingBox] = useState<string | null>(null);
  const dragging = useRef<(() => void) | null>(null);

  const { pois } = store;
  const level = building.floors.findIndex((f) => f.id === floorId);
  const here = building.instances.filter((i) => i.floorId === floorId);
  const below = options.below && level > 0 ? building.instances.filter((i) => i.floorId === building.floors[level - 1].id && i.visible) : [];
  const selectedId = selection?.kind === 'instance' ? selection.id : null;
  const selected = here.find((i) => i.id === selectedId);

  const toScreen = ([x, y]: Point): Point => [size.w / 2 + (x - view.x) * view.ppm, size.h / 2 + (y - view.y) * view.ppm];
  const toPlan = useCallback((clientX: number, clientY: number): Point => {
    const r = ref.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [v.x + (clientX - r.left - r.width / 2) / v.ppm, v.y + (clientY - r.top - r.height / 2) / v.ppm];
  }, []);

  useLayoutEffect(() => {
    const el = ref.current!;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    dropTarget.current = (x, y) => {
      const r = ref.current?.getBoundingClientRect();
      return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? toPlan(x, y) : null;
    };
    return () => {
      dropTarget.current = null;
    };
  }, [dropTarget, toPlan]);

  const fit = useCallback(() => {
    const el = ref.current;
    if (!el || !el.clientWidth) return;
    const state = store.get();
    let list = state.building.instances.filter((i) => i.floorId === state.floorId);
    if (!list.length) list = state.building.instances;
    if (!list.length) return setView({ x: 0, y: 0, ppm: 14 });
    const e = list.map((i) => extentOf(i, store.space(i.modelId)));
    const x0 = Math.min(...e.map((v) => v.x0)), x1 = Math.max(...e.map((v) => v.x1));
    const y0 = Math.min(...e.map((v) => v.y0)), y1 = Math.max(...e.map((v) => v.y1));
    const ppm = Math.min((el.clientWidth - 140) / Math.max(x1 - x0, 4), (el.clientHeight - 170) / Math.max(y1 - y0, 4), 60);
    setView({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, ppm: Math.max(ppm, 1) });
  }, [store]);

  // once the placed models' sizes are known, and whenever asked
  const measured = building.instances.every((i) => spaces.has(i.modelId));
  const first = useRef(true);
  useEffect(() => {
    if (measured && size.w && first.current) {
      first.current = false;
      fit();
    }
  }, [measured, size.w, fit]);
  useEffect(() => {
    if (fitSignal) fit();
  }, [fitSignal, fit]);

  // a wheel listener React cannot register as non-passive
  useEffect(() => {
    const el = ref.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = toPlan(e.clientX, e.clientY);
      setView((v) => {
        const unit = e.deltaMode === 1 ? 33 : 1;
        const ppm = Math.min(200, Math.max(1, v.ppm * Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0014))));
        const k = v.ppm / ppm;
        return { ppm, x: at[0] + (v.x - at[0]) * k, y: at[1] + (v.y - at[1]) * k };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [toPlan]);

  useEffect(() => () => dragging.current?.(), []);
  useEffect(() => setEditingBox((id) => (id === selectedId ? id : null)), [selectedId]);

  /** Follow the pointer until it is released, wherever it goes. */
  const start = (drag: Drag) => {
    dragging.current?.();
    if (drag.cursor) setCursor(drag.cursor);
    const move = (e: PointerEvent) => drag.move(e, toPlan(e.clientX, e.clientY));
    const stop = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      dragging.current = null;
      setCursor(null);
      setGuides({ x: null, y: null });
      store.endGesture();
    };
    const end = (e: PointerEvent) => {
      stop();
      drag.end?.(e);
    };
    dragging.current = stop;
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  };

  const pan = (e: ReactPointer, onClick?: () => void) => {
    const from = { x: e.clientX, y: e.clientY, view: viewRef.current };
    let moved = false;
    start({
      cursor: 'grabbing',
      move: (m) => {
        if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 4) return;
        moved = true;
        setView({ ...from.view, x: from.view.x - (m.clientX - from.x) / from.view.ppm, y: from.view.y - (m.clientY - from.y) / from.view.ppm });
      },
      end: () => !moved && onClick?.(),
    });
  };

  const moveSpace = (e: ReactPointer, i: Instance) => {
    const from = toPlan(e.clientX, e.clientY);
    const press = { x: e.clientX, y: e.clientY };
    const key = `move:${i.id}:${e.timeStamp}`;
    const space = store.space(i.modelId);
    const others = here.filter((o) => o.id !== i.id && o.visible).map((o) => extentOf(o, store.space(o.modelId)));
    let moved = false;
    start({
      cursor: 'grabbing',
      move: (m, at) => {
        if (!moved && Math.hypot(m.clientX - press.x, m.clientY - press.y) < 4) return;
        moved = true;
        let x = i.x + at[0] - from[0], y = i.y + at[1] - from[1];
        const free = m.altKey;
        const match = options.guides && !free ? alignTo(extentOf({ ...i, x, y }, space), others, 8 / viewRef.current.ppm) : { dx: 0, dy: 0, x: null, y: null };
        x = match.x !== null ? x + match.dx : options.snap && !free ? round(x, GRID) : x;
        y = match.y !== null ? y + match.dy : options.snap && !free ? round(y, GRID) : y;
        setGuides({ x: match.x, y: match.y });
        store.edit((b) => changeInstance(b, i.id, { x: tidyNumber(x), y: tidyNumber(y) }), key);
      },
    });
  };

  const rotateSpace = (e: ReactPointer, i: Instance) => {
    const from = toPlan(e.clientX, e.clientY);
    const a0 = Math.atan2(from[1] - i.y, from[0] - i.x);
    const key = `rotate:${i.id}:${e.timeStamp}`;
    start({
      cursor: 'grabbing',
      move: (m, at) => {
        let r = i.rotation + ((Math.atan2(at[1] - i.y, at[0] - i.x) - a0) * 180) / Math.PI;
        if (m.shiftKey || (options.snap && !m.altKey)) r = round(r, 15);
        store.edit((b) => changeInstance(b, i.id, { rotation: Math.round(normal(r) * 10) / 10 }), key);
      },
    });
  };

  const scaleSpace = (e: ReactPointer, i: Instance, corner: Point) => {
    // the opposite corner stays where it is
    const box = boxOf(i, store.space(i.modelId));
    const opposite: Point = [2 * box.x - corner[0], 2 * box.y - corner[1]];
    const pin = localToPlan(i, opposite);
    const full = Math.hypot(...localToPlan(i, corner).map((v, k) => v - pin[k]));
    const key = `scale:${i.id}:${e.timeStamp}`;
    start({
      move: (_, at) => {
        const scale = Math.min(20, Math.max(0.05, Math.round(((i.scale * Math.hypot(at[0] - pin[0], at[1] - pin[1])) / full) * 1000) / 1000));
        const shifted = localToPlan({ ...i, scale }, opposite);
        store.edit((b) => changeInstance(b, i.id, { scale, x: tidyNumber(i.x + pin[0] - shifted[0]), y: tidyNumber(i.y + pin[1] - shifted[1]) }), key);
      },
    });
  };

  const resizeBox = (e: ReactPointer, i: Instance, side: 0 | 1 | 2 | 3) => {
    const box = boxOf(i, store.space(i.modelId));
    const edge = { x0: box.x - box.w / 2, x1: box.x + box.w / 2, y0: box.y - box.d / 2, y1: box.y + box.d / 2 };
    const key = `box:${i.id}:${e.timeStamp}`;
    start({
      move: (_, at) => {
        const [lx, ly] = planToLocal(i, at);
        const n = { ...edge };
        if (side === 0) n.y0 = Math.min(ly, edge.y1 - 0.5);
        if (side === 1) n.x1 = Math.max(lx, edge.x0 + 0.5);
        if (side === 2) n.y1 = Math.max(ly, edge.y0 + 0.5);
        if (side === 3) n.x0 = Math.min(lx, edge.x1 - 0.5);
        const next = { x: (n.x0 + n.x1) / 2, y: (n.y0 + n.y1) / 2, w: n.x1 - n.x0, d: n.y1 - n.y0 };
        store.edit((b) => changeInstance(b, i.id, { footprint: next }), key);
      },
    });
  };

  const onSpace = (e: ReactPointer, i: Instance) => {
    if (e.button !== 0) return pan(e);
    e.stopPropagation();
    if (tool === 'connect') return pan(e, () => store.tell('Click a POI to connect. POIs are made in the Model Editor.', true));
    store.select({ kind: 'instance', id: i.id });
    if (i.locked) pan(e);
    else moveSpace(e, i);
  };

  const onPoi = (e: ReactPointer, end: End) => {
    if (e.button !== 0) return pan(e);
    e.stopPropagation();
    if (tool === 'connect') return store.pickEnd(end);
    store.select({ kind: 'poi', ...end });
  };

  // ---- drawing ------------------------------------------------------------------

  const place = (i: Instance) => {
    const [x, y] = toScreen([i.x, i.y]);
    return `translate(${x} ${y}) rotate(${i.rotation}) scale(${i.scale * view.ppm})`;
  };
  const step = [0.5, 1, 2, 5, 10, 20, 50].find((s) => s * view.ppm >= 14) ?? 100;
  const major = step * (step === 0.5 || step === 5 || step === 50 ? 10 : 5);
  const gridOf = (s: number) => {
    const [x, y] = toScreen([0, 0]);
    const p = s * view.ppm;
    return { x: ((x % p) + p) % p, y: ((y % p) + p) % p, p };
  };
  const fine = gridOf(step), coarse = gridOf(major);
  const bar = [0.5, 1, 2, 5, 10, 20, 50, 100].find((s) => s * view.ppm >= 60) ?? 200;

  const ghost = incoming && size.w ? store.space(incoming.modelId) : null;
  const ghostAt = incoming && dropTarget.current?.(incoming.x, incoming.y);
  const pending = connectFrom && poiAt(building, pois, connectFrom);
  const pendingInstance = connectFrom && instanceOf(building, connectFrom.instanceId);

  return (
    <div className="se-plan">
      <svg
        ref={ref}
        className="se-svg"
        data-tool={tool}
        style={cursor ? { cursor } : undefined}
        role="application"
        aria-label={`Floor plan of ${building.floors[level]?.name}`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => pan(e, () => e.button === 0 && tool === 'select' && store.select(null))}
        onPointerMove={(e) => tool === 'connect' && connectFrom && setPointer(toPlan(e.clientX, e.clientY))}
      >
        <defs>
          <pattern id="se-fine" width={fine.p} height={fine.p} x={fine.x} y={fine.y} patternUnits="userSpaceOnUse">
            <path d={`M${fine.p} 0H0V${fine.p}`} className="se-grid" />
          </pattern>
          <pattern id="se-coarse" width={coarse.p} height={coarse.p} x={coarse.x} y={coarse.y} patternUnits="userSpaceOnUse">
            <path d={`M${coarse.p} 0H0V${coarse.p}`} className="se-grid se-grid-major" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#se-fine)" />
        <rect width="100%" height="100%" fill="url(#se-coarse)" />

        {below.map((i) => (
          <g key={i.id} transform={place(i)} className="se-below">
            <path d={store.space(i.modelId).outline.map((poly) => `M${poly.map((p) => p.join(' ')).join('L')}Z`).join('')} vectorEffect="non-scaling-stroke" />
          </g>
        ))}

        {here.map((i) => {
          const space = store.space(i.modelId);
          const box = boxOf(i, space);
          return (
            <g
              key={i.id}
              transform={place(i)}
              className="se-space"
              data-selected={i.id === selectedId || undefined}
              data-hidden={!i.visible || undefined}
              data-locked={i.locked || undefined}
              data-hover={hoverSpace === i.id || undefined}
              onPointerDown={(e) => onSpace(e, i)}
              onPointerEnter={() => setHoverSpace(i.id)}
              onPointerLeave={() => setHoverSpace(null)}
              onDoubleClick={() => openModelEditor(i.modelId)}
            >
              <SpaceArt space={space} box={box} />
              <rect x={box.x - box.w / 2} y={box.y - box.d / 2} width={box.w} height={box.d} className="se-box" vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}

        <Connections building={building} floorId={floorId} store={store} toScreen={toScreen} selected={selection?.kind === 'connection' ? selection.id : null} />

        {pending && pendingInstance && pointer && (
          <line
            className="se-pending"
            {...(() => {
              const [x1, y1] = pendingInstance.floorId === floorId ? toScreen(poiOnPlan(pendingInstance, store.space(pendingInstance.modelId), pending)) : [size.w / 2, 0];
              const [x2, y2] = toScreen(pointer);
              return { x1, y1, x2, y2 };
            })()}
          />
        )}

        {here.filter((i) => i.visible).map((i) => {
          const space = store.space(i.modelId);
          const { x0, x1, y0 } = extentOf(i, space);
          const [x, y] = toScreen([(x0 + x1) / 2, y0]);
          return (
            <g key={i.id} className="se-label" data-selected={i.id === selectedId || undefined} transform={`translate(${x} ${y - (i.id === selectedId && !i.locked ? 34 : 10)})`}>
              <text>
                {building.start?.instanceId === i.id ? '★ ' : ''}
                {i.name}
              </text>
            </g>
          );
        })}

        {here.filter((i) => i.visible).flatMap((i) =>
          pois(i.modelId).map((p) => {
            const end = { instanceId: i.id, poiId: p.id };
            const [x, y] = toScreen(poiOnPlan(i, store.space(i.modelId), p));
            const on = selection?.kind === 'poi' && selection.poiId === p.id;
            const portal = isPortal(p) || connectionsOf(building, end).length > 0;
            const linked = connectionsOf(building, end).length > 0;
            const armed = connectFrom?.poiId === p.id;
            return (
              <g
                key={p.id}
                className="se-poi"
                data-selected={on || armed || undefined}
                data-portal={portal || undefined}
                data-loose={(portal && !linked) || undefined}
                transform={`translate(${x} ${y})`}
                style={{ color: colorOf(p.category) }}
                onPointerDown={(e) => onPoi(e, end)}
              >
                <circle r={14} className="se-hit" />
                {portal ? <rect x={-7} y={-7} width={14} height={14} rx={3} transform="rotate(45)" /> : <circle r={5.5} />}
                {portal && <circle r={2.4} className="se-core" />}
                <text y={-15}>{p.name}</text>
              </g>
            );
          }),
        )}

        {guides.x !== null && <line className="se-guide" x1={toScreen([guides.x, 0])[0]} x2={toScreen([guides.x, 0])[0]} y1={0} y2={size.h} />}
        {guides.y !== null && <line className="se-guide" y1={toScreen([0, guides.y])[1]} y2={toScreen([0, guides.y])[1]} x1={0} x2={size.w} />}

        {selected && !selected.locked && tool === 'select' && (
          <Handles
            instance={selected}
            box={boxOf(selected, store.space(selected.modelId))}
            toScreen={toScreen}
            editingBox={editingBox === selected.id}
            onRotate={(e) => rotateSpace(e, selected)}
            onScale={(e, corner) => scaleSpace(e, selected, corner)}
            onSide={(e, side) => resizeBox(e, selected, side)}
          />
        )}

        {ghost && ghostAt && (
          <g className="se-ghost" transform={place({ x: ghostAt[0], y: ghostAt[1], rotation: 0, scale: 1 } as Instance)}>
            <SpaceArt space={ghost} box={{ x: 0, y: 0, w: ghost.width, d: ghost.depth }} />
            <rect x={-ghost.width / 2} y={-ghost.depth / 2} width={ghost.width} height={ghost.depth} className="se-box" vectorEffect="non-scaling-stroke" />
          </g>
        )}

        <g className="se-scalebar" transform={`translate(${size.w - bar * view.ppm - 20} ${size.h - 20})`}>
          <path d={`M0 -5V0H${bar * view.ppm}V-5`} />
          <text x={(bar * view.ppm) / 2} y={-7}>{bar} m</text>
        </g>
      </svg>

      {selected && tool === 'select' && !cursor && (
        <SelectionBar store={store} instance={selected} at={toScreen([selected.x, extentOf(selected, store.space(selected.modelId)).y1])} size={size} editingBox={editingBox === selected.id} onEditBox={() => setEditingBox((id) => (id ? null : selected.id))} />
      )}

      {!here.length && !incoming && (
        <div className="se-empty">
          <Icon name="layers" size={34} />
          <h2>{building.floors[level]?.name} is empty</h2>
          <p>Drag a space from the library on the left and drop it here.</p>
        </div>
      )}
    </div>
  );
}

function Handles({ instance, box, toScreen, editingBox, onRotate, onScale, onSide }: {
  instance: Instance;
  box: Box;
  toScreen(p: Point): Point;
  editingBox: boolean;
  onRotate(e: ReactPointer): void;
  onScale(e: ReactPointer, corner: Point): void;
  onSide(e: ReactPointer, side: 0 | 1 | 2 | 3): void;
}) {
  const corners = cornersOf(box);
  const screen = corners.map((c) => toScreen(localToPlan(instance, c)));
  const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const top = middle(screen[0], screen[1]);
  const a = (instance.rotation * Math.PI) / 180;
  const knob: Point = [top[0] + Math.sin(a) * 26, top[1] - Math.cos(a) * 26];
  const press = (run: (e: ReactPointer) => void) => (e: ReactPointer) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    run(e);
  };
  if (editingBox) {
    return (
      <g className="se-handles se-handles-box">
        {screen.map((p, k) => {
          const [x, y] = middle(p, screen[(k + 1) % 4]);
          return (
            <rect key={k} x={-9} y={-4} width={18} height={8} rx={4} transform={`translate(${x} ${y}) rotate(${instance.rotation + (k % 2 ? 90 : 0)})`} onPointerDown={press((e) => onSide(e, k as 0 | 1 | 2 | 3))} />
          );
        })}
      </g>
    );
  }
  return (
    <g className="se-handles">
      <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} />
      <circle cx={knob[0]} cy={knob[1]} r={7} className="se-knob" onPointerDown={press(onRotate)}><title>Rotate (Shift: 15° steps)</title></circle>
      {screen.map(([x, y], k) => (
        <rect key={k} x={-5.5} y={-5.5} width={11} height={11} rx={2.5} transform={`translate(${x} ${y}) rotate(${instance.rotation})`} onPointerDown={press((e) => onScale(e, corners[k]))}><title>Scale</title></rect>
      ))}
    </g>
  );
}

function SelectionBar({ store, instance, at, size, editingBox, onEditBox }: { store: EditorStore; instance: Instance; at: Point; size: { w: number; h: number }; editingBox: boolean; onEditBox(): void }) {
  const left = Math.min(size.w - 130, Math.max(130, at[0]));
  const top = Math.min(size.h - 60, Math.max(60, at[1] + 18));
  return (
    <div className="se-selbar" style={{ left, top }} role="toolbar" aria-label={instance.name}>
      <button onClick={() => openModelEditor(instance.modelId)} className="se-strong" title="Open this model in the Model Editor"><Icon name="pin" /> Edit POIs</button>
      <button title={editingBox ? 'Finish the boundary' : 'Adjust the boundary'} aria-label="Adjust the boundary" aria-pressed={editingBox} disabled={instance.locked} onClick={onEditBox}><Icon name="crop" /></button>
      <button title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={() => store.duplicate(instance.id)}><Icon name="copy" /></button>
      <button title={instance.locked ? 'Unlock' : 'Lock'} aria-label={instance.locked ? 'Unlock' : 'Lock'} aria-pressed={instance.locked} onClick={() => store.edit((b) => changeInstance(b, instance.id, { locked: !instance.locked }))}><Icon name={instance.locked ? 'lock' : 'unlock'} /></button>
      <button title="Delete (Del)" aria-label="Delete" disabled={instance.locked} onClick={() => store.remove({ kind: 'instance', id: instance.id })}><Icon name="trash" /></button>
    </div>
  );
}

/** Lines between joined entrances; a badge where the other end is on another floor. */
function Connections({ building, floorId, store, toScreen, selected }: { building: Building; floorId: string; store: EditorStore; toScreen(p: Point): Point; selected: string | null }) {
  return (
    <>
      {building.connections.map((c) => {
        const ends = [c.from, c.to].map((end) => {
          const instance = instanceOf(building, end.instanceId);
          const poi = poiAt(building, store.pois, end);
          return instance && poi ? { instance, at: toScreen(poiOnPlan(instance, store.space(instance.modelId), poi)) } : null;
        });
        const [a, b] = ends;
        if (!a || !b) return null;
        const onA = a.instance.floorId === floorId, onB = b.instance.floorId === floorId;
        if (!onA && !onB) return null;
        const pick = (e: ReactPointer) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          store.select({ kind: 'connection', id: c.id });
        };
        if (onA && onB) {
          const [x1, y1] = a.at, [x2, y2] = b.at;
          const bend = Math.min(40, Math.hypot(x2 - x1, y2 - y1) * 0.18);
          const n = Math.hypot(x2 - x1, y2 - y1) || 1;
          const d = `M${x1} ${y1}Q${(x1 + x2) / 2 - ((y2 - y1) / n) * bend} ${(y1 + y2) / 2 + ((x2 - x1) / n) * bend} ${x2} ${y2}`;
          return (
            <g key={c.id} className="se-link" data-selected={c.id === selected || undefined} onPointerDown={pick}>
              <path d={d} className="se-link-hit" />
              <path d={d} className="se-link-line" />
            </g>
          );
        }
        const near = onA ? a : b, far = onA ? b : a;
        const up = building.floors.findIndex((f) => f.id === far.instance.floorId) > building.floors.findIndex((f) => f.id === near.instance.floorId);
        const text = `${up ? '↑' : '↓'} ${far.instance.name}`;
        const w = Math.min(190, text.length * 6.3 + 18);
        return (
          <g key={c.id} className="se-link se-link-floor" data-selected={c.id === selected || undefined} transform={`translate(${near.at[0]} ${near.at[1] + 16})`} onPointerDown={pick}>
            <rect x={-w / 2} width={w} height={20} rx={10} />
            <text y={14}>{text.length > 28 ? `${text.slice(0, 27)}…` : text}</text>
          </g>
        );
      })}
    </>
  );
}

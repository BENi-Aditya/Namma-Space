/** The assembled building in 3D: turn it, spread its floors apart, pick a space. */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Icon } from './icons';
import type { Maquette } from './maquette';
import type { Building, Pois, Space } from './model';
import { sacShell, wearsSac } from './sac';
import { BuildingScene, type SceneLabel, type SceneOptions } from './scene3d';

interface Props {
  building: Building;
  space(modelId: string): Space;
  pois: Pois;
  /** Grows as models are measured, so the view knows to look again. */
  measured: number;
  selected: string | null;
  onSelect(instanceId: string | null): void;
  onOpen?(instanceId: string): void;
  visitor?: SceneOptions['visitor'];
  /** The designed model when the page has already made it; null while it is being made. */
  maquette?: Maquette | null;
  /** The only floor to show, over the visitor's own choice. */
  focusFloor?: string | null;
  /** Off screen: nothing is drawn. */
  paused?: boolean;
  /** No controls, and only the chosen space is named: a flight is under way. */
  quiet?: boolean;
  /** Part of the width, from the left, that something else covers. */
  covered?: number;
  /** The same for the height, from the bottom. */
  below?: number;
  /** To fly the view from outside. */
  control?: RefObject<BuildingScene | null>;
}

export function Building3D({ building, space, pois, measured, selected, onSelect, onOpen, visitor, maquette, focusFloor = null, paused = false, quiet = false, covered = 0, below = 0, control }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<BuildingScene | null>(null);
  const [labels, setLabels] = useState<SceneLabel[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [spread, setSpread] = useState(building.floors.length > 1 ? 14 : 0);
  /** Scans are for lining rooms up in the editor; visitors always see the designed model. */
  const [look, setLook] = useState<SceneOptions['look']>('model');
  const choice = maquette === undefined;
  const [onlyFloor, setOnlyFloor] = useState<string | null>(null);
  /** Shown as a real building that can be taken apart; scans are lined up without it. */
  const outside = useMemo(() => (wearsSac(building) ? sacShell(building) : null), [building]);
  const shell = look === 'model' ? outside : null;
  const [apart, setApart] = useState(0);
  const [night, setNight] = useState(false);
  const [spot, setSpot] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const floor = (shell?.levels ?? building.floors).some((f) => f.id === onlyFloor) ? onlyFloor : null;
  const level = shell?.levels.find((l) => l.id === floor) ?? null;
  const coveredRight = shell && !quiet ? (innerWidth > 900 ? 250 : 54) / innerWidth : 0;
  const sight = apart < 0.1 ? shell?.spots.find((s) => s.id === spot) : null;
  const toLevel = (id: string | null) => {
    setSpot(null);
    if (id) sceneRef.current?.setApart(1, false);
    setOnlyFloor(id);
  };
  const open = (goal: number) => {
    setSpot(null);
    // closing shows every floor again, and frames them once that is so
    if (goal < 0.1 && floor) {
      setOnlyFloor(null);
      sceneRef.current?.setApart(goal, false);
    } else sceneRef.current?.setApart(goal);
  };
  const waiting = maquette === null || (building.instances.filter((i) => i.visible).length > 0 && !measured);

  useEffect(() => {
    let scene: BuildingScene;
    try {
      scene = new BuildingScene(canvasRef.current!, setLabels);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    sceneRef.current = scene;
    scene.onApart = setApart;
    if (control) control.current = scene;
    const canvas = canvasRef.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      scene.zoom(e.deltaY * (e.deltaMode === 1 ? 33 : 1) * (e.ctrlKey ? 5 : 1));
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', wheel);
      scene.destroy();
      sceneRef.current = null;
      if (control) control.current = null;
    };
  }, [control]);

  const shownFloor = focusFloor ?? floor;
  useEffect(() => {
    if (maquette !== null) sceneRef.current?.show(building, space, pois, { look, night, spread, onlyFloor: shownFloor, selected, visitor, covered, coveredRight, below: below || (shell && !quiet ? 0.1 : 0) }, maquette);
  }, [building, space, pois, measured, spread, shownFloor, selected, visitor, look, night, maquette, covered, coveredRight, below, quiet]);
  // a flight takes over: what was looked at before it no longer matters
  useEffect(() => {
    if (!quiet) return;
    setOnlyFloor(null);
    setSpot(null);
  }, [quiet]);
  useEffect(() => {
    if (sceneRef.current) sceneRef.current.paused = paused;
  }, [paused]);

  // sizes arrive after the first frame; keep the building framed until someone takes over
  const touched = useRef(false);
  useEffect(() => {
    if (!touched.current && maquette !== null) sceneRef.current?.fit(true);
  }, [measured, maquette]);
  const refit = useRef(false);
  const quietRef = useRef(quiet);
  quietRef.current = quiet;
  useEffect(() => {
    // during a flight to a room the view is already on its way
    if (refit.current && !quietRef.current) {
      if (shell) void sceneRef.current?.whole(1.3);
      else sceneRef.current?.fit();
    }
    refit.current = true;
  }, [floor, spread, !!shell]);

  return (
    <div className="se-3d" data-quiet={quiet || undefined} data-sky={shell ? (night ? 'night' : 'day') : undefined} data-hover={hover || undefined}>
      <canvas
        key="scene"
        ref={canvasRef}
        aria-label="The assembled building in 3D. Drag to turn, right-drag to move, scroll to zoom."
        onContextMenu={(e) => e.preventDefault()}
        onPointerMove={(e) => {
          if (!shell || e.buttons || quiet) return;
          const r = e.currentTarget.getBoundingClientRect();
          setHover(!!sceneRef.current?.point(e.clientX - r.left, e.clientY - r.top));
        }}
        onPointerLeave={() => { sceneRef.current?.point(-1e6, -1e6); setHover(false); }}
        onPointerDown={(e) => {
          const from = { x: e.clientX, y: e.clientY };
          let last = from;
          let moved = false;
          const slide = e.button !== 0 || e.shiftKey;
          const move = (m: PointerEvent) => {
            if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 4) return;
            moved = touched.current = true;
            const dx = m.clientX - last.x, dy = m.clientY - last.y;
            last = { x: m.clientX, y: m.clientY };
            if (slide) sceneRef.current?.pan(dx, dy);
            else sceneRef.current?.rotate(dx, dy);
          };
          const end = (m: PointerEvent) => {
            removeEventListener('pointermove', move);
            removeEventListener('pointerup', end);
            removeEventListener('pointercancel', end);
            if (moved || slide || m.type !== 'pointerup') return;
            const r = canvasRef.current?.getBoundingClientRect();
            if (!r) return;
            const [x, y] = [m.clientX - r.left, m.clientY - r.top];
            const room = sceneRef.current?.pick(x, y) ?? null;
            if (!shell || quiet) return onSelect(room);
            const at = sceneRef.current?.level(x, y) ?? null;
            if (at === 'building') open(1);
            else if (room) onSelect(room);
            else if (at && at !== floor) toLevel(at);
            else onSelect(null);
          };
          addEventListener('pointermove', move);
          addEventListener('pointerup', end);
          addEventListener('pointercancel', end);
        }}
        onDoubleClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const id = sceneRef.current?.pick(e.clientX - r.left, e.clientY - r.top);
          if (id) onOpen?.(id);
        }}
      />
      <div className="se-3d-labels" aria-hidden="true">
        {labels.map((l) => (
          <span key={l.id} onClick={l.kind === 'space' ? () => onSelect(l.id) : l.kind === 'spot' ? () => setSpot(l.id === spot ? null : l.id) : shell ? () => toLevel(l.id) : undefined} data-kind={l.kind} data-click={shell ? true : undefined} data-selected={l.selected || undefined} style={{ transform: `translate(${l.x}px, ${l.y}px) translate(${l.kind === 'floor' ? (shell ? '-100%, -60%' : '0, 6px') : '-50%, -100%'})` }}>{l.text}</span>
        ))}
      </div>
      {error && <div className="se-empty"><Icon name="warn" size={30} /><p>{error}</p></div>}
      {waiting && !error && <div className="se-empty"><span className="se-spin" /><p>Building the model…</p></div>}
      {!building.instances.length && !error && <div className="se-empty"><Icon name="cube" size={34} /><h2>Nothing to show yet</h2><p>Place a space on the floor plan first.</p></div>}
      {shell && !error && !waiting && !quiet && (
        <nav className="se-lift" aria-label="Floors">
          {[...shell.levels].reverse().map((l) => {
            const rooms = building.instances.filter((i) => i.visible && i.floorId === l.id);
            return (
              <button key={l.id} aria-pressed={floor === l.id} title={`${l.name}${rooms.length ? `: ${rooms.map((i) => i.name).join(', ')}` : ''}`} onClick={() => toLevel(floor === l.id ? null : l.id)}>
                <b>{l.index || 'G'}</b><span>{rooms.length ? rooms.map((i) => i.name).join(', ') : l.note?.split(':')[0]}</span>{rooms.length > 0 && <i title="You can walk through this floor" />}
              </button>
            );
          })}
        </nav>
      )}
      {!quiet && (level || sight) && (
        <div className="se-level" role="status">
          <strong>{level?.name ?? sight!.text}</strong>
          {level && building.instances.some((i) => i.visible && i.floorId === level.id) ? (
            <div>{building.instances.filter((i) => i.visible && i.floorId === level.id).map((i) => <button key={i.id} aria-pressed={selected === i.id} onClick={() => onSelect(i.id)}>{i.name}</button>)}</div>
          ) : <p>{level?.note ?? sight?.note}</p>}
          {level && level.index > 3 && <small>Our own design for this floor, not a record of what is there.</small>}
        </div>
      )}
      {building.instances.length > 0 && !error && !quiet && (
        <div className="se-3d-bar">
          {shell && (
            <>
              <button className="se-primary" aria-pressed={apart > 0.1} onClick={() => open(apart > 0.1 ? 0 : 1)}>{apart > 0.1 ? 'Put it back together' : 'Exploded view'}</button>
              {floor && <button onClick={() => toLevel(null)}>All floors</button>}
              {!floor && (
                <label>
                  <span>Apart</span>
                  <input type="range" min={0} max={1} step={0.01} value={apart} aria-label="How far apart the floors are" onChange={(e) => sceneRef.current?.setApart(Number(e.target.value))} />
                </label>
              )}
              <button aria-pressed={night} title={night ? 'Show it by day' : 'Show it at night'} onClick={() => setNight(!night)}>{night ? 'Day' : 'Night'}</button>
            </>
          )}
          {!shell && <div className="se-seg" role="group" aria-label="Floors shown">
            <button aria-pressed={!floor} onClick={() => setOnlyFloor(null)}>All floors</button>
            {building.floors.map((f) => (
              <button key={f.id} aria-pressed={floor === f.id} onClick={() => setOnlyFloor(f.id)}>{f.name}</button>
            ))}
          </div>}
          {choice && (
            <div className="se-seg" role="group" aria-label="What is shown">
              <button aria-pressed={look === 'model'} onClick={() => setLook('model')}>Model</button>
              <button aria-pressed={look === 'scan'} title="The scans as dots, to check how rooms line up" onClick={() => setLook('scan')}>Scans</button>
            </div>
          )}
          {!shell && building.floors.length > 1 && !floor && (
            <label>
              Separate floors
              <input type="range" min={0} max={20} step={0.5} value={spread} onChange={(e) => setSpread(Number(e.target.value))} />
            </label>
          )}
          <button title="Fit the building" aria-label="Fit the building" onClick={() => { touched.current = false; if (shell) void sceneRef.current?.whole(1); else sceneRef.current?.fit(); }}><Icon name="fit" /></button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { ViewerSession } from '../engine/ViewerSession';
import type { SceneViewConfig } from '../engine/savedView';
import type { RendererPreference } from '../engine/SplatRenderer';
import { ACCEPTED_EXTENSIONS } from '../scene/SceneLoader';
import { CleanupPanel } from './CleanupPanel';
import { InfoPanel } from './InfoPanel';
import { PlanEditor } from './PlanEditor';
import { PoiSearch } from './PoiSearch';
import { SpatialPanel } from './SpatialPanel';
import { LoadingScreen } from './LoadingScreen';
import { SceneUploader } from './SceneUploader';
import { SettingsPanel } from './SettingsPanel';
import { ViewerToolbar } from './ViewerToolbar';
import '../styles/viewer.css';

export interface ViewerProps {
  /** Optional scene to open on mount (a host app can pass a File it already has). */
  initialFile?: File | null;
  initialViewConfig?: SceneViewConfig;
  renderer?: RendererPreference;
  /** Collision geometry (.glb or floor-plan .json) to load once the scene is ready. */
  initialGeometry?: File | null;
  /** Locations file to load with the scene. */
  initialPois?: File | null;
  /** Allow users to open their own files. */
  allowUpload?: boolean;
}

export type Panel = 'info' | 'settings' | 'spatial' | 'cleanup' | null;

/** The embeddable Namma Space viewer. Fills its parent element. */
export function Viewer({ initialFile, initialViewConfig, initialGeometry, initialPois, renderer, allowUpload = true }: ViewerProps) {
  const [session] = useState(() => new ViewerSession(renderer));
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);

  useEffect(() => {
    // development-only handle for debugging and browser tests
    if (import.meta.env.DEV) (window as unknown as { __ns?: ViewerSession }).__ns = session;
    return session.mount(stageRef.current!, surfaceRef.current!);
  }, [session]);

  useEffect(() => {
    if (initialFile) void session.load(initialFile, initialViewConfig);
  }, [session, initialFile, initialViewConfig]);

  const sceneName = snapshot.info?.name;
  useEffect(() => {
    if (initialGeometry && sceneName) void session.importGeometry(initialGeometry);
  }, [session, initialGeometry, sceneName]);

  useEffect(() => {
    if (initialPois && sceneName) void session.importPois(initialPois);
  }, [session, initialPois, sceneName]);

  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);

  const openPicker = () => inputRef.current?.click();

  const toggleFullscreen = () => {
    const run = document.fullscreenElement ? document.exitFullscreen() : rootRef.current?.requestFullscreen?.();
    run?.catch(() => {});
  };

  const open = (files: FileList | null) => {
    if (files?.[0]) void session.load(files[0]);
  };

  const hasFiles = (e: DragEvent) => allowUpload && e.dataTransfer.types.includes('Files');

  const ready = snapshot.status === 'ready';
  const hasScene = snapshot.info !== null;

  return (
    <div
      ref={rootRef}
      className="ns-viewer"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragDepth((d) => d + 1);
      }}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDragLeave={(e) => hasFiles(e) && setDragDepth((d) => Math.max(0, d - 1))}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragDepth(0);
        open(e.dataTransfer.files);
      }}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || editingPlan || (e.target as HTMLElement).closest('input, select')) return;
        const key = e.key.toLowerCase();
        if (key === 'r') session.resetCamera();
        else if (key === 'f') toggleFullscreen();
        else if (key === 'o') session.setMode(snapshot.mode === 'orbit' ? 'look' : 'orbit');
        else if (key === 'i') setPanel((p) => (p === 'info' ? null : 'info'));
        else if (key === 'escape') setPanel(null);
      }}
    >
      <div ref={stageRef} className="ns-stage" />
      <div
        ref={surfaceRef}
        className="ns-surface"
        tabIndex={0}
        role="application"
        aria-label="3D scene. Drag to look around, scroll to move, right-drag to slide."
      />

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_EXTENSIONS}
        hidden
        onChange={(e) => {
          open(e.target.files);
          e.target.value = '';
        }}
      />

      <header className="ns-brand">
        <strong>NAMMA SPACE</strong>
        {snapshot.info && <span title={snapshot.info.name}>{snapshot.info.name}</span>}
      </header>

      {snapshot.status === 'empty' && <SceneUploader allowUpload={allowUpload} onOpen={openPicker} />}
      {snapshot.status === 'loading' && <LoadingScreen stage={snapshot.stage} progress={snapshot.progress} />}

      {snapshot.error && (
        <div className="ns-error" role="alert">
          <h2>Couldn’t open that scene</h2>
          <p>{snapshot.error}</p>
          <div>
            {allowUpload && <button className="ns-primary" onClick={openPicker}>Choose another file</button>}
            <button onClick={() => session.dismissError()}>Dismiss</button>
          </div>
        </div>
      )}

      {ready && hasScene && panel === 'info' && <InfoPanel session={session} info={snapshot.info!} />}
      {ready && panel === 'settings' && <SettingsPanel session={session} snapshot={snapshot} />}
      {ready && panel === 'spatial' && <SpatialPanel session={session} snapshot={snapshot} onEditPlan={() => setEditingPlan(true)} />}
      {hasScene && panel === 'cleanup' && <CleanupPanel session={session} snapshot={snapshot} />}
      {ready && snapshot.pois.length > 0 && !panel && <PoiSearch pois={snapshot.pois} onSelect={(id) => session.goToPoi(id)} />}
      {ready && editingPlan && <PlanEditor session={session} onClose={() => setEditingPlan(false)} />}
      {snapshot.cut > 0 && <div key={snapshot.cut} className="ns-fade" />}
      {snapshot.notice && (
        <div className="ns-notice" role="status">
          <span>{snapshot.notice}</span>
          <button aria-label="Dismiss" onClick={() => session.dismissNotice()}>×</button>
        </div>
      )}

      <ViewerToolbar
        ready={ready}
        mode={snapshot.mode}
        panel={panel}
        fullscreen={fullscreen}
        onMode={(m) => session.setMode(m)}
        onReset={() => session.resetCamera()}
        onOpen={allowUpload ? openPicker : undefined}
        onPanel={(p) => setPanel((current) => (current === p ? null : p))}
        onFullscreen={toggleFullscreen}
      />

      {ready && (
        <p className="ns-hint">
          {snapshot.mode === 'look' ? (snapshot.walking ? 'Click the floor to walk · Drag to look · Scroll to move' : 'Drag to look · Scroll to move · Right-drag to slide') : 'Drag to orbit · Scroll to zoom · Right-drag to pan'}
        </p>
      )}

      {dragDepth > 0 && <div className="ns-drop">Drop to open scene</div>}
    </div>
  );
}

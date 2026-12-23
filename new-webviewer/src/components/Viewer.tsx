import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { ViewerSession } from '../engine/ViewerSession';
import type { LibraryPoi, LibraryScene } from '../library/loadModel';
import type { ModelEntry } from '../library/manifest';
import type { SceneViewConfig } from '../engine/savedView';
import type { RendererPreference } from '../engine/SplatRenderer';
import { ACCEPTED_EXTENSIONS } from '../scene/SceneLoader';
import { AiCleanPanel } from './AiCleanPanel';
import { CleanupPanel } from './CleanupPanel';
import { FloorMap, NavigationBanner } from './FloorMap';
import { InfoPanel } from './InfoPanel';
import { PlanEditor } from './PlanEditor';
import { PoiCard, PoiPanel, usePois } from './PoiPanel';
import { PoiSearch } from './PoiSearch';
import { SpatialPanel } from './SpatialPanel';
import { LoadingScreen } from './LoadingScreen';
import { LiveOverlay } from './LivePanel';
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
  /** Present when the file is a model from the library. */
  library?: {
    scene: LibraryScene | null;
    models: ModelEntry[];
    locations: LibraryPoi[];
    saveToken: string | null;
    /** Location to show once loaded. */
    initialPoi: string | null;
    onOpenModel(id: string, poiId?: string): void;
  };
  /** Download state of the model before it reaches the viewer. */
  fetching?: { label: string; progress: number; error: string | null } | null;
  /** Allow users to open their own files. */
  allowUpload?: boolean;
  /** Only the space, its locations and the floor plan: no editing tools. */
  viewOnly?: boolean;
  /** Open straight into camera AR; the model is not drawn. */
  arOnly?: boolean;
}

export type Panel = 'info' | 'settings' | 'spatial' | 'cleanup' | 'aiclean' | 'pois' | null;

/** The embeddable Namma Space viewer. Fills its parent element. */
export function Viewer({ initialFile, initialViewConfig, initialGeometry, initialPois, library, fetching, renderer, allowUpload = true, viewOnly = false, arOnly = false }: ViewerProps) {
  const [session] = useState(() => new ViewerSession(renderer));
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // the Automate page links straight to the brush
  const [panel, setPanel] = useState<Panel>(() => (!viewOnly && new URLSearchParams(location.search).has('erase') ? 'cleanup' : null));
  const [dragDepth, setDragDepth] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [planView, setPlanView] = useState<'draw' | 'pois' | null>(null);
  const editingPlan = planView !== null;
  const { draft } = usePois(session);

  // after "Add POI" or "Move", keys and clicks go to the scene straight away
  useEffect(() => {
    if (draft?.picking && !draft.placed) surfaceRef.current?.focus();
  }, [draft?.picking, draft?.placed]);

  // the element an AR session shows over the camera view: the picture and the controls together
  useEffect(() => {
    session.setLiveOverlay(rootRef.current);
    return () => session.setLiveOverlay(null);
  }, [session]);

  useEffect(() => {
    // development-only handle for debugging and browser tests
    if (import.meta.env.DEV) (window as unknown as { __ns?: ViewerSession }).__ns = session;
    return session.mount(stageRef.current!, surfaceRef.current!);
  }, [session]);

  useEffect(() => {
    if (!initialFile) return;
    session.saveToken = viewOnly ? null : (library?.saveToken ?? null);
    session.localEdits = !viewOnly && !session.saveToken;
    void session.load(initialFile, initialViewConfig, library?.scene);
    // the scene object arrives together with its file
  }, [session, initialFile, initialViewConfig]);

  const initialPoi = library?.initialPoi;
  const sceneReady = snapshot.status === 'ready';
  // a visitor who scanned an AR link goes straight to choosing a destination
  useEffect(() => {
    if (arOnly && sceneReady && snapshot.geometry) void session.live.open(initialPoi);
  }, [arOnly, sceneReady, !!snapshot.geometry, session]);
  useEffect(() => {
    if (initialPoi && sceneReady) session.chooseDestination(initialPoi);
  }, [session, initialPoi, sceneReady]);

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
  const counterCanvas = useRef<HTMLCanvasElement>(null);
  useEffect(()=>session.attachCounter(counterCanvas.current!),[session]);
  const hasScene = snapshot.info !== null;

  return (
    <div
      ref={rootRef}
      className={`${viewOnly ? 'ns-viewer ns-view' : 'ns-viewer'}${arOnly ? ' ns-ar-only' : ''}`}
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
        else if (key === 'escape') {
          if (draft) session.pois.cancel();
          else {
            session.pois.select(null);
            setPanel(null);
          }
        }
      }}
    >
      <div ref={stageRef} className="ns-stage" />
      <canvas ref={counterCanvas} aria-hidden="true" style={{position:'absolute',left:0,top:0,zIndex:1,pointerEvents:'none',transformOrigin:'0 0',display:'none'}} />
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
        {library && viewOnly ? (
          <>
            <a href="models.html" aria-label="Back to all models">← Models</a>
            <span className="ns-title">{library.scene?.model.name}</span>
            {ready && snapshot.pois.length > 0 && (
              <select
                className="ns-places"
                aria-label="Locations"
                value=""
                onChange={(e) => {
                  session.chooseDestination(e.target.value);
                  surfaceRef.current?.focus();
                }}
              >
                <option value="" disabled>
                  Locations ({snapshot.pois.length})
                </option>
                {[...snapshot.pois]
                  .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            )}
            {ready && snapshot.geometry && (
              <button className="ns-live-open" onClick={() => void session.live.open()}>AR Directions</button>
            )}
          </>
        ) : library ? (
          <>
            <a href="models.html">Models</a>
            <select aria-label="Model" value={library.scene?.model.id ?? ''} onChange={(e) => library.onOpenModel(e.target.value)}>
              {library.models.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
            {ready && snapshot.geometry && (
              <button className="ns-live-open" onClick={() => void session.live.open()}>AR Directions</button>
            )}
          </>
        ) : (
          snapshot.info && <span title={snapshot.info.name}>{snapshot.info.name}</span>
        )}
      </header>
      {fetching && !fetching.error && snapshot.status !== 'loading' && <LoadingScreen stage={fetching.label} progress={fetching.progress} />}
      {fetching?.error && (
        <div className="ns-error" role="alert">
          <h2>Couldn’t open that model</h2>
          <p>{fetching.error}</p>
          <div><a href="models.html">Back to the library</a></div>
        </div>
      )}

      {snapshot.status === 'empty' && !fetching && <SceneUploader allowUpload={allowUpload} onOpen={openPicker} />}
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
      {ready && panel === 'spatial' && <SpatialPanel session={session} snapshot={snapshot} onEditPlan={() => setPlanView('draw')} />}
      {ready && panel === 'pois' && <PoiPanel session={session} onPlan={() => setPlanView('pois')} />}
      {ready && !editingPlan && <PoiCard session={session} onEdit={() => setPanel('pois')} />}
      {ready && !editingPlan && <FloorMap session={session} />}
      {ready && !editingPlan && <NavigationBanner session={session} />}
      {ready && !viewOnly && !editingPlan && session.canCleanUp && (
        <button className={library?.scene ? 'ns-erase-open' : 'ns-erase-open ns-alone'} aria-pressed={panel === 'cleanup'} onClick={() => setPanel((p) => (p === 'cleanup' ? null : 'cleanup'))}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 20h12M5.5 15.5l9-9a2 2 0 0 1 2.8 0l2.7 2.7a2 2 0 0 1 0 2.8l-8 8H9l-3.5-3.5a.7.7 0 0 1 0-1zM10 11l5.5 5.5" />
          </svg>
          Eraser brush
        </button>
      )}
      {ready && !viewOnly && library?.scene && !editingPlan && (
        <a className="ns-automate" href={`editor.html?model=${encodeURIComponent(library.scene.model.id)}`}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
            <path d="M11 2l2.2 6.3L20 10.5l-6.8 2.2L11 19l-2.2-6.3L2 10.5l6.8-2.2zM19 15l1 2.8 3 1.2-3 1.2-1 2.8-1-2.8-3-1.2 3-1.2z" />
          </svg>
          Automate
        </a>
      )}
      {hasScene && panel === 'cleanup' && <CleanupPanel session={session} snapshot={snapshot} />}
      {hasScene && panel === 'aiclean' && session.canCleanUp && <AiCleanPanel session={session} snapshot={snapshot} />}
      {ready && !viewOnly && !panel && (snapshot.pois.length > 0 || !!library?.locations.length) && (
        <PoiSearch
          pois={[
            ...snapshot.pois,
            ...(library?.locations ?? [])
              .filter((l) => l.modelId !== snapshot.library?.id)
              .map((l) => ({ id: `${l.modelId}/${l.poiId}`, name: l.name, category: l.modelName, level: 0, position: [0, 0, 0] as [number, number, number] })),
          ]}
          onSelect={(id) => {
            const [modelId, poiId] = id.split('/');
            if (poiId && library) library.onOpenModel(modelId, poiId);
            else session.chooseDestination(id);
          }}
        />
      )}
      {ready && planView && <PlanEditor session={session} view={planView} onClose={() => setPlanView(null)} />}
      <LiveOverlay session={session} />
      {snapshot.cut > 0 && <div key={snapshot.cut} className="ns-fade" />}
      {snapshot.notice && (
        <div className="ns-notice" role="status">
          <span>{snapshot.notice}</span>
          <button aria-label="Dismiss" onClick={() => session.dismissNotice()}>×</button>
        </div>
      )}

      <ViewerToolbar
        ready={ready}
        viewOnly={viewOnly}
        mode={snapshot.mode}
        panel={panel}
        fullscreen={fullscreen}
        onMode={(m) => session.setMode(m)}
        onReset={() => session.resetCamera()}
        onOpen={allowUpload ? openPicker : undefined}
        onPanel={(p) => setPanel((current) => (current === p ? null : p))}
        onFullscreen={toggleFullscreen}
      />

      {ready && !viewOnly && (
        <p className="ns-hint">
          {draft?.picking ? 'Click a surface to place the location · Drag to look · W A S D to move · Esc to cancel' : snapshot.mode === 'look' ? (snapshot.walking ? 'Click the floor or a circle to walk · W A S D to move · Drag to look' : 'Drag to look · Scroll to move · Right-drag to slide') : 'Drag to orbit · Scroll to zoom · Right-drag to pan'}
        </p>
      )}

      {dragDepth > 0 && <div className="ns-drop">Drop to open scene</div>}
    </div>
  );
}

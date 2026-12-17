/** super-editor.html: choose or create a building, then assemble it. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listBuildings, openDraft, removeLocal, send, writeLocal, type BuildingSummary } from './api';
import { Building3D } from './Building3D';
import { EditorStore, useEditor, type Mode } from './EditorStore';
import { Icon, type IconName } from './icons';
import { changeInstance, createBuilding, floorName, instanceOf, newId, validate, type Point } from './model';
import { Overview } from './Overview';
import { openModelEditor, PlanCanvas, type PlanOptions } from './PlanCanvas';
import { Properties } from './Properties';
import { ViewStudio } from './ViewStudio';
import '../styles/super-editor.css';

const projectInUrl = () => new URLSearchParams(location.search).get('project');
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function SuperEditor() {
  const [project, setProject] = useState(projectInUrl);
  const [store, setStore] = useState<EditorStore | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const back = () => setProject(projectInUrl());
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  const go = useCallback((id: string | null) => {
    history.pushState(null, '', id ? `?project=${encodeURIComponent(id)}` : location.pathname);
    setProject(id);
  }, []);
  useEffect(() => {
    setStore(null);
    setError(null);
    if (!project) return;
    let gone = false;
    let made: EditorStore | null = null;
    void Promise.all([openDraft(project), listBuildings()])
      .then(([{ building, dirty }, { server, buildings }]) => {
        if (gone) return;
        const entry = buildings.find((b) => b.id === project);
        made = new EditorStore(building, server, dirty, entry?.publishedAt ? { at: entry.publishedAt, rev: entry.publishedRev ?? 0 } : null);
        setStore(made);
      })
      .catch((err) => !gone && setError(message(err)));
    return () => {
      gone = true;
      made?.close();
    };
  }, [project]);
  if (!project || error) return <Home onOpen={go} error={error} />;
  if (!store) return <div className="se-app se-waiting"><span className="se-spin" /></div>;
  return <Workspace store={store} onExit={() => go(null)} />;
}

// ---- choosing a building ---------------------------------------------------------

function Home({ onOpen, error }: { onOpen(id: string): void; error: string | null }) {
  const [list, setList] = useState<BuildingSummary[] | null>(null);
  const [server, setServer] = useState(true);
  const [name, setName] = useState('');
  const [floors, setFloors] = useState(2);
  const [description, setDescription] = useState('');
  const [problem, setProblem] = useState(error);
  const refresh = () => void listBuildings().then((r) => { setList(r.buildings); setServer(r.server); });
  useEffect(refresh, []);
  const create = () => {
    const building = createBuilding(name, floors, description);
    if (!writeLocal(building, true)) return setProblem('This browser would not store the building (storage is full or blocked).');
    onOpen(building.id);
  };
  const remove = async (b: BuildingSummary) => {
    if (!confirm(`Delete the building “${b.name}”${b.publishedAt ? ', including its published copy' : ''}? Your reconstructed models are not affected.`)) return;
    try {
      if (!b.local) await send({ op: 'delete', id: b.id });
      removeLocal(b.id);
      refresh();
    } catch (err) {
      setProblem(message(err));
    }
  };
  return (
    <div className="se-app se-home">
      <header className="se-home-top"><a href="models.html">← Library</a></header>
      <main>
        <div className="se-home-intro">
          <small>Reality Reconstructed</small>
          <h1>Super Editor</h1>
          <p>Bring separate reconstructions together as one building. Arrange them floor by floor, join their doors, and walk through the result.</p>
        </div>
        <form className="se-create" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create(); }}>
          <h2>New building</h2>
          <label className="se-field"><span>Building name</span><input autoFocus maxLength={100} placeholder="e.g. Scaler Campus Digital Twin" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="se-field">
            <span id="se-floors">Number of floors</span>
            <div className="se-stepper" role="group" aria-labelledby="se-floors">
              <button type="button" aria-label="Fewer floors" disabled={floors < 2} onClick={() => setFloors(floors - 1)}>−</button>
              <output>{floors}</output>
              <button type="button" aria-label="More floors" disabled={floors >= 60} onClick={() => setFloors(floors + 1)}>+</button>
              <small>{floors === 1 ? floorName(0) : `${floorName(0)} to ${floorName(floors - 1)}`}</small>
            </div>
          </div>
          <label className="se-field"><span>Description (optional)</span><textarea rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <button className="se-primary" disabled={!name.trim()}>Create building</button>
        </form>
        <section className="se-projects">
          <h2>Your buildings</h2>
          {problem && <p className="se-bad" role="alert">{problem}</p>}
          {!server && list && <p className="se-warned">Buildings are kept in this browser only. Restart the viewer server to save them with your models.</p>}
          {!list ? <span className="se-spin" /> : !list.length ? <p>None yet. Create the first one.</p> : (
            <ul>
              {list.map((b) => (
                <li key={b.id}>
                  <button onClick={() => onOpen(b.id)}><strong>{b.name}</strong><small>{b.floors} floor{b.floors === 1 ? '' : 's'} · {b.spaces} space{b.spaces === 1 ? '' : 's'}{b.publishedAt ? ' · Published' : ''}{b.local ? ' · This browser only' : ''}</small></button>
                  <button className="se-icon" aria-label={`Delete ${b.name}`} title="Delete" onClick={() => void remove(b)}><Icon name="trash" /></button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

// ---- the workspace ------------------------------------------------------------------

const MODES: [Mode, string, IconName][] = [['plan', 'Floor plan', 'plan'], ['3d', '3D building', 'cube'], ['overview', 'Overview', 'overview']];
const SAVE = { saved: 'Saved', waiting: 'Saving…', saving: 'Saving…', browser: 'Saved in this browser', error: 'Not saved', conflict: 'Changed elsewhere' };

function Workspace({ store, onExit }: { store: EditorStore; onExit(): void }) {
  const state = useEditor(store);
  const { building, mode, tool, selection, studio } = state;
  const [options, setOptions] = useState<PlanOptions>({ snap: false, guides: true, below: true });
  const [incoming, setIncoming] = useState<{ modelId: string; x: number; y: number } | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const dropTarget = useRef<((x: number, y: number) => Point | null) | null>(null);
  const issues = useMemo(() => validate(building, store.pois, state.ready), [building, store, state.ready, state.pois]);
  const errors = issues.filter((i) => i.level === 'error').length;

  // POIs may have been edited in the Model Editor's tab meanwhile
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && void store.refreshPois();
    addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [store]);

  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      // the browser copy is always current; only a failed write there can lose anything
      if (store.get().save === 'error' && !store.hasServer) e.preventDefault();
    };
    const key = (e: KeyboardEvent) => {
      if (store.get().studio || (e.target as HTMLElement).closest?.('input, select, textarea')) return;
      const k = e.key.toLowerCase();
      const command = e.ctrlKey || e.metaKey;
      const { selection: s, building: b } = store.get();
      const instance = s?.kind === 'instance' ? instanceOf(b, s.id) : null;
      const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
      if (command && k === 'z') e.shiftKey ? store.redo() : store.undo();
      else if (command && k === 'y') store.redo();
      else if (command && k === 's') void store.saveNow();
      else if (command && k === 'd' && instance) store.duplicate(instance.id);
      else if (command) return;
      else if ((k === 'delete' || k === 'backspace') && s) store.remove();
      else if (k === 'escape') { store.setTool('select'); store.select(null); }
      else if (k === 'v') store.setTool('select');
      else if (k === 'c') store.setTool('connect');
      else if (k === 'f') setFitSignal((n) => n + 1);
      else if (nudge && instance && !instance.locked) {
        const step = e.shiftKey ? 1 : 0.1;
        store.edit((x) => changeInstance(x, instance.id, { x: Math.round((instance.x + nudge[0] * step) * 1000) / 1000, y: Math.round((instance.y + nudge[1] * step) * 1000) / 1000 }), `nudge:${instance.id}`);
      } else return;
      e.preventDefault();
    };
    addEventListener('keydown', key);
    addEventListener('beforeunload', leave);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('beforeunload', leave);
    };
  }, [store]);

  const preview = async () => {
    // opened first: a browser blocks a tab that opens after waiting
    const tab = window.open('', '_blank');
    await store.saveNow();
    const url = `viewer.html?building=${encodeURIComponent(building.id)}&draft=1`;
    if (tab) tab.location.href = new URL(url, location.href).href;
    else location.href = url;
  };

  return (
    <div className="se-app se-work">
      <header className="se-top">
        <button className="se-icon" onClick={onExit} title="All buildings" aria-label="All buildings"><Icon name="layers" size={20} /></button>
        <div className="se-title"><strong>{building.name}</strong><small data-save={state.save} title={state.saveError}>{SAVE[state.save]}</small></div>
        <div className="se-seg" role="group" aria-label="View">
          {MODES.map(([id, label, icon]) => <button key={id} aria-pressed={mode === id} onClick={() => store.set({ mode: id })}><Icon name={icon} /> {label}{id === 'overview' && errors > 0 && <b>{errors}</b>}</button>)}
        </div>
        <span className="se-grow" />
        <button className="se-icon" disabled={!state.canUndo} onClick={() => store.undo()} title="Undo (Ctrl+Z)" aria-label="Undo"><Icon name="undo" /></button>
        <button className="se-icon" disabled={!state.canRedo} onClick={() => store.redo()} title="Redo (Ctrl+Y)" aria-label="Redo"><Icon name="redo" /></button>
        <button onClick={() => void store.saveNow()} disabled={state.save === 'saved' || state.save === 'saving'}>Save</button>
        <button onClick={() => void preview()} disabled={!building.start} title={building.start ? 'Walk through the building in a new tab' : 'Choose a starting space first'}><Icon name="play" /> Preview building</button>
        <button className="se-primary" onClick={() => setPublishing(true)}><Icon name="send" /> Publish</button>
      </header>

      {state.save === 'conflict' && (
        <div className="se-banner" role="alert">
          This building was changed in another window.
          <button onClick={() => { removeLocal(building.id); location.reload(); }}>Load that version</button>
          <button onClick={() => { store.set({ save: 'waiting' }); void store.saveNow(true); }}>Keep mine</button>
        </div>
      )}
      {state.save === 'error' && <div className="se-banner" role="alert">{state.saveError} Your changes are kept in this browser.<button onClick={() => void store.saveNow()}>Try again</button></div>}

      <Sidebar store={store} incoming={incoming} setIncoming={setIncoming} dropTarget={dropTarget} />

      <main className="se-main">
        {mode === 'plan' && (
          <>
            <PlanCanvas store={store} options={options} incoming={incoming} dropTarget={dropTarget} fitSignal={fitSignal} />
            <div className="se-tools" role="toolbar" aria-label="Floor plan tools">
              <button aria-pressed={tool === 'select'} title="Select and move (V)" onClick={() => store.setTool('select')}><Icon name="cursor" /> Select</button>
              <button aria-pressed={tool === 'connect'} title="Connect two POIs (C)" onClick={() => store.setTool('connect')}><Icon name="link" /> Connect</button>
              <span />
              <button className="se-icon" aria-pressed={options.guides} title="Align to other spaces" aria-label="Align to other spaces" onClick={() => setOptions({ ...options, guides: !options.guides })}><Icon name="guide" /></button>
              <button className="se-icon" aria-pressed={options.snap} title="Snap to grid" aria-label="Snap to grid" onClick={() => setOptions({ ...options, snap: !options.snap })}><Icon name="grid" /></button>
              <button className="se-icon" aria-pressed={options.below} title="Show the floor below" aria-label="Show the floor below" onClick={() => setOptions({ ...options, below: !options.below })}><Icon name="layers" /></button>
              <button className="se-icon" title="Fit to screen (F)" aria-label="Fit to screen" onClick={() => setFitSignal((n) => n + 1)}><Icon name="fit" /></button>
            </div>
            {tool === 'connect' && (
              <div className="se-hint" role="status">
                {state.connectFrom ? 'Now click the matching POI in the other space. Switch floors on the left for stairs and lifts.' : 'Click the POI at the door you want to connect.'}
                <button onClick={() => store.setTool('select')}>Cancel</button>
              </div>
            )}
          </>
        )}
        {mode === '3d' && (
          <Building3D
            building={building} space={store.space} pois={store.pois} measured={building.instances.filter((i) => state.spaces.has(i.modelId)).length}
            selected={selection?.kind === 'instance' ? selection.id : selection?.kind === 'poi' ? selection.instanceId : null}
            onSelect={(id) => store.select(id ? { kind: 'instance', id } : null)} onOpen={(id) => openModelEditor(instanceOf(building, id)!.modelId)}
          />
        )}
        {mode === 'overview' && <Overview store={store} />}
      </main>
      {mode !== 'overview' && <Properties store={store} />}
      {studio && <ViewStudio key={`${studio.instanceId}${studio.purpose}${studio.connectionId}`} store={store} studio={studio} />}
      {publishing && <PublishDialog store={store} onClose={() => setPublishing(false)} />}
      {state.message && <div className="se-toast" role="status" data-error={state.message.error || undefined}>{state.message.text}</div>}
    </div>
  );
}

function Sidebar({ store, incoming, setIncoming, dropTarget }: {
  store: EditorStore;
  incoming: { modelId: string } | null;
  setIncoming(v: { modelId: string; x: number; y: number } | null): void;
  dropTarget: React.RefObject<((x: number, y: number) => Point | null) | null>;
}) {
  const { building, floorId, models, ready, spaces, selection, pois } = useEditor(store);
  const [tab, setTab] = useState<'library' | 'placed'>('library');
  const [query, setQuery] = useState('');
  const library = models.filter((m) => ready?.has(m.id) && m.name.toLowerCase().includes(query.trim().toLowerCase()));
  const drop = (modelId: string, at: Point | null) => {
    const { building: b, floorId: f } = store.get();
    if (at) return store.place(modelId, Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10);
    // added without dragging: to the right of what is there
    const here = b.instances.filter((i) => i.floorId === f);
    const right = here.length ? Math.max(...here.map((i) => i.x + (store.space(i.modelId).width * i.scale) / 2)) : 0;
    store.place(modelId, Math.round((here.length ? right + store.space(modelId).width / 2 + 1 : 0) * 10) / 10, 0);
  };
  const press = (e: React.PointerEvent, modelId: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const from = { x: e.clientX, y: e.clientY };
    let dragging = false;
    const move = (m: PointerEvent) => {
      if (!dragging && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 5) return;
      if (!dragging) store.set({ mode: 'plan', tool: 'select' });
      dragging = true;
      setIncoming({ modelId, x: m.clientX, y: m.clientY });
    };
    const end = (m: PointerEvent) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      setIncoming(null);
      const at = dragging && m.type === 'pointerup' ? dropTarget.current?.(m.clientX, m.clientY) : null;
      if (at) drop(modelId, at);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  };
  return (
    <nav className="se-side" aria-label="Floors and library" data-dragging={incoming ? true : undefined}>
      <section className="se-floors">
        <h2>Floors <button className="se-icon" title="Add a floor on top" aria-label="Add a floor" disabled={building.floors.length >= 60} onClick={() => {
          const id = newId('floor');
          store.edit((b) => ({ ...b, floors: [...b.floors, { id, name: floorName(b.floors.length), height: 3.5 }] }));
          store.set({ floorId: id, selection: null });
        }}><Icon name="plus" /></button></h2>
        {[...building.floors].reverse().map((f) => (
          <button key={f.id} aria-current={f.id === floorId || undefined} onClick={() => store.set({ floorId: f.id, selection: null, ...(store.get().mode === 'overview' ? { mode: 'plan' as const } : {}) })}>
            <b>{building.floors.indexOf(f)}</b><span>{f.name}</span><small>{building.instances.filter((i) => i.floorId === f.id).length}</small>
          </button>
        ))}
      </section>
      <div className="se-seg se-tabs" role="group" aria-label="List">
        <button aria-pressed={tab === 'library'} onClick={() => setTab('library')}>Library</button>
        <button aria-pressed={tab === 'placed'} onClick={() => setTab('placed')}>Placed ({building.instances.length})</button>
      </div>
      {tab === 'library' ? (
        <>
          <input type="search" placeholder="Search models" aria-label="Search models" value={query} onChange={(e) => setQuery(e.target.value)} />
          <ul className="se-library">
            {!ready && <li className="se-note"><span className="se-spin" /></li>}
            {library.map((m) => {
              const space = spaces.get(m.id);
              const placed = building.instances.filter((i) => i.modelId === m.id).length;
              const count = pois.get(m.id)?.length ?? 0;
              return (
                <li key={m.id} onPointerDown={(e) => press(e, m.id)} title="Drag onto the floor plan">
                  <div className="se-thumb">{space?.image ? <img src={space.image} alt="" draggable={false} /> : space ? <Icon name="cube" /> : <span className="se-spin" />}</div>
                  <div>
                    <strong>{m.name}</strong>
                    <small>{m.defaultAsset === 'pointcloud' ? 'Point cloud' : 'Gaussian splat'}{space && space.splats > 0 && ` · ${(space.splats / 1e6).toFixed(1)}M`}</small>
                    <small>{space && space.scaleFrom !== 'guess' ? `${space.width.toFixed(0)} × ${space.depth.toFixed(0)} m · ` : ''}{count} POI{count === 1 ? '' : 's'}{placed > 0 && <em>Placed{placed > 1 ? ` ×${placed}` : ''}</em>}</small>
                  </div>
                  <button className="se-icon" aria-label={`Add ${m.name} to this floor`} title="Add to this floor" onClick={() => { store.set({ mode: 'plan' }); drop(m.id, null); }}><Icon name="plus" /></button>
                </li>
              );
            })}
            {ready && !library.length && <li className="se-note">{query ? 'No model has that name.' : 'The library has no models yet.'}</li>}
          </ul>
        </>
      ) : (
        <ul className="se-placed">
          {building.floors.flatMap((f) => building.instances.filter((i) => i.floorId === f.id).map((i) => (
            <li key={i.id}>
              <button aria-current={(selection?.kind === 'instance' && selection.id === i.id) || undefined} onClick={() => store.select({ kind: 'instance', id: i.id })}>
                <span>{i.name}</span><small>{f.name}{building.start?.instanceId === i.id ? ' · Start' : ''}</small>
              </button>
              <button className="se-icon" aria-label={i.visible ? `Hide ${i.name}` : `Show ${i.name}`} onClick={() => store.edit((b) => changeInstance(b, i.id, { visible: !i.visible }))}><Icon name={i.visible ? 'eye' : 'eyeOff'} /></button>
            </li>
          )))}
          {!building.instances.length && <li className="se-note">Nothing placed yet.</li>}
        </ul>
      )}
    </nav>
  );
}

function PublishDialog({ store, onClose }: { store: EditorStore; onClose(): void }) {
  const { building, ready, published } = useEditor(store);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const issues = validate(building, store.pois, ready);
  const blocked = issues.some((i) => i.level === 'error');
  const link = new URL(`viewer.html?building=${encodeURIComponent(building.id)}`, location.href).href;
  const current = published && published.rev === building.rev;
  return (
    <dialog ref={ref} className="se-dialog" onClose={onClose}>
      <h2>Publish {building.name}</h2>
      <p>Publishing shows this building in your library, where anyone who can open the library can walk through it. Later edits stay private until you publish again.</p>
      <ul className="se-issues">
        {issues.filter((i) => i.level !== 'ok').map((i, n) => <li key={n} data-level={i.level}><div><Icon name={i.level === 'warn' ? 'warn' : 'close'} /><span>{i.text}</span></div></li>)}
        {issues.every((i) => i.level === 'ok') && <li data-level="ok"><div><Icon name="check" /><span>All checks passed.</span></div></li>}
      </ul>
      {!store.hasServer && <p className="se-warned">Publishing needs the viewer server. Restart it, then reload this page.</p>}
      {published && <p className="se-good">{current ? 'Published and up to date.' : 'Published. You have newer changes.'} <a href={link} target="_blank" rel="noreferrer">Open the building</a></p>}
      <div className="se-row">
        <button className="se-primary" disabled={busy || blocked || !store.hasServer} onClick={() => { setBusy(true); void store.publish().finally(() => setBusy(false)); }}>{busy ? 'Publishing…' : published ? 'Publish changes' : 'Publish'}</button>
        {published && <button disabled={busy} onClick={() => void store.unpublish()}>Unpublish</button>}
        <button onClick={() => ref.current?.close()}>Close</button>
      </div>
    </dialog>
  );
}

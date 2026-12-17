import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { Snapshot, ViewerSession } from '../engine/ViewerSession';
import { AiCleanLayer, type AiTool } from './AiCleanLayer';
import { download } from './SpatialPanel';

/**
 * AI Clean: click an object, SAGA selects every splat that belongs to it, the selection is
 * tinted, and only then is it erased. Everything erased can be restored, undone or compared.
 */
export function AiCleanPanel({ session, snapshot }: { session: ViewerSession; snapshot: Snapshot }) {
  const ai = useSyncExternalStore(session.ai.subscribe, session.ai.getSnapshot);
  const [tool, setTool] = useState<AiTool>('refine');
  const [strength, setStrength] = useState(70);
  const [original, setOriginal] = useState(false);
  const refining = tool === 'refine';
  const edits = session.refinements;
  const history = refining ? edits : session.ai;
  const [radius, setRadius] = useState(30);
  const [saved, setSaved] = useState<{ id: string; name: string } | null>(null);
  const ready = snapshot.status === 'ready';
  const saving = snapshot.eraser.saving;
  const total = snapshot.info?.splatCount ?? 0;

  useEffect(() => {
    if (ready && refining) session.loadPhotoDetail();
    if (ready && !refining) void session.ai.open();
  }, [session, ready, refining, edits]);
  const counter = session.counterReady && refining && ready;
  useEffect(()=>counter ? session.alignCounter() : undefined,[session,counter]);
  // the tint and the preview belong to this panel
  useEffect(() => () => {
    session.ai.clearSelection();
    session.ai.setCompare(false);
  }, [session]);

  useEffect(() => {
    if (saving || original || (!refining && ai.status !== 'ready')) return;
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input:not([type=range]):not([type=checkbox]), textarea')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        history.redo();
      } else if (e.key === 'Escape') session.ai.clearSelection();
      else if (!refining && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        session.ai.eraseSelection();
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [session, ai.status, history, refining, saving, original]);

  useEffect(() => () => {
    if (original) edits.refresh();
  }, [edits, original]);

  const save = async () => {
    const name = prompt('Name of the cleaned model', `${session.modelName ?? 'Model'} (AI cleaned)`)?.trim();
    if (!name) return;
    const id = await session.saveErased(name);
    if (id) setSaved({ id, name });
  };
  const percent = (n: number) => (total ? ` (${((n / total) * 100).toFixed(n / total < 0.01 ? 2 : 1)}%)` : '');
  const working = ai.status === 'checking' || ai.status === 'loading';

  return (
    <aside className="ns-panel ns-ai" aria-label="AI Clean">
      {((refining && session.photoStatus !== 'loading' && session.photoStatus !== 'idle') || (!refining && ai.status === 'ready')) && ready && !saving && !original && createPortal(<AiCleanLayer session={session} tool={tool} radius={radius} strength={strength / 100} />, document.querySelector('.ns-viewer')!)}
      <h2>AI Clean</h2>

      <div className="ns-row">
        <button disabled={!!saving} aria-pressed={refining} className={refining ? 'ns-primary' : ''} onClick={() => {
          session.ai.clearSelection();
          session.ai.setCompare(false);
          setTool('refine');
        }}>Refine</button>
        <button disabled={!!saving || original} aria-pressed={!refining} onClick={() => setTool('click')}>Select &amp; erase</button>
      </div>
      {refining && <>
        <strong>{{
          idle: 'Checking capture...',
          loading: 'Matching photos to this model...',
          ready: session.counterReady ? 'Reception photo ready' : 'Photo detail active',
          missing: 'Geometry only. No capture data found.',
          invalid: 'Geometry only. Could not verify the photo data.'
        }[session.photoStatus]}</strong>
        {session.counterReady && session.photoStatus === 'ready' && <small>Reset camera (R) and brush the blue counter for the original photo. The photo preview hides when you walk away. Export adds 3D splats at estimated depths.</small>}
        {!session.counterReady && session.photoStatus === 'ready' && <small>Uses original photos where multiple views agree. Other areas get geometry refinement only.</small>}
        <small>Paint over blur. Release to tighten visible splats, especially at depth edges. Right-drag to turn, scroll to zoom.</small>
        <label>Radius {radius} px <input type="range" min="6" max="150" value={radius} onChange={e => setRadius(+e.target.value)} /></label>
        <label>Strength {strength}% <input type="range" min="10" max="100" value={strength} onChange={e => setStrength(+e.target.value)} /></label>
        <div className="ns-row">
          <button disabled={!edits.count || original || !!saving} onClick={() => edits.undo()}>Undo</button>
          <button disabled={!edits.canRedo || original || !!saving} onClick={() => edits.redo()}>Redo</button>
        </div>
        <label className="ns-check"><input type="checkbox" disabled={!edits.count || !!saving} checked={original} onChange={e => {
          setOriginal(e.target.checked);
          edits.refresh(e.target.checked);
        }} />Before refinement ({edits.count} strokes)</label>
      </>}
      {!refining && <>
      {working && (
        <>
          <small>{ai.stage || 'Working'}…</small>
          <div className="ns-bar"><div style={{ width: `${Math.round(ai.progress * 100)}%` }} /></div>
        </>
      )}

      {ai.status === 'unavailable' && (
        <>
          <small className="ns-warn">{ai.message ?? 'This model has no AI features yet.'}</small>
          {!ai.message && (
            <small>
              AI Clean needs SAGA features for each model: they are trained once on the GPU server from the model’s original capture
              (see docs/AI_CLEAN.md). Refine works without them.
            </small>
          )}
        </>
      )}
      {ai.status === 'error' && (
        <>
          <small className="ns-warn">{ai.message}</small>
          <button onClick={() => session.ai.reset()}>Try again</button>
        </>
      )}

      {ai.status === 'ready' && (
        <>
          <div className="ns-row ns-tools" role="group" aria-label="Selection tool">
            <button aria-pressed={tool === 'click'} className={tool === 'click' ? 'ns-primary' : ''} onClick={() => setTool('click')}>Click an object</button>
            <button aria-pressed={tool === 'brush'} className={tool === 'brush' ? 'ns-primary' : ''} onClick={() => setTool('brush')}>Brush</button>
          </div>
          <small>
            {tool === 'click'
              ? 'Click an object to select it. Click more to add, Alt-click to take away. Drag to turn the view.'
              : 'Paint over splats to add them to the selection. Right-drag turns the view.'}
          </small>
          {tool === 'brush' && (
            <label>
              <span>Brush size<b>{radius * 2} px</b></span>
              <input type="range" min={8} max={120} step={2} value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
            </label>
          )}

          <h2>Selection</h2>
          <label>
            <span>Object size<b>{ai.scale < 0.2 ? 'part' : ai.scale > 0.8 ? 'whole' : ai.scale.toFixed(2)}</b></span>
            <input type="range" min={0} max={1} step={0.01} value={ai.scale} onChange={(e) => session.ai.setScale(Number(e.target.value))} />
          </label>
          <label>
            <span>Strictness<b>{ai.threshold.toFixed(3)}</b></span>
            <input type="range" min={0.5} max={0.99} step={0.005} value={ai.threshold} onChange={(e) => session.ai.setThreshold(Number(e.target.value))} />
          </label>
          <small>
            {ai.busy ? 'Selecting…' : ai.selected ? `${ai.selected.toLocaleString()} splats selected${percent(ai.selected)}, shown in pink.` : 'Nothing selected.'}
          </small>
          <div className="ns-row">
            <button className="ns-primary" disabled={!ai.selected || !!saving} onClick={() => session.ai.eraseSelection()}>Erase</button>
            <button disabled={!ai.selected} aria-pressed={ai.previewing} onClick={() => session.ai.setPreview(!ai.previewing)}>
              {ai.previewing ? 'Show selection' : 'Preview result'}
            </button>
            <button disabled={!ai.adds && !ai.subtracts} onClick={() => session.ai.undoPrompt()}>Undo click</button>
            <button disabled={!ai.selected && !ai.adds} onClick={() => session.ai.clearSelection()}>Clear</button>
          </div>

          <h2>Changes</h2>
          <div className="ns-row">
            <button disabled={!ai.canUndo || !!saving} onClick={() => session.ai.undo()}>Undo</button>
            <button disabled={!ai.canRedo || !!saving} onClick={() => session.ai.redo()}>Redo</button>
            <button disabled={original || (!ai.erased && !edits.count) || !!saving} onClick={() => session.ai.restoreAll()}>Restore all</button>
          </div>
          {ai.ops.length > 0 && (
            <ul className="ns-ai-ops">
              {ai.ops.map((op) => (
                <li key={op.id} className={op.active ? '' : 'ns-off'}>
                  <span>{op.label}<b>{op.count.toLocaleString()}</b></span>
                  <button disabled={!!saving} onClick={() => session.ai.toggle(op.id)}>{op.active ? 'Restore' : 'Erase again'}</button>
                </li>
              ))}
            </ul>
          )}
          {ai.erased > 0 && (
            <>
              <small>{ai.erased.toLocaleString()} splats erased{percent(ai.erased)}. Your original file is not changed.</small>
              <label className="ns-check">
                <input type="checkbox" checked={ai.comparing} onChange={(e) => session.ai.setCompare(e.target.checked)} />
                Show the original
              </label>
            </>
          )}

        </>
      )}
      </>}
          <h2>Export</h2>
          <div className="ns-row">
            {session.canSaveErased && (
              <button className="ns-primary" disabled={original || (!ai.erased && !edits.count) || !!saving} onClick={() => void save()}>{saving ?? 'Save as new model'}</button>
            )}
            <button disabled={original || (!ai.erased && !edits.count) || !!saving} onClick={() => void session.erasedFile().then((file) => file && download(file.blob, file.name))}>
              {session.canSaveErased ? 'Download copy' : (saving ?? 'Download copy')}
            </button>
          </div>
          <small>Both write a new .ply. The model in the library stays as it is. Splats erased with the Eraser brush are included.</small>
          {saved && <small>Saved. <a href={`viewer.html?edit=1&model=${encodeURIComponent(saved.id)}`}>Open “{saved.name}”</a></small>}
    </aside>
  );
}

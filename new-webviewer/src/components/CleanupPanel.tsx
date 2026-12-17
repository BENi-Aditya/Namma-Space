import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Snapshot, ViewerSession } from '../engine/ViewerSession';
import { EraserLayer } from './EraserLayer';
import { download } from './SpatialPanel';

const FIELDS = [
  ['minOpacity', 'Hide opacity below', 0, 0.5, 0.01, ''],
  ['maxSize', 'Hide splats larger than', 0, 3, 0.05, ' m'],
  ['clusterVoxel', 'Clump grouping distance', 0, 1, 0.05, ' m'],
  ['minCluster', 'Smallest clump to keep', 0, 20000, 100, ''],
] as const;

/** Brush over blobs to erase them; kept out of the library until it is saved as a new model. */
function Eraser({ session, snapshot }: { session: ViewerSession; snapshot: Snapshot }) {
  const [on, setOn] = useState(false);
  const [radius, setRadius] = useState(40);
  const [bigOnly, setBigOnly] = useState(false);
  const [saved, setSaved] = useState<{ id: string; name: string } | null>(null);
  const { strokes, erased, saving } = snapshot.eraser;
  const ready = snapshot.status === 'ready';

  useEffect(() => {
    const undo = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement).closest?.('input:not([type=range]):not([type=checkbox])')) return;
      e.preventDefault();
      session.undoErase();
    };
    window.addEventListener('keydown', undo);
    return () => window.removeEventListener('keydown', undo);
  }, [session]);

  const save = async () => {
    const name = prompt('Name of the cleaned model', `${session.modelName ?? 'Model'} (erased)`)?.trim();
    if (!name) return;
    const id = await session.saveErased(name);
    if (id) setSaved({ id, name });
  };

  return (
    <>
      {on && ready && !saving && createPortal(<EraserLayer session={session} radius={radius} minSize={bigOnly ? 0.15 : 0} />, document.querySelector('.ns-viewer')!)}
      <h2>Eraser brush</h2>
      <button className={on ? '' : 'ns-primary'} aria-pressed={on} disabled={!ready || !!saving} onClick={() => setOn(!on)}>
        {on ? 'Stop erasing' : 'Erase by hand'}
      </button>
      {on && <small>Left-drag over blobs to erase them. Right-drag turns the view, the wheel zooms, Ctrl+Z undoes.</small>}
      <label>
        <span>Brush size<b>{radius * 2} px</b></span>
        <input type="range" min={8} max={200} step={2} value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
      </label>
      <label className="ns-check">
        <input type="checkbox" checked={bigOnly} onChange={(e) => setBigOnly(e.target.checked)} />
        Keep small splats (erase only large, blurry ones)
      </label>
      {bigOnly ? (
        <small className="ns-warn">Small shards stay. Untick this to erase everything under the brush.</small>
      ) : (
        <small>Erases everything under the brush, at every depth. Turn the view so no wall or furniture is behind it.</small>
      )}
      {strokes > 0 && (
        <>
          <small>{erased.toLocaleString()} splats erased in {strokes} stroke{strokes > 1 ? 's' : ''}.</small>
          <div className="ns-row">
            <button disabled={!!saving} onClick={() => session.undoErase()}>Undo</button>
            <button disabled={!!saving} onClick={() => session.undoErase(true)}>Undo all</button>
          </div>
          <div className="ns-row">
            {session.canSaveErased && <button className="ns-primary" disabled={!!saving} onClick={() => void save()}>{saving ?? 'Save as new model'}</button>}
            <button
              disabled={!!saving}
              onClick={() => void session.erasedFile().then((file) => file && download(file.blob, file.name))}
            >
              {session.canSaveErased ? 'Download copy' : (saving ?? 'Download copy')}
            </button>
          </div>
        </>
      )}
      {saved && session.hidesBlobs && <small className="ns-warn">The outer blobs Automate hides here will show again in the new model. Run Automate on it too.</small>}
      {saved && <small>Saved. <a href={`viewer.html?edit=1&model=${encodeURIComponent(saved.id)}`}>Open “{saved.name}”</a></small>}
    </>
  );
}

export function CleanupPanel({ session, snapshot }: { session: ViewerSession; snapshot: Snapshot }) {
  const [values, setValues] = useState({ minOpacity: 0, maxSize: 1.5, clusterVoxel: 0.25, minCluster: 700 });
  const [outside, setOutside] = useState(false);
  const [margin, setMargin] = useState(0.5);
  const [vertical, setVertical] = useState(4);
  const { cleanup, geometry } = snapshot;

  // red preview points only while this panel is open
  useEffect(() => () => session.hidePreview(), [session]);

  if (!session.canCleanUp) {
    return (
      <aside className="ns-panel" aria-label="Cleanup">
        <h2>Cleanup</h2>
        <small>Cleanup works on uncompressed Gaussian .ply files only.</small>
      </aside>
    );
  }

  const preview = () => {
    const upm = session.unitsPerMeter();
    void session.previewCleanup({
      minOpacity: values.minOpacity,
      maxSize: values.maxSize * upm,
      clusterVoxel: values.clusterVoxel * upm,
      minCluster: values.minCluster,
      outsideMargin: outside && geometry ? margin * upm : null,
      verticalMargin: vertical * upm,
    });
  };

  const result = cleanup.result;
  return (
    <aside className="ns-panel" aria-label="Cleanup">
      <Eraser session={session} snapshot={snapshot} />
      <h2>Automatic cleanup</h2>
      <small>Your file is never modified. Preview marks removed splats in red.</small>
      {FIELDS.map(([key, label, min, max, step, unit]) => (
        <label key={key}>
          <span>{label}<b>{values[key] ? `${values[key]}${unit}` : 'off'}</b></span>
          <input type="range" min={min} max={max} step={step} value={values[key]} onChange={(e) => setValues({ ...values, [key]: Number(e.target.value) })} />
        </label>
      ))}
      {values.minOpacity > 0 && (
        <small className="ns-warn">Reconstructed floors and ceilings are often built from faint splats. Check for holes after applying.</small>
      )}
      <label className="ns-check">
        <input type="checkbox" disabled={!geometry} checked={outside && !!geometry} onChange={(e) => setOutside(e.target.checked)} />
        Hide everything outside the boundaries
      </label>
      {!geometry && <small>Needs a floor plan or collision mesh.</small>}
      {outside && geometry && (
        <label>
          <span>Margin around walls<b>{margin} m</b></span>
          <input type="range" min={0} max={2} step={0.1} value={margin} onChange={(e) => setMargin(Number(e.target.value))} />
        </label>
      )}
      {outside && geometry && (
        <label>
          <span>Margin below / above<b>{vertical} m</b></span>
          <input type="range" min={0} max={10} step={0.5} value={vertical} onChange={(e) => setVertical(Number(e.target.value))} />
          {vertical < 2 && <small className="ns-warn">Glossy floors store reflections below the floor; a tight value can leave holes.</small>}
        </label>
      )}
      <button className="ns-primary" disabled={cleanup.busy} onClick={preview}>
        {cleanup.busy ? `Analysing ${cleanup.progress}%` : 'Preview'}
      </button>
      {result && (
        <>
          <small>
            Removes {(result.total - result.kept).toLocaleString()} of {result.total.toLocaleString()} (
            {(((result.total - result.kept) / result.total) * 100).toFixed(1)}%)
            {Object.entries(result.removed).map(([k, v]) => ` · ${k} ${v.toLocaleString()}`)}
          </small>
          <div className="ns-row">
            {cleanup.applied ? (
              <button onClick={() => void session.revertCleanup()}>Show original</button>
            ) : (
              <button onClick={() => void session.applyCleanup()}>Apply</button>
            )}
            <button
              onClick={() => {
                const file = session.cleanedFile();
                if (file) download(file.blob, file.name);
              }}
            >
              Download copy
            </button>
          </div>
        </>
      )}
    </aside>
  );
}

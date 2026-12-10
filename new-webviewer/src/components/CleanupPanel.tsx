import { useEffect, useState } from 'react';
import type { Snapshot, ViewerSession } from '../engine/ViewerSession';
import { download } from './SpatialPanel';

const FIELDS = [
  ['minOpacity', 'Hide opacity below', 0, 0.5, 0.01, ''],
  ['maxSize', 'Hide splats larger than', 0, 3, 0.05, ' m'],
  ['clusterVoxel', 'Clump grouping distance', 0, 1, 0.05, ' m'],
  ['minCluster', 'Smallest clump to keep', 0, 20000, 100, ''],
] as const;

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
      <h2>Cleanup</h2>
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

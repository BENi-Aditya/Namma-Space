import { useRef, useState } from 'react';
import type { Snapshot, ViewerSession } from '../engine/ViewerSession';

interface Props {
  session: ViewerSession;
  snapshot: Snapshot;
  onEditPlan(): void;
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function SpatialPanel({ session, snapshot, onEditPlan }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const poiInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [coordinates, setCoordinates] = useState<'viewer' | 'file'>('viewer');
  const { geometry, agent } = snapshot;

  return (
    <aside className="ns-panel" aria-label="Boundaries and collision">
      <h2>Boundaries</h2>
      {geometry ? (
        <small>
          {geometry.name}: {geometry.triangles.toLocaleString()} triangles
          {geometry.walkable ? '' : ' (no walkable floor)'}
        </small>
      ) : (
        <small>No collision geometry. Splats alone cannot stop the camera.</small>
      )}
      {geometry?.warnings.map((w) => <small key={w} className="ns-warn">{w}</small>)}
      <div className="ns-row">
        <button onClick={onEditPlan}>{snapshot.geometry?.source === 'plan' ? 'Edit floor plan' : 'Draw floor plan'}</button>
        <button onClick={() => input.current?.click()}>Import</button>
      </div>
      <label>
        <span>GLB coordinates</span>
        <select value={coordinates} onChange={(e) => setCoordinates(e.target.value as 'viewer' | 'file')}>
          <option value="viewer">Viewer space (Y up)</option>
          <option value="file">Same as the splat file</option>
        </select>
      </label>
      <input
        ref={input}
        type="file"
        accept=".glb,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void session.importGeometry(file, coordinates);
          e.target.value = '';
        }}
      />

      {geometry && (
        <>
          <div className="ns-row">
            {session.geometry.plan && (
              <button
                onClick={() => download(new Blob([JSON.stringify(session.geometry.plan, null, 2)], { type: 'application/json' }), 'floor-plan.spatial.json')}
              >
                Export plan
              </button>
            )}
            <button onClick={() => session.removeGeometry()}>Remove</button>
          </div>
          <label className="ns-check">
            <input type="checkbox" checked={snapshot.collisionEnabled} onChange={(e) => session.setCollisionEnabled(e.target.checked)} />
            Collision on
          </label>
          <label className="ns-check">
            <input type="checkbox" checked={snapshot.showCollision} onChange={(e) => session.setDisplay({ showCollision: e.target.checked })} />
            Show collision boundaries
          </label>
          <label className="ns-check">
            <input type="checkbox" checked={snapshot.showWalkable} onChange={(e) => session.setDisplay({ showWalkable: e.target.checked })} />
            Show walkable surfaces
          </label>
          <label className="ns-check">
            <input type="checkbox" checked={snapshot.showPath} onChange={(e) => session.setDisplay({ showPath: e.target.checked })} />
            Show navigation path
          </label>

          <h2>Movement</h2>
          <label>
            <span>Walking speed<b>{snapshot.speed.toFixed(1)} m/s</b></span>
            <input type="range" min={0.5} max={4} step={0.1} value={snapshot.speed} onChange={(e) => session.setSpeed(Number(e.target.value))} />
          </label>

          <h2>Locations ({snapshot.pois.length})</h2>
          <input className="ns-text" placeholder="Name of this spot" value={name} onChange={(e) => setName(e.target.value)} />
          <input className="ns-text" placeholder="Category (optional)" value={category} onChange={(e) => setCategory(e.target.value)} />
          <div className="ns-row">
            <button disabled={!snapshot.walking || !name.trim()} onClick={() => { session.addPoiHere(name, category); setName(''); }}>
              Add here
            </button>
            <button onClick={() => poiInput.current?.click()}>Import</button>
          </div>
          {snapshot.pois.length > 0 && (
            <div className="ns-row">
              <button onClick={() => download(new Blob([JSON.stringify({ version: 1, pois: snapshot.pois }, null, 2)], { type: 'application/json' }), 'locations.pois.json')}>
                Export
              </button>
              <button onClick={() => session.clearPois()}>Clear all</button>
            </div>
          )}
          <input
            ref={poiInput}
            type="file"
            accept=".json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void session.importPois(file);
              e.target.value = '';
            }}
          />

          <h2>Body (metres)</h2>
          {([
            ['radius', 'Collision radius', 0.1, 0.6],
            ['eyeHeight', 'Eye height', 0.8, 2.2],
            ['stepHeight', 'Max step', 0.05, 0.6],
          ] as const).map(([key, label, min, max]) => (
            <label key={key}>
              <span>{label}<b>{agent[key].toFixed(2)}</b></span>
              <input type="range" min={min} max={max} step={0.05} value={agent[key]} onChange={(e) => session.setAgent({ [key]: Number(e.target.value) })} />
            </label>
          ))}
          <label>
            <span>Scene units per metre</span>
            <input
              type="number"
              step="0.05"
              min="0.01"
              key={geometry.unitsPerMeter}
              defaultValue={Number(geometry.unitsPerMeter.toFixed(3))}
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (value > 0 && Math.abs(value - geometry.unitsPerMeter) > 1e-3) session.setUnitsPerMeter(value);
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          </label>
        </>
      )}
    </aside>
  );
}

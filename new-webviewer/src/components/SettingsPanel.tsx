import { useState } from 'react';
import type { CameraConfig } from '../camera/CameraConfig';
import type { Snapshot, ViewerSession } from '../engine/ViewerSession';
import type { UpAxis } from '../scene/orientation';

type SliderKey = 'rotateSensitivity' | 'zoomSensitivity' | 'panSensitivity' | 'damping';

const SLIDERS: { key: SliderKey; label: string; min: number; max: number; step: number }[] = [
  { key: 'rotateSensitivity', label: 'Rotation speed', min: 0.25, max: 3, step: 0.05 },
  { key: 'zoomSensitivity', label: 'Zoom speed', min: 0.25, max: 3, step: 0.05 },
  { key: 'panSensitivity', label: 'Slide speed', min: 0.25, max: 3, step: 0.05 },
  { key: 'damping', label: 'Smoothing (s)', min: 0, max: 0.4, step: 0.01 },
];

export function SettingsPanel({ session, snapshot }: { session: ViewerSession; snapshot: Snapshot }) {
  const [config, setConfig] = useState<CameraConfig>({ ...session.camera.config });
  const [copied, setCopied] = useState(false);
  const orientation = snapshot.orientation!;

  const change = (patch: Partial<CameraConfig>) => {
    Object.assign(session.camera.config, patch);
    setConfig({ ...session.camera.config });
  };

  const save = () => {
    const view = session.saveCurrentView();
    if (!view) return;
    navigator.clipboard
      ?.writeText(JSON.stringify(view, null, 2))
      .then(() => setCopied(true))
      .catch(() => {});
  };

  return (
    <aside className="ns-panel" aria-label="Settings">
      <h2>Camera</h2>
      {SLIDERS.map((s) => (
        <label key={s.key}>
          <span>{s.label}<b>{config[s.key].toFixed(2)}</b></span>
          <input type="range" min={s.min} max={s.max} step={s.step} value={config[s.key]} onChange={(e) => change({ [s.key]: Number(e.target.value) })} />
        </label>
      ))}
      <label>
        <span>Walkthrough drag</span>
        <select value={config.lookDrag} onChange={(e) => change({ lookDrag: e.target.value as CameraConfig['lookDrag'] })}>
          <option value="grab">Drag the scene</option>
          <option value="turn">Turn toward drag</option>
        </select>
      </label>

      {snapshot.library && (
        <>
          <h2>Library model</h2>
          <button disabled={!snapshot.library.canSave} onClick={() => void session.saveLibraryView()}>Save view to library</button>
          {!snapshot.library.canSave && <small>Saving needs the local server (start-viewer or start-admin).</small>}
          <h2>Crop</h2>
          {(['x', 'y', 'z'] as const).map((axis) =>
            (['Min', 'Max'] as const).map((end) => {
              const key = `${axis}${end}` as const;
              return (
                <label key={key}>
                  <span>{axis.toUpperCase()} {end.toLowerCase()}<b>{snapshot.crop[key]}%</b></span>
                  <input type="range" min={0} max={100} value={snapshot.crop[key]} onChange={(e) => session.setCrop({ ...snapshot.crop, [key]: e.target.value })} />
                </label>
              );
            }),
          )}
        </>
      )}

      <h2>Start view</h2>
      <div className="ns-row">
        <button onClick={save}>Use current view</button>
        <button disabled={!snapshot.hasSavedView} onClick={() => { session.clearSavedView(); setCopied(false); }}>Clear</button>
      </div>
      {copied && <small>Saved on this device. JSON copied to clipboard.</small>}

      <h2>Orientation</h2>
      <label>
        <span>File up axis</span>
        <select value={orientation.up} onChange={(e) => session.setOrientation({ ...orientation, up: e.target.value as UpAxis })}>
          <option value="-y">−Y (standard 3DGS)</option>
          <option value="+y">+Y</option>
          <option value="+z">+Z (Nerfstudio)</option>
          <option value="-z">−Z</option>
        </select>
      </label>
      {(['tiltX', 'tiltZ'] as const).map((k) => (
        <label key={k}>
          <span>{k === 'tiltX' ? 'Level front–back' : 'Level left–right'}<b>{orientation[k].toFixed(1)}°</b></span>
          <input type="range" min={-30} max={30} step={0.5} value={orientation[k]} onChange={(e) => session.setOrientation({ ...orientation, [k]: Number(e.target.value) })} />
        </label>
      ))}

      <div className="ns-row">
        <button onClick={() => session.levelToFloor()}>Level to floor</button>
      </div>

      <h2>Room</h2>
      <label className="ns-check">
        <input type="checkbox" checked={snapshot.roomOnly} onChange={(e) => session.setRoomDisplay({ roomOnly: e.target.checked })} />
        Show only the room in overview
      </label>
      {snapshot.roomOnly && (
        <label>
          <span>Overview margin<b>{snapshot.roomMargin.toFixed(1)} m</b></span>
          <input type="range" min={0} max={3} step={0.1} value={snapshot.roomMargin} onChange={(e) => session.setRoomDisplay({ roomMargin: Number(e.target.value) })} />
        </label>
      )}

      <h2>Rendering</h2>
      <label>
        <span>Quality</span>
        <select value={session.quality ?? 'default'} onChange={(e) => session.setQuality(e.target.value as never)}>
          <option value="performance">Performance (half resolution)</option>
          <option value="default">Default (full resolution)</option>
          <option value="high">High</option>
          <option value="max">Max</option>
        </select>
      </label>
      <small>High and Max only raise the splat budget of streamed LOD scenes.</small>
    </aside>
  );
}

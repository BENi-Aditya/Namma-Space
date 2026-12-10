import { useEffect, useState } from 'react';
import type { SceneInfo, ViewerSession } from '../engine/ViewerSession';

/** Scene facts plus live diagnostics. Polls twice a second; nothing re-renders per frame. */
export function InfoPanel({ session, info }: { session: ViewerSession; info: SceneInfo }) {
  const [stats, setStats] = useState(() => session.getStats());
  useEffect(() => {
    const id = setInterval(() => setStats(session.getStats()), 500);
    return () => clearInterval(id);
  }, [session]);

  const rows: [string, string][] = [
    ['File', info.name],
    ['Size', `${(info.size / 1048576).toFixed(1)} MB`],
    ['Format', info.format],
    ['Gaussians', info.splatCount?.toLocaleString() ?? 'not read for this format'],
    ['SH degree', info.shDegree?.toString() ?? '—'],
    ['Load time', `${info.loadSeconds.toFixed(1)} s`],
    ['Renderer', stats ? (stats.backend === 'webgpu' ? 'WebGPU (GPU sort)' : 'WebGL2 (CPU sort)') : '—'],
    ['Resolution', stats ? `${stats.width} × ${stats.height}` : '—'],
    ['Frames', stats ? (stats.fps ? `${stats.fps} fps${stats.frameMs ? ` · ${stats.frameMs.toFixed(1)} ms` : ''}` : 'idle (renders on change)') : '—'],
  ];
  if (info.invalidFraction > 0) rows.push(['Invalid positions', `${(info.invalidFraction * 100).toFixed(2)} %`]);

  return (
    <aside className="ns-panel" aria-label="Scene information">
      <h2>Scene</h2>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {info.comments.length > 0 && <small>{info.comments.join(' · ')}</small>}
    </aside>
  );
}

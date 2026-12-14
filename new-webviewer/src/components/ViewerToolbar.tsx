import type { ReactNode } from 'react';
import type { CameraMode } from '../camera/CameraConfig';
import type { Panel } from './Viewer';

interface Props {
  ready: boolean;
  /** Walkthrough, inspection, reset, information and fullscreen only. */
  viewOnly?: boolean;
  mode: CameraMode;
  panel: Panel;
  fullscreen: boolean;
  onMode(mode: CameraMode): void;
  onReset(): void;
  onOpen?(): void;
  onPanel(panel: Exclude<Panel, null>): void;
  onFullscreen(): void;
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

const ICONS = {
  look: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  orbit: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9l8-4.5M12 12L4 7.5M12 12v9',
  reset: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5',
  open: 'M12 16V4m0 0L7 9m5-5l5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10v5m0-8.5v.01',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm-6 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  walls: 'M3 5h18v14H3V5Zm8 0v5m0 4v5M3 12h4',
  pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  clean: 'M5 20h14M8 20l1-9h6l1 9M12 11V4m-5 3l1.5 1.5M17 7l-1.5 1.5',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
};

function Button(props: { label: string; icon: string; active?: boolean; disabled?: boolean; onClick(): void; children?: ReactNode }) {
  return (
    <button type="button" title={props.label} aria-label={props.label} aria-pressed={props.active} disabled={props.disabled} onClick={props.onClick}>
      <Icon d={props.icon} />
    </button>
  );
}

export function ViewerToolbar(p: Props) {
  return (
    <nav className="ns-toolbar" aria-label="Viewer controls">
      <Button label="Walkthrough (navigation) view" icon={ICONS.look} active={p.ready && p.mode === 'look'} disabled={!p.ready} onClick={() => p.onMode('look')} />
      <Button label="Inspection view (O)" icon={ICONS.orbit} active={p.ready && p.mode === 'orbit'} disabled={!p.ready} onClick={() => p.onMode('orbit')} />
      <Button label="Reset camera (R)" icon={ICONS.reset} disabled={!p.ready} onClick={p.onReset} />
      <span className="ns-sep" />
      {!p.viewOnly && (
        <>
      <Button label="Points of interest" icon={ICONS.pin} active={p.panel === 'pois'} disabled={!p.ready} onClick={() => p.onPanel('pois')} />
      <Button label="Boundaries and collision" icon={ICONS.walls} active={p.panel === 'spatial'} disabled={!p.ready} onClick={() => p.onPanel('spatial')} />
      <Button label="Clean up floating splats" icon={ICONS.clean} active={p.panel === 'cleanup'} disabled={!p.ready} onClick={() => p.onPanel('cleanup')} />
      <span className="ns-sep" />
      {p.onOpen && <Button label="Open scene file" icon={ICONS.open} onClick={p.onOpen} />}
        </>
      )}
      <Button label="Scene information (I)" icon={ICONS.info} active={p.panel === 'info'} disabled={!p.ready} onClick={() => p.onPanel('info')} />
      {!p.viewOnly && <Button label="Settings" icon={ICONS.settings} active={p.panel === 'settings'} disabled={!p.ready} onClick={() => p.onPanel('settings')} />}
      <Button label={p.fullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'} icon={p.fullscreen ? ICONS.shrink : ICONS.expand} onClick={p.onFullscreen} />
    </nav>
  );
}

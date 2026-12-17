/**
 * One real model on screen, through the existing viewer engine. The Super Editor uses it to
 * place entrances; visitors use it to walk through a building, one space at a time.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { CameraPose } from '../camera/CameraController';
import { forwardOf } from '../camera/CameraController';
import { ViewerSession } from '../engine/ViewerSession';
import type { ModelEntry } from '../library/manifest';
import type { PoiRecord } from '../pois/model';
import { cellAt, isWalkable } from '../navigation/navgrid';
import { orientationQuat } from '../scene/orientation';
import { DEG, type Vec3Tuple } from '../utils/math';
import { Quat, Vec3 } from 'playcanvas';
import { loadFull, loadSpace } from './api';
import { fileToLocal, localToFile, scanEdge, type Instance, type Space, type View, type XYZ } from './model';
import { tiltScene } from './tilt';
import '../styles/viewer.css';

const preference = new URLSearchParams(location.search).has('webgl') ? 'webgl' : 'webgpu';

export const useSession = () => useState(() => new ViewerSession(preference))[0];
export const useSnapshot = (session: ViewerSession) => useSyncExternalStore(session.subscribe, session.getSnapshot);

const frameOf = (session: ViewerSession): Quat => orientationQuat(session.getSnapshot().orientation!);
const turn = (q: Quat, p: ArrayLike<number>): Vec3Tuple => {
  const v = q.transformVector(new Vec3(p[0], p[1], p[2]));
  return [v.x, v.y, v.z];
};
export const toScene = (session: ViewerSession, p: XYZ): Vec3Tuple => turn(frameOf(session), [p.x, p.y, p.z]);
export const toFile = (session: ViewerSession, p: Vec3Tuple): XYZ => {
  const [x, y, z] = turn(frameOf(session).invert(), p);
  return { x, y, z };
};

/** What is on screen now, kept in the model file's coordinates. */
export function captureView(session: ViewerSession): View {
  const pose = session.walkPose();
  const f = forwardOf(pose.yaw, pose.pitch);
  const reach = session.unitsPerMeter();
  return { position: toFile(session, pose.position), target: toFile(session, pose.position.map((v, i) => v + f[i] * reach) as Vec3Tuple) };
}

const facing = (from: Vec3Tuple, to: Vec3Tuple) => {
  const d = to.map((v, i) => v - from[i]);
  const flat = Math.hypot(d[0], d[2]);
  return { yaw: Math.atan2(-d[0], -d[2]) / DEG, pitch: Math.atan2(d[1], flat) / DEG };
};

export function poseOf(session: ViewerSession, view: View): CameraPose {
  const position = toScene(session, view.position);
  return { position, ...facing(position, toScene(session, view.target)), fov: session.camera.getTargetPose().fov };
}

/** The far end of the widest clear view over the walkable floor, or null without one. */
function openDirection(session: ViewerSession, from: Vec3Tuple): Vec3Tuple | null {
  const grid = session.navigation.grid;
  if (!grid) return null;
  const unit = session.unitsPerMeter();
  const turns = 48;
  const runs = Array.from({ length: turns }, (_, k) => {
    const a = (k / turns) * Math.PI * 2;
    let metres = 0;
    while (metres < 15 && isWalkable(grid, cellAt(grid, from[0] + Math.cos(a) * (metres + 0.2) * unit, from[2] + Math.sin(a) * (metres + 0.2) * unit))) metres += 0.2;
    return metres;
  });
  // neighbours count too, so a narrow gap does not beat a room
  const score = runs.map((_, k) => [-3, -2, -1, 0, 1, 2, 3].reduce((sum, n) => sum + runs[(k + n + turns) % turns], 0));
  const best = score.indexOf(Math.max(...score));
  if (runs[best] < 1) return null;
  const a = (best / turns) * Math.PI * 2;
  return [from[0] + Math.cos(a) * runs[best] * unit, from[1], from[2] + Math.sin(a) * runs[best] * unit];
}

/** Stand in front of a door, facing it, inside what was scanned. */
export function standAtDoor(session: ViewerSession, door: XYZ, space?: Space) {
  const pose = poseAtDoor(session, door, space, 1.2);
  session.enterAt({ ...pose, yaw: facing(pose.position, toScene(session, door)).yaw, pitch: 0 });
}

/** Walk to a door; where the walkable floor has no way there, stand at it directly. */
export function walkToDoor(session: ViewerSession, door: XYZ) {
  const at = toScene(session, door);
  if (session.camera.mode !== 'look') session.setMode('look');
  const world = session.geometry.world;
  const stand = world && session.geometry.findStanding(at[0], at[2]);
  const now = session.camera.getTargetPose();
  if (!world || !stand) return session.enterAt({ ...now, position: [at[0], now.position[1], at[2]], pitch: 0 });
  const look = facing(now.position, at);
  session.camera.aim(look.yaw, Math.max(-25, Math.min(25, look.pitch)));
  if (session.navigation.travelTo([stand[0], stand[1] - world.eyeHeight, stand[2]], null, 20) !== 'moving') {
    const there = Math.hypot(at[0] - stand[0], at[2] - stand[2]) > world.unitsPerMeter * 0.3 ? facing(stand, at).yaw : look.yaw;
    session.enterAt({ ...now, position: stand, yaw: there, pitch: 0 });
  }
}

/**
 * Coming in through a door nobody set a view for: just inside it, on the floor, with the door
 * behind and the room ahead.
 */
export function poseAtDoor(session: ViewerSession, door: XYZ, space?: Space, clear = 4): CameraPose {
  // a door beyond the scan is entered from the scan's edge, well clear of the blur around it
  const l = space && fileToLocal(space, door);
  const edge = space && l && scanEdge(space, [l.x, l.z]);
  const at = toScene(session, edge ? localToFile(space, { x: edge[0], y: l.y, z: edge[1] }) : door);
  const now = session.camera.getTargetPose();
  const unit = session.unitsPerMeter();
  const map = session.mapData();
  const world = session.geometry.world;
  // look along the longest open stretch: the middle of an L-shaped space is behind a wall
  const from = world ? session.geometry.findStanding(at[0], at[2]) : null;
  const open = from && openDirection(session, from);
  const centre: Vec3Tuple = open ?? (map ? [(map.min[0] + map.max[0]) / 2, at[1], (map.min[1] + map.max[1]) / 2] : now.position);
  if (from && open) at.splice(0, 3, ...from);
  const d = [centre[0] - at[0], centre[2] - at[2]];
  const n = Math.hypot(...d);
  if (n < unit * 0.5) return { ...now, position: world ? (session.geometry.findStanding(at[0], at[2]) ?? now.position) : now.position };
  const step = Math.min(n * 0.6, unit * (edge ? clear : 1));
  const inside: Vec3Tuple = [at[0] + (d[0] / n) * step, now.position[1], at[2] + (d[1] / n) * step];
  const position = session.geometry.findStanding(inside[0], inside[2]) ?? inside;
  return { position, yaw: facing(position, [centre[0], position[1], centre[2]]).yaw, pitch: 0, fov: now.fov };
}

/** Load a model into the session and resolve when it can be walked in. */
export async function openSpace(
  session: ViewerSession,
  model: ModelEntry,
  instance: Instance,
  pois: PoiRecord[],
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const { file, scene } = await loadFull(model, onProgress, signal);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  // look only: POIs are edited in the Model Editor
  session.saveToken = null;
  session.localEdits = false;
  await session.load(file, undefined, { ...tiltScene(scene, await loadSpace(model), instance), saved: pois });
  await new Promise<void>((resolve, reject) => {
    let unsubscribe = () => {};
    const look = () => {
      const { status, error } = session.getSnapshot();
      if (signal.aborted) reject(new DOMException('Aborted', 'AbortError'));
      else if (status === 'ready') resolve();
      else if (status === 'error') {
        // how Chrome reports having no room for a large download
        const full = /could not be read|quota/i.test(error ?? '');
        reject(new Error(full ? `This computer has too little free memory or disk space for this ${Math.round(file.size / 1e6)} MB model. Close other tabs and apps, or free some disk space, then try again.` : (error ?? 'The model could not be shown.')));
      }
      else return;
      unsubscribe();
    };
    unsubscribe = session.subscribe(look);
    signal.addEventListener('abort', look, { once: true });
    look();
  });
}

/** The 3D surface. Everything else is drawn over it by whoever uses it. */
export function SpaceStage({ session, children, className = '', onKey }: { session: ViewerSession; children: ReactNode; className?: string; onKey?(key: string): void }) {
  const stage = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const snapshot = useSnapshot(session);
  useEffect(() => {
    // development-only handle for debugging and browser tests
    if (import.meta.env.DEV) (window as unknown as { __ns?: ViewerSession }).__ns = session;
    return session.mount(stage.current!, surface.current!);
  }, [session]);
  return (
    <div
      className={`ns-viewer ns-view ${className}`}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, select, textarea')) return;
        onKey?.(e.key.toLowerCase());
      }}
    >
      <div ref={stage} className="ns-stage" />
      <div ref={surface} className="ns-surface" tabIndex={0} role="application" aria-label="3D scene. Drag to look around, click the floor or use W A S D to walk." />
      {snapshot.cut > 0 && <div key={snapshot.cut} className="ns-fade" />}
      {snapshot.notice && (
        <div className="ns-notice" role="status">
          <span>{snapshot.notice}</span>
          <button aria-label="Dismiss" onClick={() => session.dismissNotice()}>×</button>
        </div>
      )}
      {children}
    </div>
  );
}

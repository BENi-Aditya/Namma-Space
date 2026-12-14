/** The floor plan beside the 3D view: you, the locations and the route, live. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';
import { colorOf } from '../pois/model';
import { fitView, planTransform } from '../spatial/planView';
import { usePois } from './PoiPanel';

export const useNavigator = (session: ViewerSession) => useSyncExternalStore(session.navigator.subscribe, session.navigator.get);

type Size = 'min' | 'normal' | 'large';

export function FloorMap({ session }: { session: ViewerSession }) {
  const [size, setSize] = useState<Size>(() => (window.innerWidth < 760 ? 'min' : 'normal'));
  const [hover, setHover] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const poiState = usePois(session);
  const nav = useNavigator(session);
  const data = session.mapData();
  const destination = poiState.pois.find((p) => p.id === nav.destination);

  const dots = () => {
    const list = session.pois.visible();
    return destination && !list.some((p) => p.id === destination.id) ? [...list, destination] : list;
  };

  const viewFor = (width: number, height: number) => fitView(data!.min, data!.max, width, height);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data || size === 'min') return;
    const base = document.createElement('canvas');
    let drawnBase = '';
    let drawn = '';
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(devicePixelRatio, 2);
      const { toScreen } = planTransform(viewFor(width, height), width, height);
      const w = Math.round(width * ratio), h = Math.round(height * ratio);

      // floor and walls change only with the panel's size
      if (drawnBase !== `${w}x${h}`) {
        drawnBase = `${w}x${h}`;
        base.width = w;
        base.height = h;
        const g = base.getContext('2d')!;
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        g.fillStyle = '#10141a';
        g.fillRect(0, 0, width, height);
        g.fillStyle = '#2b3542';
        for (const [x0, z0, x1, z1] of data.floor) {
          const [ax, ay] = toScreen([x0, z0]);
          const [bx, by] = toScreen([x1, z1]);
          g.fillRect(ax, ay, bx - ax + 0.6, by - ay + 0.6);
        }
        g.fillStyle = 'rgba(214, 224, 238, 0.35)';
        for (let i = 0; i < data.walls.length; i += 2) {
          const [x, y] = toScreen([data.walls[i], data.walls[i + 1]]);
          g.fillRect(x, y, 1, 1);
        }
        g.font = '600 10px system-ui';
        g.textAlign = 'center';
        g.fillStyle = '#9fc4ff';
        for (const label of data.labels) {
          const [x, y] = toScreen([label.x, label.z]);
          g.fillText(label.name, x, y);
        }
        drawn = '';
      }

      const pose = session.camera.mode === 'look' ? session.camera.getPose() : session.walkPose();
      const state = session.navigator.get();
      const key = `${pose.position}|${pose.yaw}|${state.route.length}|${state.metres}|${state.destination}`;
      if (key === drawn) return;
      drawn = key;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const g = canvas.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(base, 0, 0);
      g.setTransform(ratio, 0, 0, ratio, 0, 0);

      if (state.route.length > 1) {
        g.lineJoin = g.lineCap = 'round';
        g.beginPath();
        state.route.forEach((p, i) => {
          const [x, y] = toScreen([p[0], p[2]]);
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        });
        g.strokeStyle = '#ffffff';
        g.lineWidth = 6;
        g.stroke();
        g.strokeStyle = '#2f80ff';
        g.lineWidth = 3.5;
        g.stroke();
      }

      for (const poi of dots()) {
        const [x, y] = toScreen([poi.position[0], poi.position[2]]);
        const goal = poi.id === state.destination;
        g.beginPath();
        if (goal) {
          // a pin standing on the point
          g.moveTo(x, y);
          g.bezierCurveTo(x - 10, y - 11, x - 7, y - 22, x, y - 22);
          g.bezierCurveTo(x + 7, y - 22, x + 10, y - 11, x, y);
          g.fillStyle = '#ff4d5e';
        } else {
          g.arc(x, y, 4, 0, Math.PI * 2);
          g.fillStyle = colorOf(poi.category);
        }
        g.strokeStyle = '#0b0d10';
        g.lineWidth = 1.5;
        g.fill();
        g.stroke();
      }

      // the visitor: a dot with a cone showing where they look
      const [x, y] = toScreen([pose.position[0], pose.position[2]]);
      const a = (pose.yaw * Math.PI) / 180;
      const heading = Math.atan2(-Math.cos(a), -Math.sin(a));
      g.beginPath();
      g.moveTo(x, y);
      g.arc(x, y, 24, heading - 0.55, heading + 0.55);
      g.closePath();
      g.fillStyle = 'rgba(47, 128, 255, 0.35)';
      g.fill();
      g.beginPath();
      g.arc(x, y, 6, 0, Math.PI * 2);
      g.fillStyle = '#2f80ff';
      g.strokeStyle = '#fff';
      g.lineWidth = 2.5;
      g.fill();
      g.stroke();

      const named = dots().filter((p) => p.id === hover || p.id === state.destination);
      g.font = '11px system-ui';
      g.textAlign = 'center';
      g.lineWidth = 3;
      g.strokeStyle = '#0b0d10';
      g.fillStyle = '#fff';
      for (const poi of named) {
        const [px, py] = toScreen([poi.position[0], poi.position[2]]);
        const half = g.measureText(poi.name).width / 2 + 3;
        const tx = Math.max(half, Math.min(width - half, px));
        const ty = Math.max(12, py - (poi.id === state.destination ? 27 : 9));
        g.strokeText(poi.name, tx, ty);
        g.fillText(poi.name, tx, ty);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [session, data, size, poiState, hover, nav.destination]);

  if (!data) return null;

  const poiAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const { toScreen } = planTransform(viewFor(box.width, box.height), box.width, box.height);
    let best: string | null = null;
    let distance = 11;
    for (const p of dots()) {
      const [x, y] = toScreen([p.position[0], p.position[2]]);
      const d = Math.hypot(e.clientX - box.left - x, e.clientY - box.top - y);
      if (d < distance) {
        distance = d;
        best = p.id;
      }
    }
    return best;
  };

  return (
    <section className={`ns-map ns-map-${size}`} aria-label="Floor plan and route">
      <header>
        <strong>Floor plan</strong>
        {size !== 'min' && (
          <button aria-label={size === 'large' ? 'Shrink floor plan' : 'Expand floor plan'} onClick={() => setSize(size === 'large' ? 'normal' : 'large')}>
            {size === 'large' ? 'Shrink' : 'Expand'}
          </button>
        )}
        <button aria-label={size === 'min' ? 'Show floor plan' : 'Minimize floor plan'} onClick={() => setSize(size === 'min' ? 'normal' : 'min')}>
          {size === 'min' ? 'Show' : 'Hide'}
        </button>
      </header>
      {size !== 'min' && (
        <>
          <canvas
            ref={canvasRef}
            onPointerMove={(e) => setHover(poiAt(e))}
            onPointerLeave={() => setHover(null)}
            onPointerUp={(e) => {
              const id = poiAt(e);
              if (id) session.chooseDestination(id);
            }}
          />
          <footer>
            {destination
              ? `${destination.name}${destination.floorId ? ` · ${destination.floorId}` : ''}${nav.route.length ? ` · ${nav.metres.toFixed(0)} m` : ''}`
              : 'Click a location to get directions'}
          </footer>
        </>
      )}
    </section>
  );
}

/** Guidance while navigating: the next move, the distance left, and arrival. */
export function NavigationBanner({ session }: { session: ViewerSession }) {
  const nav = useNavigator(session);
  if (nav.status === 'idle' || nav.status === 'ready') return null;
  return (
    <div className={`ns-nav ns-nav-${nav.status}`} role="status">
      {nav.status === 'active' && nav.turn && (
        <svg viewBox="0 0 24 24" width="30" height="30" style={{ transform: `rotate(${-nav.turn.angle}deg)` }} aria-hidden="true">
          <path d="M12 3l7 9h-4v9H9v-9H5l7-9Z" fill="currentColor" />
        </svg>
      )}
      <div>
        <strong>{nav.status === 'active' ? nav.turn?.text : nav.status === 'arrived' ? 'You have arrived' : 'No route'}</strong>
        <small>{nav.status === 'active' ? `${nav.metres.toFixed(0)} m to ${nav.name}` : nav.status === 'arrived' ? nav.name : nav.message}</small>
      </div>
      <button onClick={() => session.navigator.stop()}>{nav.status === 'active' ? 'End' : 'Done'}</button>
    </div>
  );
}

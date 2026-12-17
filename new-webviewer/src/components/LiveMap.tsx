/** Overview map for choosing where you stand: tap the floor, see the route and where to face. */
import { useEffect, useRef } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';
import type { LiveSnapshot } from '../live/LiveSession';
import { colorOf } from '../pois/model';
import { fitView, planTransform } from '../spatial/planView';

export function LiveMap({ session, s, onPick, onFace }: { session: ViewerSession; s: LiveSnapshot; onPick(point: [number, number]): void; onFace(yaw: number): void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const data = session.mapData();
  const down = useRef<{ x: number; y: number } | null>(null);
  const transformOf = (canvas: HTMLCanvasElement) => planTransform(fitView(data!.min, data!.max, canvas.clientWidth, canvas.clientHeight), canvas.clientWidth, canvas.clientHeight);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !data) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const g = canvas.getContext('2d')!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const { toScreen } = planTransform(fitView(data.min, data.max, width, height), width, height);
    g.fillStyle = '#10141a';
    g.fillRect(0, 0, width, height);
    g.fillStyle = '#3a4656';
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
    if (s.path.length > 1) {
      g.lineJoin = g.lineCap = 'round';
      g.beginPath();
      s.path.forEach((p, i) => {
        const [x, y] = toScreen([p[0], p[2]]);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
      g.strokeStyle = '#fff';
      g.lineWidth = 6;
      g.stroke();
      g.strokeStyle = '#2f80ff';
      g.lineWidth = 3.5;
      g.stroke();
    }
    for (const poi of session.getSnapshot().pois) {
      const [x, y] = toScreen([poi.position[0], poi.position[2]]);
      const goal = poi.id === s.destinationId;
      g.beginPath();
      g.arc(x, y, goal ? 6 : 3.5, 0, Math.PI * 2);
      g.fillStyle = goal ? '#ff4d5e' : colorOf(poi.category);
      g.strokeStyle = '#0b0d10';
      g.lineWidth = 1.5;
      g.fill();
      g.stroke();
    }
    if (s.start) {
      const [x, y] = toScreen([s.start[0], s.start[2]]);
      const a = (s.facingYaw * Math.PI) / 180;
      const heading = Math.atan2(-Math.cos(a), -Math.sin(a));
      g.beginPath();
      g.moveTo(x, y);
      g.arc(x, y, 26, heading - 0.55, heading + 0.55);
      g.closePath();
      g.fillStyle = 'rgba(47, 128, 255, 0.4)';
      g.fill();
      g.beginPath();
      g.arc(x, y, 7, 0, Math.PI * 2);
      g.fillStyle = '#2f80ff';
      g.strokeStyle = '#fff';
      g.lineWidth = 2.5;
      g.fill();
      g.stroke();
    }
  }, [session, data, s.path, s.start, s.facingYaw, s.destinationId]);

  if (!data) return null;
  return (
    <canvas
      ref={ref}
      className="ns-live-map"
      aria-label="Overview map. Tap where you are standing."
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const { toWorld } = transformOf(e.currentTarget);
        const box = e.currentTarget.getBoundingClientRect();
        down.current = { x: e.clientX, y: e.clientY };
        onPick(toWorld(e.clientX - box.left, e.clientY - box.top));
      }}
      onPointerMove={(e) => {
        const from = down.current;
        if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) < 16) return;
        // dragging away from the spot turns the arrow to point at the finger
        const dx = e.clientX - from.x, dz = e.clientY - from.y;
        onFace((Math.atan2(-dx, -dz) * 180) / Math.PI);
      }}
      onPointerUp={() => (down.current = null)}
      onPointerCancel={() => (down.current = null)}
    />
  );
}

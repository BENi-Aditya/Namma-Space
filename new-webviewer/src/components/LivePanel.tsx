/**
 * AR Directions interface. Everything the user needs during an AR session lives in the one
 * overlay element, because that is all the browser shows over the camera view.
 */
import { useSyncExternalStore } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';
import type { LiveSession, LiveSnapshot } from '../live/LiveSession';
import type { Manoeuvre } from '../live/instructions';
import { LiveMap } from './LiveMap';

const ARROW: Record<Manoeuvre, number> = {
  start: 0,
  straight: 0,
  'slight-left': -35,
  'slight-right': 35,
  left: -90,
  right: 90,
  'u-turn': 180,
  arrive: 0,
};

const metres = (m: number) => (m < 10 ? `${m.toFixed(1)} m` : `${Math.round(m)} m`);

/**
 * Always mounted. During an AR session the browser shows only the "DOM overlay" root over the
 * camera view, so keep the model outside this element.
 */
export interface CampusOptions {
  rooms: { id: string; name: string; floor: string }[];
  here: string | null;
  /** Open another room, because that is where the visitor really is. */
  onRoom(id: string): void;
  /** What the journey is going to, or null when no journey was chosen yet. */
  goingTo: string | null;
  onChooseDestination(): void;
}

export function LiveOverlay({ session, campus }: { session: ViewerSession; campus?: CampusOptions }) {
  const live = session.live;
  const s = useSyncExternalStore(live.subscribe, live.getSnapshot);
  return (
    <div className="ns-live-overlay" data-mode={s.mode} hidden={s.phase === 'off'}>
      <canvas className="ns-ar-guide" aria-hidden="true" />
      {s.phase !== 'off' && (
        <>
          {s.mode === 'simulated' && (
            <div className="ns-live-sim" role="alert">
              SIMULATED MOVEMENT · keys or buttons · not real tracking
            </div>
          )}
          {s.phase === 'setup' && (s.campus && campus ? <CampusSetup session={session} live={live} s={s} campus={campus} /> : <Setup session={session} live={live} s={s} />)}
          {s.phase === 'transition' && (
            <section className="ns-live-hud" role="status">
              <div className="ns-live-main"><div><strong>Entering {s.entering || 'the next room'}…</strong><small>Keep walking. Tracking continues while the room loads.</small></div></div>
            </section>
          )}
          {(s.phase === 'starting' || s.phase === 'aligning') && <Align live={live} s={s} />}
          {(s.phase === 'tracking' || s.phase === 'arrived') && <Hud live={live} s={s} />}
          {s.mode === 'simulated' && s.phase !== 'setup' && <Pad live={live} />}
        </>
      )}
    </div>
  );
}

function Setup({ session, live, s }: { session: ViewerSession; live: LiveSession; s: LiveSnapshot }) {
  const pois = session.getSnapshot().pois.filter((p) => !p.hidden);
  const sorted = [...pois].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const ok = s.support.state === 'ok';
  if(live.automatic)return <section className="ns-live-card" aria-label="AR Directions">
    <header><strong>AR Directions</strong><button onClick={()=>live.close()}>Close</button></header>
    <p>Choose a destination and point your camera around the room. Camera images are matched on this device and never uploaded.</p>
    <select aria-label="Destination" disabled={!ok} value={s.destinationId??''} onChange={e=>{
      live.setDestination(e.target.value);
      live.begin('webxr');
    }}>
      <option disabled value="">Choose a destination</option>
      {sorted.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    {s.destinationId && <button className="ns-primary" disabled={!ok} onClick={()=>live.begin('webxr')}>Navigate to {s.destinationName}</button>}
    {!ok && <p>{s.support.message}</p>}
    {s.error && <p role="alert">{s.error}</p>}
  </section>;
  const ready = !!s.destinationId && !!s.start && !s.error;
  return (
    <section className="ns-live-card" aria-label="AR Directions">
      <header>
        <strong>AR Directions</strong>
        <button aria-label="Close" onClick={() => live.close()}>×</button>
      </header>
      <div className="ns-live-where">
        <span>1. Tap the map where you are standing. Drag from there to turn the arrow to the way you face.</span>
        <LiveMap session={session} s={s} onPick={([x, z]) => live.setStartAt([x, 0, z])} onFace={(yaw) => live.setFacing(yaw)} />
        <select aria-label="Or choose a named place" value={s.startId === 'map' ? '' : s.startId} onChange={(e) => e.target.value && live.setStart(e.target.value)}>
          <option value="">{s.start ? 'Your spot is marked on the map' : 'Or choose a named place'}</option>
          {sorted.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>
      <label>
        <span>2. Where do you want to go?</span>
        <select value={s.destinationId ?? ''} onChange={(e) => live.setDestination(e.target.value)}>
          <option value="" disabled>Choose a destination</option>
          {sorted.filter((p) => p.id !== s.startId).map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      {ready && (
        <p className="ns-live-route">
          Route: <strong>{metres(s.routeMetres)}</strong> · {Math.max(0, s.instructions.length - 1)} steps
          {s.facing && <><br />To start, face {s.facing}.</>}
        </p>
      )}
      {s.instructions.length > 1 && (
        <details className="ns-live-details">
          <summary>Show the directions</summary>
          <ol className="ns-live-steps">
            {s.instructions.map((i, n) => (
              <li key={n}>{i.text}</li>
            ))}
          </ol>
        </details>
      )}
      {s.error && <p role="alert" className="ns-live-error">{s.error}</p>}
      {s.message && <p className="ns-live-note">{s.message}</p>}
      <p className={ok ? 'ns-live-support ns-ok' : 'ns-live-support'}>
        {s.support.state === 'checking' ? 'Checking AR support…' : s.support.message}
      </p>
      <div className="ns-live-actions">
        <button className="ns-primary" disabled={!ready || !ok} onClick={() => live.begin('webxr')}>
          Open camera for AR
        </button>
        <button disabled={!ready} onClick={() => live.begin('simulated')} title="For testing on a computer. Moves a pretend phone with the keyboard; it is not real tracking.">
          Try it on a computer (simulated)
        </button>
      </div>
    </section>
  );
}

function CampusSetup({ session, live, s, campus }: { session: ViewerSession; live: LiveSession; s: LiveSnapshot; campus: CampusOptions }) {
  const ok = s.support.state === 'ok';
  const ready = !!s.destinationId && !!s.start && !s.error;
  return (
    <section className="ns-live-card" aria-label="AR Directions">
      <header>
        <strong>AR Directions</strong>
        <button aria-label="Close" onClick={() => live.close()}>×</button>
      </header>
      <label>
        <span>1. Which room are you in?</span>
        <select value={campus.here ?? ''} onChange={(e) => e.target.value && campus.onRoom(e.target.value)}>
          {campus.rooms.map((r) => (
            <option key={r.id} value={r.id}>{r.name} · {r.floor}</option>
          ))}
        </select>
      </label>
      <div className="ns-live-where">
        <span>2. Tap the map where you are standing. Drag from there to turn the arrow to the way you face.</span>
        <LiveMap session={session} s={s} onPick={([x, z]) => live.setStartAt([x, 0, z])} onFace={(yaw) => live.setFacing(yaw)} />
      </div>
      {campus.goingTo ? (
        <p className="ns-live-route">Going to <strong>{campus.goingTo}</strong>{ready && <> · first leg {Math.round(s.routeMetres)} m to {s.destinationName}</>}</p>
      ) : (
        <p className="ns-live-error">Choose where you want to go first.</p>
      )}
      {!campus.goingTo && <button className="ns-primary" onClick={() => { live.close(); campus.onChooseDestination(); }}>Choose a destination</button>}
      {s.instructions.length > 1 && (
        <details className="ns-live-details">
          <summary>Show the directions in this room</summary>
          <ol className="ns-live-steps">{s.instructions.map((i, n) => <li key={n}>{i.text}</li>)}</ol>
        </details>
      )}
      {s.error && <p role="alert" className="ns-live-error">{s.error}</p>}
      <p className={ok ? 'ns-live-support ns-ok' : 'ns-live-support'}>{s.support.state === 'checking' ? 'Checking AR support…' : s.support.message}</p>
      <div className="ns-live-actions">
        <button className="ns-primary" disabled={!ready || !ok || !campus.goingTo} onClick={() => live.begin('webxr')}>Open camera for AR</button>
        <button disabled={!ready || !campus.goingTo} onClick={() => live.begin('simulated')} title="For testing on a computer. Not real tracking.">Try it on a computer (simulated)</button>
      </div>
    </section>
  );
}

function Quality({ s }: { s: LiveSnapshot }) {
  const text = { good: 'Tracking good', limited: 'Tracking limited', lost: 'Tracking lost' }[s.quality];
  return <span className={`ns-live-q ns-live-q-${s.quality}`}>{s.mode === 'simulated' ? 'Simulated' : text}</span>;
}

function Align({ live, s }: { live: LiveSession; s: LiveSnapshot }) {
  if(live.automatic)return <section className="ns-live-hud" role="status">
    <strong>Finding where you are</strong>
    <p>{s.error || s.message || 'Allow camera access. Hold still and look slowly around the room.'}</p>
    <button onClick={()=>live.fallbackToMap('Skipped the camera search.')}>Mark my spot on the map instead</button>
    <button onClick={()=>live.close()}>Cancel</button>
  </section>;
  const starting = s.phase === 'starting';
  return (
    <section className="ns-live-card ns-live-bottom" aria-label="Calibrate">
      <header>
        <strong>Calibrate your position</strong>
        <Quality s={s} />
      </header>
      {starting ? (
        <p>Starting… allow the camera if your browser asks.</p>
      ) : (
        <ol className="ns-live-steps">
          <li>Stand exactly on <strong>{s.startId === 'map' ? 'the spot you marked on the map' : s.startName}</strong>.</li>
          <li>Hold the phone upright and face {s.facing || 'along the route'}. Keep the phone level.</li>
          <li>Tap <strong>Set start here</strong>. Then walk.</li>
        </ol>
      )}
      {s.error && <p role="alert" className="ns-live-error">{s.error}</p>}
      <div className="ns-live-actions">
        <button className="ns-primary" disabled={starting || !s.canLock} onClick={() => live.lock()}>
          Set start here
        </button>
        <button onClick={() => live.restart()}>Cancel</button>
      </div>
      {!starting && !s.canLock && <small>Waiting for steady tracking. Move the phone slowly and look at textured surfaces.</small>}
    </section>
  );
}

function Hud({ live, s }: { live: LiveSession; s: LiveSnapshot }) {
  const g = s.guidance;
  const arrived = s.phase === 'arrived';
  const lost = s.quality === 'lost';
  const next = g?.next;
  return (
    <>
      <section className={`ns-live-hud${arrived ? ' ns-live-arrived' : ''}${lost ? ' ns-live-lost' : ''}`} role="status" aria-live="polite">
        <div className="ns-live-top">
          <span className="ns-live-dest">{s.destinationName}</span>
          <Quality s={s} />
        </div>
        {arrived ? (
          <div className="ns-live-main"><strong>You have arrived</strong><small>{s.destinationName}</small></div>
        ) : lost ? (
          <div className="ns-live-main"><strong>Tracking lost</strong><small>Your position is not reliable. Restart AR if tracking does not recover.</small></div>
        ) : (
          <div className="ns-live-main">
            {next && (
              <svg viewBox="0 0 24 24" width="38" height="38" style={{ transform: `rotate(${ARROW[next.kind]}deg)` }} aria-hidden="true">
                <path d="M12 3l7 9h-4v9H9v-9H5l7-9Z" fill="currentColor" />
              </svg>
            )}
            <div>
              <strong>{g?.headline ?? 'Follow the arrows'}</strong>
              <small>{g ? `${metres(g.toNext)} to the next point · ${metres(g.remaining)} left` : ''}</small>
            </div>
          </div>
        )}
        {s.straying && !arrived && <p className="ns-live-warn" role="alert">You are off the route. Rerouting if you stay here…</p>}
        {s.quality === 'limited' && !lost && <p className="ns-live-warn">Tracking is limited, so the position may be off. Hold still and look at textured surfaces.</p>}
        {s.message && !s.straying && <p className="ns-live-note">{s.message}</p>}
        {s.error && <p role="alert" className="ns-live-error">{s.error}</p>}
        {s.scaleCheck && (
          <div className="ns-live-scale">
            <p>
              Measured {s.scaleCheck.measured.toFixed(2)} model units per metre; the model says {s.scaleCheck.model.toFixed(2)} ({Math.round(s.scaleCheck.error * 100)}% different).
            </p>
            <div className="ns-live-actions">
              <button className="ns-primary" onClick={() => live.applyMeasuredScale()}>Use measured</button>
              <button onClick={() => live.keepModelScale()}>Keep model scale</button>
            </div>
          </div>
        )}
        {next && !arrived && <small className="ns-live-then">{next.text}</small>}
      </section>
      <div className="ns-live-dock">
        {!live.automatic && <><button disabled={arrived} onClick={() => live.alignDirection()} title="Face along the blue line, then tap">Align direction</button>
        <button onClick={() => live.recalibrate()}>Recalibrate</button>
        <button disabled={arrived} onClick={() => live.reanchor()} title="Stand on a marked point of the route and tap to correct drift">Fix position</button>
        <button disabled={arrived} onClick={() => live.measureScale()} title="At the next marked turn, compare the distance you walked with the model's">Check scale</button></>}
        <button className={arrived ? 'ns-primary' : ''} onClick={() => (arrived ? live.close() : live.restart())}>{arrived ? 'Done' : 'Stop'}</button>
      </div>
    </>
  );
}

/** On-screen controls for the simulated phone. */
function Pad({ live }: { live: LiveSession }) {
  const hold = (key: 'forward' | 'turn' | 'strafe', value: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      const sim = live.simulation;
      if (sim) sim.controls = { ...sim.controls, [key]: value };
    },
    onPointerUp: () => {
      const sim = live.simulation;
      if (sim) sim.controls = { ...sim.controls, [key]: 0 };
    },
    onPointerCancel: () => {
      const sim = live.simulation;
      if (sim) sim.controls = { ...sim.controls, [key]: 0 };
    },
  });
  return (
    <div className="ns-live-pad" aria-label="Simulated movement">
      <button aria-label="Turn left" {...hold('turn', 1)}>⟲</button>
      <button aria-label="Walk forward" {...hold('forward', 1)}>▲</button>
      <button aria-label="Turn right" {...hold('turn', -1)}>⟳</button>
      <button aria-label="Step left" {...hold('strafe', -1)}>◀</button>
      <button aria-label="Walk back" {...hold('forward', -1)}>▼</button>
      <button aria-label="Step right" {...hold('strafe', 1)}>▶</button>
    </div>
  );
}

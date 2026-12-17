/** Stand inside the real model to choose the building's first view, or how a door is arrived at. */
import { useEffect, useState } from 'react';
import { useEditor, type EditorStore, type Studio } from './EditorStore';
import { floorOf } from './fields';
import { Icon } from './icons';
import { instanceOf, poiAt, tilted } from './model';
import { captureView, openSpace, poseAtDoor, poseOf, SpaceStage, useSession, useSnapshot } from './SpaceStage';

export function ViewStudio({ store, studio }: { store: EditorStore; studio: Studio }) {
  const { building } = useEditor(store);
  const session = useSession();
  const snapshot = useSnapshot(session);
  const [progress, setProgress] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const instance = instanceOf(building, studio.instanceId);
  const connection = building.connections.find((c) => c.id === studio.connectionId);
  const side = connection?.from.instanceId === studio.instanceId ? 'from' : 'to';
  const door = connection && poiAt(building, store.pois, connection[side]);
  const model = instance && store.model(instance.modelId);
  const close = () => store.set({ studio: null });

  useEffect(() => {
    const placed = instanceOf(store.get().building, studio.instanceId);
    if (!model || !placed) return;
    const abort = new AbortController();
    setError(null);
    setLoaded(false);
    openSpace(session, model, placed, store.pois(model.id), setProgress, abort.signal)
      .then(() => {
        if (abort.signal.aborted) return;
        const now = store.get().building;
        if (studio.purpose !== 'arrival') {
          const start = studio.purpose === 'start' ? now.start : floorOf(now, placed.floorId)?.start;
          if (start?.instanceId === studio.instanceId && start.view) session.enterAt(poseOf(session, start.view));
        } else {
          const end = now.connections.find((c) => c.id === studio.connectionId)?.[side];
          const poi = end && poiAt(now, store.pois, end);
          if (end?.view) session.enterAt(poseOf(session, end.view));
          else if (poi) session.enterAt(poseAtDoor(session, poi.position, tilted(store.space(model.id), placed)));
        }
        setLoaded(true);
      })
      .catch((err) => !abort.signal.aborted && setError(err instanceof Error ? err.message : String(err)));
    return () => abort.abort();
    // opened once: the view is chosen here and saved on the way out
  }, [session, store, model, studio, side, attempt]);

  if (!instance) return null;
  const use = () => {
    const view = captureView(session);
    if (studio.purpose === 'start') store.edit((b) => ({ ...b, start: { instanceId: instance.id, view } }));
    else if (studio.purpose === 'floor') store.edit((b) => ({ ...b, floors: b.floors.map((f) => (f.id === instance.floorId ? { ...f, start: { instanceId: instance.id, view } } : f)) }));
    else store.edit((b) => ({ ...b, connections: b.connections.map((c) => (c.id === studio.connectionId ? { ...c, [side]: { ...c[side], view } } : c)) }));
    store.tell(studio.purpose === 'start' ? `Visits now begin here, in ${instance.name}.` : studio.purpose === 'floor' ? `${floorOf(building, instance.floorId)?.name} now begins here.` : `Arrival view saved for ${door?.name}.`);
    close();
  };

  return (
    <section className="se-studio" aria-label={`${instance.name} in 3D`}>
      <SpaceStage session={session} onKey={(key) => key === 'escape' && close()}>
        {!loaded && !error && (
          <div className="ns-center ns-loading" role="status">
            <div className="ns-bar"><div style={{ width: `${Math.max(3, snapshot.status === 'loading' ? snapshot.progress : progress)}%` }} /></div>
            <p>{snapshot.status === 'loading' ? `${snapshot.stage} · ${snapshot.progress}%` : `Opening ${instance.name} · ${progress}%`}</p>
          </div>
        )}
        {error && (
          <div className="ns-error" role="alert">
            <h2>Couldn’t open this space</h2>
            <p>{error}</p>
            <div><button className="ns-primary" onClick={() => setAttempt((n) => n + 1)}>Try again</button></div>
          </div>
        )}
        <div className="se-viewpoint">
          <div>
            <strong>{studio.purpose === 'start' ? `Where visits begin: ${instance.name}` : studio.purpose === 'floor' ? `Where ${floorOf(building, instance.floorId)?.name} begins: ${instance.name}` : `Arriving at ${door?.name ?? 'this door'}, ${instance.name}`}</strong>
            <span>{floorOf(building, instance.floorId)?.name} · Walk to the spot and look the way visitors should face. Click the floor or use W A S D; drag to look.</span>
          </div>
          <button className="se-primary" disabled={!loaded} onClick={use}><Icon name="eye" /> Use this view</button>
          <button onClick={close}>Cancel</button>
        </div>
      </SpaceStage>
    </section>
  );
}

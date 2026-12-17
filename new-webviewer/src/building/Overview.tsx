/** The whole building on one page: floors, connections, and what is left to put right. */
import { useEditor, type EditorStore } from './EditorStore';
import { floorOf } from './fields';
import { Icon } from './icons';
import { CONNECTION_TYPES, instanceOf, isPortal, connectionsOf, poiAt, validate, type Issue } from './model';

export function Overview({ store }: { store: EditorStore }) {
  const { building: b, ready } = useEditor(store);
  const issues = validate(b, store.pois, ready);
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.filter((i) => i.level === 'warn').length;
  const portals = b.instances.flatMap((i) => store.pois(i.modelId).filter((p) => isPortal(p) && !connectionsOf(b, { instanceId: i.id, poiId: p.id }).length));
  const start = instanceOf(b, b.start?.instanceId);
  const open = (i: Issue) => {
    if (i.connectionId) store.select({ kind: 'connection', id: i.connectionId });
    else if (i.poiId && i.instanceId) store.select({ kind: 'poi', instanceId: i.instanceId, poiId: i.poiId });
    else if (i.instanceId) store.select({ kind: 'instance', id: i.instanceId });
    else if (i.floorId) store.set({ floorId: i.floorId, selection: null });
    store.set({ mode: 'plan' });
  };
  const stats: [string, string | number][] = [
    ['Floors', b.floors.length], ['Spaces', b.instances.length], ['Connections', b.connections.length],
    ['POIs', b.instances.reduce((n, i) => n + store.pois(i.modelId).length, 0)], ['Unconnected entrances', portals.length], ['Starting space', start?.name ?? 'Not chosen'],
  ];
  return (
    <div className="se-overview">
      <dl className="se-stats">{stats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="se-overview-grid">
        <section>
          <h2>Floors</h2>
          {[...b.floors].reverse().map((f) => {
            const list = b.instances.filter((i) => i.floorId === f.id);
            return (
              <article key={f.id} className="se-storey">
                <button onClick={() => store.set({ floorId: f.id, selection: null, mode: 'plan' })}><strong>{f.name}</strong><small>Floor {b.floors.indexOf(f)} · {f.height} m</small></button>
                <div>
                  {list.map((i) => (
                    <button key={i.id} data-hidden={!i.visible || undefined} onClick={() => { store.select({ kind: 'instance', id: i.id }); store.set({ mode: 'plan' }); }}>
                      {store.space(i.modelId).image && <img src={store.space(i.modelId).image!} alt="" />}
                      <span>{b.start?.instanceId === i.id && <Icon name="star" size={12} />} {i.name}</span>
                    </button>
                  ))}
                  {!list.length && <p>No spaces yet.</p>}
                </div>
              </article>
            );
          })}
          <h2>Connections</h2>
          {b.connections.length ? (
            <ul className="se-links">
              {b.connections.map((c) => {
                const side = (end: typeof c.from) => {
                  const i = instanceOf(b, end.instanceId);
                  return <span><strong>{i?.name}</strong><small>{poiAt(b, store.pois, end)?.name ?? 'Deleted POI'} · {floorOf(b, i?.floorId)?.name}</small></span>;
                };
                return (
                  <li key={c.id}>
                    <button onClick={() => { store.select({ kind: 'connection', id: c.id }); store.set({ mode: 'plan', floorId: instanceOf(b, c.from.instanceId)!.floorId }); }}>
                      {side(c.from)}<em>{c.twoWay ? '↔' : '→'}<small>{CONNECTION_TYPES[c.type]}</small></em>{side(c.to)}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p>Nothing is connected yet. Use the Connect tool on the floor plan.</p>}
        </section>
        <section>
          <h2>Checks</h2>
          <p className={errors ? 'se-bad' : warnings ? 'se-warned' : 'se-good'}>
            {errors ? `${errors} problem${errors === 1 ? '' : 's'} to fix before publishing.` : warnings ? `Ready to publish, with ${warnings} thing${warnings === 1 ? '' : 's'} to check.` : 'Ready to publish.'}
          </p>
          <ul className="se-issues">
            {issues.map((i, n) => {
              const target = i.instanceId || i.floorId || i.connectionId;
              const body = <><Icon name={i.level === 'ok' ? 'check' : i.level === 'warn' ? 'warn' : 'close'} /><span>{i.text}</span>{target && i.level !== 'ok' && <Icon name="right" size={14} />}</>;
              return <li key={n} data-level={i.level}>{target && i.level !== 'ok' ? <button onClick={() => open(i)}>{body}</button> : <div>{body}</div>}</li>;
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}

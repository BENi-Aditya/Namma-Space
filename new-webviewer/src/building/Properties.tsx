/** The right-hand panel: whatever is selected, and the floor when nothing is. */
import { colorOf } from '../pois/model';
import { useEditor, type EditorStore } from './EditorStore';
import { AliasField, ConnectionEditor, Field, floorOf, NumberField, StartLink, TextField } from './fields';
import { Icon } from './icons';
import {
  boxOf, changeInstance, connectionsOf, CONNECTION_TYPES, fileToLocal, instanceOf, isPortal, MAX_TILT, poiAt, tilted,
  type Building, type Connection, type ConnectionType, type Instance,
} from './model';
import { wearsSac } from './sac';
import { openModelEditor } from './PlanCanvas';

export function Properties({ store }: { store: EditorStore }) {
  const { building, selection } = useEditor(store);
  if (selection?.kind === 'instance') {
    const instance = instanceOf(building, selection.id);
    if (instance) return <InstancePanel key={instance.id} store={store} building={building} instance={instance} />;
  }
  if (selection?.kind === 'poi') return <PoiPanel key={selection.poiId + selection.instanceId} store={store} building={building} end={selection} />;
  if (selection?.kind === 'connection') {
    const connection = building.connections.find((c) => c.id === selection.id);
    if (connection) return <ConnectionPanel key={connection.id} store={store} building={building} connection={connection} />;
  }
  return <FloorPanel store={store} building={building} />;
}

function InstancePanel({ store, building, instance }: { store: EditorStore; building: Building; instance: Instance }) {
  const { models, ready, mode } = useEditor(store);
  const [front, side] = [instance.tiltX ?? 0, instance.tiltZ ?? 0];
  const space = store.space(instance.modelId);
  const pois = store.pois(instance.modelId);
  const box = boxOf(instance, space);
  const change = (field: string) => (patch: Partial<Instance>) => store.edit((b) => changeInstance(b, instance.id, patch), `${field}:${instance.id}`);
  const done = () => store.endGesture();
  const start = building.start?.instanceId === instance.id ? building.start : null;
  const floor = floorOf(building, instance.floorId)!;
  const floorStart = floor.start?.instanceId === instance.id ? floor.start : null;
  const resize = (patch: Partial<typeof box>) => change('box')({ footprint: { ...box, ...patch } });
  return (
    <aside className="se-props" aria-label="Space properties">
      <header><small>Space</small><h2>{instance.name}</h2></header>
      <section>
        <TextField label="Name" required value={instance.name} onChange={(name) => change('name')({ name })} onDone={done} />
        <div className="se-two">
          <NumberField label="X" unit="m" value={instance.x} disabled={instance.locked} onChange={(x) => change('x')({ x })} onDone={done} />
          <NumberField label="Y" unit="m" value={instance.y} disabled={instance.locked} onChange={(y) => change('y')({ y })} onDone={done} />
          <NumberField label="Rotate" unit="°" step={5} min={-360} max={360} value={instance.rotation} disabled={instance.locked} onChange={(rotation) => change('rotation')({ rotation })} onDone={done} />
          <NumberField label="Scale" unit="×" step={0.05} min={0.01} max={100} value={instance.scale} disabled={instance.locked} onChange={(scale) => change('scale')({ scale })} onDone={done} />
        </div>
        <Field label="Floor">
          <select value={instance.floorId} onChange={(e) => { change('floor')({ floorId: e.target.value }); store.select({ kind: 'instance', id: instance.id }); }}>
            {building.floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </Field>
        <div className="se-row">
          <button aria-pressed={!instance.visible} onClick={() => change('visible')({ visible: !instance.visible })}><Icon name={instance.visible ? 'eye' : 'eyeOff'} /> {instance.visible ? 'Visible' : 'Hidden'}</button>
          <button aria-pressed={instance.locked} onClick={() => change('locked')({ locked: !instance.locked })}><Icon name={instance.locked ? 'lock' : 'unlock'} /> {instance.locked ? 'Locked' : 'Unlocked'}</button>
        </div>
      </section>

      <section>
        <h3>Tilt</h3>
        <TiltField label="Front / back" value={front} disabled={instance.locked} onChange={(tiltX) => change('tiltX')({ tiltX })} onDone={done} />
        <TiltField label="Left / right" value={side} disabled={instance.locked} onChange={(tiltZ) => change('tiltZ')({ tiltZ })} onDone={done} />
        <div className="se-row">
          {mode !== '3d' && <button onClick={() => store.set({ mode: '3d' })}><Icon name="cube" /> See it in 3D</button>}
          {(front !== 0 || side !== 0) && <button disabled={instance.locked} onClick={() => { change('tilt')({ tiltX: 0, tiltZ: 0 }); done(); }}>Reset tilt</button>}
        </div>
      </section>

      <section>
        <h3>Starting space</h3>
        <p>{start ? (start.view ? 'Visits begin here, at the view you chose.' : 'Visits begin here, at the model’s default view.') : 'Visits begin in another space.'}</p>
        <div className="se-row">
          {!start && <button onClick={() => store.edit((b) => ({ ...b, start: { instanceId: instance.id, view: null } }))}><Icon name="star" /> Start here</button>}
          <button onClick={() => store.set({ studio: { instanceId: instance.id, purpose: 'start' } })}><Icon name="eye" /> {start?.view ? 'Change view' : 'Choose exact view'}</button>
        </div>
        {!start && (
          <>
            <p>{floorStart ? `${floor.name} begins here when visitors pick it in the floor selector.` : `Visitors can also jump to ${floor.name} with the floor selector.`}</p>
            <div className="se-row">
              <button onClick={() => store.set({ studio: { instanceId: instance.id, purpose: 'floor' } })}><Icon name="layers" /> {floorStart ? `Change ${floor.name} start` : `Start ${floor.name} here`}</button>
            </div>
          </>
        )}
      </section>

      <section>
        <h3>POIs <span>{pois.length}</span></h3>
        {pois.length ? (
          <ul className="se-poi-list">
            {pois.map((p) => {
              const linked = connectionsOf(building, { instanceId: instance.id, poiId: p.id }).length > 0;
              return (
                <li key={p.id}>
                  <button onClick={() => store.select({ kind: 'poi', instanceId: instance.id, poiId: p.id })}>
                    <i style={{ background: colorOf(p.category) }} data-portal={isPortal(p) || linked || undefined} />
                    <span>{p.name}</span>
                    {linked ? <em className="se-linked" title="Connected"><Icon name="link" size={14} /></em> : isPortal(p) && <em title="Not connected"><Icon name="warn" size={14} /></em>}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <p>This model has no POIs yet. Add one at each door so the space can be connected.</p>}
        <button className="se-wide" onClick={() => openModelEditor(instance.modelId)}><Icon name="external" size={14} /> Edit POIs in Model Editor</button>
      </section>

      <section>
        <h3>For visitors</h3>
        <TextField label="Description" multiline max={2000} placeholder="What visitors find here" value={instance.description ?? ''} onChange={(description) => change('description')({ description })} onDone={done} />
        <AliasField value={instance.aliases ?? []} onChange={(aliases) => change('aliases')({ aliases })} onDone={done} />
        <StartLink store={store} building={building} start={instance.id} />
      </section>

      <section>
        <h3>Boundary</h3>
        <p>{(box.w * instance.scale).toFixed(1)} × {(box.d * instance.scale).toFixed(1)} m in the building. {space.scaleFrom === 'walkable' ? 'Measured with the model’s walkable map.' : space.scaleFrom === 'height' ? 'Size estimated from the room’s height: check it against the real room.' : 'Not measured: set the size yourself.'}</p>
        <div className="se-two">
          <NumberField label="Width" unit="m" min={0.5} max={1000} value={box.w} disabled={instance.locked} onChange={(w) => resize({ w })} onDone={done} />
          <NumberField label="Depth" unit="m" min={0.5} max={1000} value={box.d} disabled={instance.locked} onChange={(d) => resize({ d })} onDone={done} />
        </div>
        {instance.footprint && <button onClick={() => change('box')({ footprint: null })}>Use the measured boundary</button>}
      </section>

      <section>
        <h3>Model</h3>
        <Field label="Replace with">
          <select
            value={instance.modelId}
            disabled={instance.locked}
            onChange={(e) => {
              const links = building.connections.filter((c) => c.from.instanceId === instance.id || c.to.instanceId === instance.id).length;
              if (links && !confirm(`Replacing this model removes its ${links} connection${links === 1 ? '' : 's'}, because the new model has different POIs. Continue?`)) return;
              store.replaceModel(instance.id, e.target.value);
            }}
          >
            {models.filter((m) => ready?.has(m.id) || m.id === instance.modelId).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </Field>
        {space.splats > 0 && <small>{(space.splats / 1e6).toFixed(2)} million splats · {Math.round(space.bytes / 1e6)} MB · the original file is never changed</small>}
        <div className="se-row">
          <button onClick={() => store.duplicate(instance.id)}><Icon name="copy" /> Duplicate</button>
          <button className="se-danger" disabled={instance.locked} onClick={() => store.remove()}><Icon name="trash" /> Remove</button>
        </div>
      </section>
    </aside>
  );
}

function TiltField({ label, value, disabled, onChange, onDone }: { label: string; value: number; disabled: boolean; onChange(v: number): void; onDone(): void }) {
  return (
    <div className="se-tilt">
      <NumberField label={label} unit="°" step={0.5} min={-MAX_TILT} max={MAX_TILT} value={value} disabled={disabled} onChange={onChange} onDone={onDone} />
      <input type="range" aria-label={`${label} tilt`} min={-MAX_TILT} max={MAX_TILT} step={0.5} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onDone} onBlur={onDone} />
    </div>
  );
}

function PoiPanel({ store, building, end }: { store: EditorStore; building: Building; end: { instanceId: string; poiId: string } }) {
  const instance = instanceOf(building, end.instanceId);
  const poi = poiAt(building, store.pois, end);
  if (!instance || !poi) return null;
  const height = fileToLocal(tilted(store.space(instance.modelId), instance), poi.position).y;
  return (
    <aside className="se-props" aria-label="POI">
      <header>
        <small><i style={{ background: colorOf(poi.category) }} /> {poi.category}</small>
        <h2>{poi.name}</h2>
      </header>
      <section>
        <button className="se-crumb" onClick={() => store.select({ kind: 'instance', id: instance.id })}>{instance.name} · {floorOf(building, instance.floorId)?.name}</button>
        {poi.description && <p>{poi.description}</p>}
        <small>{Math.max(0, height).toFixed(1)} m above the floor</small>
      </section>
      <section>
        <h3>Leads to</h3>
        <ConnectionEditor store={store} building={building} end={end} />
      </section>
      <section>
        <h3>For visitors</h3>
        <AliasField
          value={building.poiAliases?.[`${instance.id}/${poi.id}`] ?? []}
          onChange={(aliases) => store.edit((b) => ({ ...b, poiAliases: { ...b.poiAliases, [`${instance.id}/${poi.id}`]: aliases } }), `names:${instance.id}/${poi.id}`)}
          onDone={() => store.endGesture()}
        />
        <StartLink store={store} building={building} start={`${instance.id}/${poi.id}`} />
      </section>
      <section>
        <button className="se-wide" onClick={() => openModelEditor(instance.modelId)}><Icon name="external" size={14} /> Edit in Model Editor</button>
        <small>Name, category, description and position are kept with the model.</small>
      </section>
    </aside>
  );
}

function ConnectionPanel({ store, building, connection: c }: { store: EditorStore; building: Building; connection: Connection }) {
  const change = (patch: Partial<Connection>, key: string | null = null) =>
    store.edit((b) => ({ ...b, connections: b.connections.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) }), key);
  const arrival = (side: 'from' | 'to') => {
    const end = c[side];
    const instance = instanceOf(building, end.instanceId);
    const poi = poiAt(building, store.pois, end);
    return (
      <div className="se-end">
        <button className="se-lead-name" onClick={() => store.select({ kind: 'poi', instanceId: end.instanceId, poiId: end.poiId })}>
          <strong>{instance?.name}</strong>
          <small>{poi?.name ?? 'This POI was deleted'} · {floorOf(building, instance?.floorId)?.name}</small>
        </button>
        {(side === 'to' || c.twoWay) && poi && (
          <div className="se-row">
            <button onClick={() => store.set({ studio: { instanceId: end.instanceId, purpose: 'arrival', connectionId: c.id } })}><Icon name="eye" size={14} /> {end.view ? 'Change arrival view' : 'Set arrival view'}</button>
            {end.view && <button onClick={() => change({ [side]: { ...end, view: null } })}>Automatic</button>}
          </div>
        )}
      </div>
    );
  };
  const to = instanceOf(building, c.to.instanceId);
  return (
    <aside className="se-props" aria-label="Connection">
      <header><small>Connection</small><h2>{instanceOf(building, c.from.instanceId)?.name} {c.twoWay ? '↔' : '→'} {to?.name}</h2></header>
      <section>
        {arrival('from')}
        {arrival('to')}
        <small>Without an arrival view, visitors appear just inside the door, facing the room.</small>
      </section>
      <section>
        <Field label="Type">
          <select value={c.type} onChange={(e) => change({ type: e.target.value as ConnectionType })}>
            {Object.entries(CONNECTION_TYPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <label className="se-check"><input type="checkbox" checked={c.twoWay} onChange={(e) => change({ twoWay: e.target.checked })} /> Visitors can come back the same way</label>
        <TextField label="Enter button name" placeholder={to?.name} value={c.label} onChange={(label) => change({ label }, `label:${c.id}`)} onDone={() => store.endGesture()} />
        <NumberField label="Offer Enter within" unit="m" step={0.5} min={0.5} max={20} value={c.reach} onChange={(reach) => change({ reach }, `reach:${c.id}`)} onDone={() => store.endGesture()} />
      </section>
      <section><button className="se-danger se-wide" onClick={() => store.remove()}><Icon name="trash" /> Remove connection</button></section>
    </aside>
  );
}

function FloorPanel({ store, building }: { store: EditorStore; building: Building }) {
  const { floorId } = useEditor(store);
  const floor = floorOf(building, floorId)!;
  const spaces = building.instances.filter((i) => i.floorId === floorId);
  const change = (patch: Partial<typeof floor>, key: string) => store.edit((b) => ({ ...b, floors: b.floors.map((f) => (f.id === floorId ? { ...f, ...patch } : f)) }), key);
  const done = () => store.endGesture();
  return (
    <aside className="se-props" aria-label="Floor and building properties">
      <header><small>Floor {building.floors.indexOf(floor)}</small><h2>{floor.name}</h2></header>
      <section>
        <TextField key={floor.id} label="Floor name" required value={floor.name} onChange={(name) => change({ name }, `floor:${floorId}`)} onDone={done} />
        <NumberField label="Storey height" unit="m" min={1} max={100} value={floor.height} onChange={(height) => change({ height }, `height:${floorId}`)} onDone={done} />
        <p>{spaces.length} space{spaces.length === 1 ? '' : 's'} on this floor.</p>
        <button
          className="se-danger"
          disabled={building.floors.length < 2}
          onClick={() => {
            if (spaces.length && !confirm(`Remove ${floor.name} and the ${spaces.length} space${spaces.length === 1 ? '' : 's'} on it? You can undo this.`)) return;
            store.edit((b) => ({ ...b, floors: b.floors.filter((f) => f.id !== floorId), instances: b.instances.filter((i) => i.floorId !== floorId) }));
          }}
        ><Icon name="trash" /> Remove floor</button>
      </section>
      <section>
        <h3>Building</h3>
        <TextField label="Name" required value={building.name} onChange={(name) => store.edit((b) => ({ ...b, name }), 'building:name')} onDone={done} />
        <TextField label="Description" multiline max={2000} value={building.description} onChange={(description) => store.edit((b) => ({ ...b, description }), 'building:description')} onDone={done} />
        <Field label="Outside">
          <select value={wearsSac(building) ? 'new-sac' : 'none'} onChange={(e) => store.edit((b) => ({ ...b, shell: e.target.value as 'new-sac' | 'none' }))}>
            <option value="none">Open rooms and garden</option>
            <option value="new-sac">New SAC tower</option>
          </select>
        </Field>
        <Field label="Starting space">
          <select value={building.start?.instanceId ?? ''} onChange={(e) => store.edit((b) => ({ ...b, start: e.target.value ? { instanceId: e.target.value, view: null } : null }))}>
            <option value="">Not chosen</option>
            {building.instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </Field>
      </section>
    </aside>
  );
}

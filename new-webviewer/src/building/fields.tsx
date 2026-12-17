/** Small form controls shared by the Super Editor's panels. */
import { useEffect, useState, type ReactNode } from 'react';
import type { EditorStore } from './EditorStore';
import { Icon } from './icons';
import { connectionsOf, instanceOf, isPortal, poiAt, type Building, type End } from './model';
import { openModelEditor } from './PlanCanvas';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="se-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Text that is kept as typed, but never stored empty when it is required. */
export function TextField({ label, value, onChange, onDone, required, multiline, max = 100, placeholder }: {
  label: string;
  value: string;
  onChange(value: string): void;
  onDone(): void;
  required?: boolean;
  multiline?: boolean;
  max?: number;
  placeholder?: string;
}) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  const props = {
    value: typed,
    maxLength: max,
    placeholder,
    onChange: (e: { target: { value: string } }) => {
      setTyped(e.target.value);
      if (!required || e.target.value.trim()) onChange(e.target.value);
    },
    onBlur: () => {
      setTyped(value);
      onDone();
    },
  };
  return <Field label={label}>{multiline ? <textarea rows={2} {...props} /> : <input {...props} />}</Field>;
}

export function NumberField({ label, value, unit, step = 0.1, min = -1e5, max = 1e5, disabled, onChange, onDone }: {
  label: string;
  value: number;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange(value: number): void;
  onDone(): void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className="se-number">
      <span>{label}</span>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        value={typed ?? String(Math.round(value * 1000) / 1000)}
        onChange={(e) => {
          setTyped(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() && Number.isFinite(v) && v >= min && v <= max) onChange(v);
        }}
        onBlur={() => {
          setTyped(null);
          onDone();
        }}
      />
      {unit && <i>{unit}</i>}
    </label>
  );
}

/** Other names people use, separated by commas. */
export function AliasField({ value, onChange, onDone }: { value: string[]; onChange(value: string[]): void; onDone(): void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Field label="Also called (separate with commas)">
      <input
        value={typed ?? value.join(', ')}
        placeholder="e.g. Rest area, Lounge"
        maxLength={600}
        onChange={(e) => {
          setTyped(e.target.value);
          onChange([...new Set(e.target.value.split(',').map((a) => a.trim().slice(0, 60)).filter(Boolean))].slice(0, 20));
        }}
        onBlur={() => {
          setTyped(null);
          onDone();
        }}
      />
    </Field>
  );
}

/** A link, for a QR code on the wall, that opens the building standing here. */
export function StartLink({ store, building, start }: { store: EditorStore; building: Building; start: string }) {
  const link = new URL(`viewer.html?building=${encodeURIComponent(building.id)}&start=${encodeURIComponent(start)}`, location.href).href;
  return (
    <button onClick={() => void navigator.clipboard.writeText(link).then(() => store.tell('Copied. Make a QR code of this link and place it here.'), () => store.tell(link, true))}>
      <Icon name="link" size={14} /> Copy link that starts here
    </button>
  );
}

export const floorOf = (b: Building, floorId: string | undefined) => b.floors.find((f) => f.id === floorId);

/** Where a POI leads: its connections, and joining it to an existing POI of any other space. */
export function ConnectionEditor({ store, building, end }: { store: EditorStore; building: Building; end: End }) {
  const [target, setTarget] = useState('');
  const [door, setDoor] = useState('');
  const links = connectionsOf(building, end);
  const destination = instanceOf(building, target);
  const doors = destination ? [...store.pois(destination.modelId)].sort((a, b) => Number(isPortal(b)) - Number(isPortal(a))) : [];
  const chosen = door || doors[0]?.id || '';

  return (
    <div className="se-leads">
      {links.map((c) => {
        const there = c.from.poiId === end.poiId && c.from.instanceId === end.instanceId ? c.to : c.from;
        const space = instanceOf(building, there.instanceId);
        return (
          <div key={c.id} className="se-lead">
            <Icon name={c.type === 'stairs' || c.type === 'elevator' ? 'stairs' : 'door'} />
            <button className="se-lead-name" onClick={() => store.select({ kind: 'connection', id: c.id })}>
              <strong>{space?.name}</strong>
              <small>{poiAt(building, store.pois, there)?.name ?? 'Deleted POI'} · {floorOf(building, space?.floorId)?.name}</small>
            </button>
            <button className="se-icon" aria-label={`Disconnect ${space?.name}`} title="Disconnect" onClick={() => store.remove({ kind: 'connection', id: c.id })}><Icon name="close" size={14} /></button>
          </div>
        );
      })}
      <select aria-label="Leads to" value={target} onChange={(e) => { setTarget(e.target.value); setDoor(''); }}>
        <option value="">{links.length ? 'Connect another space…' : 'Choose where this leads…'}</option>
        {building.floors.map((f) => {
          const list = building.instances.filter((i) => i.floorId === f.id && i.id !== end.instanceId);
          return list.length ? <optgroup key={f.id} label={f.name}>{list.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup> : null;
        })}
      </select>
      {destination && doors.length > 0 && (
        <>
          <select aria-label="Arrives at" value={chosen} onChange={(e) => setDoor(e.target.value)}>
            {doors.map((p) => <option key={p.id} value={p.id}>Arrive at: {p.name}</option>)}
          </select>
          <button className="se-primary" onClick={() => { if (store.connect(end, { instanceId: destination.id, poiId: chosen })) setTarget(''); }}><Icon name="link" /> Connect</button>
        </>
      )}
      {destination && !doors.length && (
        <p className="se-note">
          {destination.name} has no POIs yet. Add its entrance in the Model Editor, then come back here.
          <button onClick={() => openModelEditor(destination.modelId)}><Icon name="external" size={14} /> Open Model Editor</button>
        </p>
      )}
    </div>
  );
}

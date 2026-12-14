/** Points of interest: the list, the form for one of them, and the card visitors see. */
import { useRef, useState, useSyncExternalStore } from 'react';
import type { ViewerSession } from '../engine/ViewerSession';
import { searchPois, type Poi } from '../navigation/poi';
import { CATEGORIES, colorOf } from '../pois/model';
import { download } from './SpatialPanel';

export const usePois = (session: ViewerSession) => useSyncExternalStore(session.pois.subscribe, session.pois.get);

const CUSTOM = 'custom:';

/** Scale a chosen image down so it can be stored with the location. */
async function thumbnailOf(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 320 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}

/** Only ever removes the one location that was confirmed. */
function confirmDelete(session: ViewerSession, poi: Poi) {
  if (window.confirm(`Delete “${poi.name}”? This cannot be undone.`)) void session.pois.remove(poi.id);
}

const Trash = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
  </svg>
);

function Messages({ session }: { session: ViewerSession }) {
  const { error, notice } = usePois(session);
  if (!error && !notice) return null;
  return (
    <p role={error ? 'alert' : 'status'} className={error ? 'ns-poi-error' : 'ns-poi-ok'}>
      <span>{error ?? notice}</span>
      <button type="button" aria-label="Dismiss message" onClick={() => session.pois.dismissMessage()}>×</button>
    </p>
  );
}

function PoiForm({ session }: { session: ViewerSession }) {
  const { draft, busy, pois } = usePois(session);
  const [custom, setCustom] = useState(() => !!draft && !CATEGORIES[draft.poi.category]);
  if (!draft) return null;
  const { poi } = draft;
  const floors = [...new Set(pois.map((p) => p.floorId).filter(Boolean))];
  const change = (patch: Partial<Poi>) => session.pois.change(patch);

  if (!draft.placed) {
    return (
      <>
        <p>Click the spot in the 3D view. Drag, scroll or use W A S D to get there first.</p>
        <Messages session={session} />
        <button onClick={() => session.pois.cancel()}>Cancel</button>
      </>
    );
  }
  return (
    <form
      className="ns-poi-form"
      onSubmit={(e) => {
        e.preventDefault();
        void session.pois.save();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') session.pois.cancel();
      }}
    >
      <label>
        <span>Name *</span>
        <input className="ns-text" autoFocus required maxLength={100} value={poi.name} onChange={(e) => change({ name: e.target.value })} />
      </label>
      <label>
        <span>Category *</span>
        <select
          value={custom ? CUSTOM : poi.category}
          onChange={(e) => {
            const value = e.target.value;
            setCustom(value === CUSTOM);
            change({ category: value === CUSTOM ? '' : value });
          }}
        >
          {Object.keys(CATEGORIES).map((c) => (
            <option key={c}>{c}</option>
          ))}
          <option value={CUSTOM}>Custom…</option>
        </select>
      </label>
      {custom && (
        <input className="ns-text" required maxLength={60} placeholder="Category name" aria-label="Custom category" value={poi.category} onChange={(e) => change({ category: e.target.value })} />
      )}
      <label>
        <span>Description</span>
        <textarea className="ns-text" rows={2} maxLength={2000} value={poi.description ?? ''} onChange={(e) => change({ description: e.target.value })} />
      </label>
      <label>
        <span>Floor</span>
        <input className="ns-text" list="ns-floors" maxLength={60} placeholder="e.g. Ground floor" value={poi.floorId ?? ''} onChange={(e) => change({ floorId: e.target.value })} />
        <datalist id="ns-floors">
          {floors.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </label>
      <label>
        <span>Additional information</span>
        <textarea className="ns-text" rows={2} maxLength={2000} value={poi.info ?? ''} onChange={(e) => change({ info: e.target.value })} />
      </label>
      <label>
        <span>Image</span>
        <input
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void thumbnailOf(file).then((thumbnail) => change({ thumbnail }), () => change({ thumbnail: null }));
          }}
        />
      </label>
      {poi.thumbnail && (
        <div className="ns-poi-thumb">
          <img src={poi.thumbnail} alt="" />
          <button type="button" onClick={() => change({ thumbnail: null })}>Remove image</button>
        </div>
      )}
      <small>Position: {poi.position.map((v) => v.toFixed(3)).join(', ')}</small>
      {draft.picking ? (
        <small className="ns-warn">{draft.isNew ? 'Click again in the scene to adjust the spot.' : 'Click the new spot in the scene.'}</small>
      ) : (
        <button type="button" onClick={() => session.pois.setPicking(true)}>Move marker</button>
      )}
      <Messages session={session} />
      <div className="ns-row">
        <button className="ns-primary" type="submit" disabled={busy || !poi.name.trim() || !poi.category.trim()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={busy} onClick={() => session.pois.cancel()}>Cancel</button>
      </div>
      {!draft.isNew && (
        <button type="button" className="ns-danger" disabled={busy} onClick={() => confirmDelete(session, pois.find((p) => p.id === poi.id) ?? poi)}>
          <Trash /> Delete POI
        </button>
      )}
    </form>
  );
}

export function PoiPanel({ session, onPlan }: { session: ViewerSession; onPlan(): void }) {
  const state = usePois(session);
  const [query, setQuery] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const { pois, access, draft, selected, category, busy, showMarkers } = state;
  const editable = access !== 'readonly';
  const categories = [...new Set(pois.map((p) => p.category))].sort();
  const list = searchPois(pois, query).filter((p) => !category || p.category === category);

  if (draft) {
    return (
      <aside className="ns-panel ns-poi-panel" aria-label="Points of interest">
        <h2>{draft.isNew ? 'New location' : 'Edit location'}</h2>
        <PoiForm key={draft.poi.id} session={session} />
      </aside>
    );
  }
  return (
    <aside className="ns-panel ns-poi-panel" aria-label="Points of interest">
      <h2>Locations ({pois.length})</h2>
      {access === 'readonly' && <small>View only. To add or edit, run the viewer with start-viewer.ps1 on your computer.</small>}
      {access === 'browser' && <small className="ns-warn">Saved in this browser only. Export to keep a copy.</small>}
      {editable && <button className="ns-primary" disabled={busy} onClick={() => session.pois.startAdd()}>Add POI</button>}
      <Messages session={session} />
      <input className="ns-text" type="search" placeholder="Search by name" aria-label="Search by name" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      <select aria-label="Filter by category" value={category} onChange={(e) => session.pois.setCategory(e.target.value)}>
        <option value="">All categories</option>
        {categories.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <label className="ns-check">
        <input type="checkbox" checked={showMarkers} onChange={(e) => session.pois.setShowMarkers(e.target.checked)} />
        Show markers
      </label>
      <button onClick={onPlan}>Show on floor plan</button>
      <ul className="ns-poi-list">
        {list.map((p) => (
          <li key={p.id} aria-current={p.id === selected || undefined} className={p.hidden ? 'ns-poi-off' : undefined}>
            {editable && (
              <button className="ns-poi-trash" title={`Delete ${p.name}`} aria-label={`Delete ${p.name}`} disabled={busy} onClick={() => confirmDelete(session, p)}>
                <Trash />
              </button>
            )}
            <button className="ns-poi-name" onClick={() => session.locatePoi(p.id)}>
              <i style={{ background: colorOf(p.category) }} />
              <span>{p.name}</span>
              <small>{p.category}{p.hidden ? ' · hidden' : ''}</small>
            </button>
            {editable && p.id === selected && (
              <div className="ns-row">
                <button disabled={busy} onClick={() => session.pois.edit(p.id)}>Edit</button>
                <button disabled={busy} onClick={() => { session.pois.edit(p.id); session.pois.setPicking(true); }}>Move</button>
                <button disabled={busy} onClick={() => void session.pois.setHidden(p.id, !p.hidden)}>{p.hidden ? 'Show' : 'Hide'}</button>
                <button className="ns-danger" disabled={busy} onClick={() => confirmDelete(session, p)}>Delete POI</button>
              </div>
            )}
          </li>
        ))}
        {!list.length && <li><small>{pois.length ? 'No matches' : 'No locations yet'}</small></li>}
      </ul>
      <div className="ns-row">
        <button disabled={!pois.length} onClick={() => download(new Blob([JSON.stringify({ version: 1, pois }, null, 2)], { type: 'application/json' }), 'locations.pois.json')}>
          Export
        </button>
        {editable && <button disabled={busy} onClick={() => fileInput.current?.click()}>Import</button>}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void session.importPois(file);
          e.target.value = '';
        }}
      />
    </aside>
  );
}

/** Details of the selected location. */
export function PoiCard({ session, onEdit }: { session: ViewerSession; onEdit(): void }) {
  const { pois, selected, draft, access, busy } = usePois(session);
  const nav = useSyncExternalStore(session.navigator.subscribe, session.navigator.get);
  const poi = pois.find((p) => p.id === selected);
  if (!poi || draft) return null;
  const chosen = nav.destination === poi.id;
  return (
    <section className="ns-poi-card" aria-label={poi.name}>
      <button className="ns-poi-close" aria-label="Close" onClick={() => session.pois.select(null)}>×</button>
      {poi.thumbnail && <img src={poi.thumbnail} alt="" />}
      <h3>{poi.name}</h3>
      <small><i style={{ background: colorOf(poi.category) }} />{poi.category}{poi.floorId ? ` · ${poi.floorId}` : ''}</small>
      {poi.description && <p>{poi.description}</p>}
      {poi.info && <p>{poi.info}</p>}
      {chosen && nav.status === 'ready' && <p><strong>{nav.metres.toFixed(0)} m</strong> walking distance from here</p>}
      {chosen && nav.status === 'failed' && <p role="alert" className="ns-poi-error">{nav.message}</p>}
      <div className="ns-row">
        {chosen && nav.status === 'ready' ? (
          <button className="ns-primary" onClick={() => { session.navigator.start(); session.pois.select(null); }}>Start navigation</button>
        ) : (
          !(chosen && nav.status === 'active') && <button className="ns-primary" onClick={() => session.chooseDestination(poi.id)}>Directions</button>
        )}
        {access !== 'readonly' && (
          <>
            <button onClick={() => session.locatePoi(poi.id)}>Look at it</button>
            <button onClick={() => session.goToPoi(poi.id)}>Walk there</button>
          </>
        )}
      </div>
      {access !== 'readonly' && (
        <div className="ns-row">
          <button onClick={() => { session.pois.edit(poi.id); onEdit(); }}>Edit</button>
          <button className="ns-danger" disabled={busy} onClick={() => confirmDelete(session, poi)}><Trash /> Delete POI</button>
        </div>
      )}
    </section>
  );
}

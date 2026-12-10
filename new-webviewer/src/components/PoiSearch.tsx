import { useState } from 'react';
import { searchPois, type Poi } from '../navigation/poi';

/** Shown only when the scene has locations. */
export function PoiSearch({ pois, onSelect }: { pois: Poi[]; onSelect(id: string): void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const results = searchPois(pois, query);

  const choose = (id: string) => {
    setOpen(false);
    setQuery('');
    onSelect(id);
  };

  return (
    <div className="ns-search" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <input
        type="search"
        placeholder="Search locations"
        aria-label="Search locations"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && results[0]) choose(results[0].id);
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && (
        <ul>
          {results.map((p) => (
            <li key={p.id}>
              <button onClick={() => choose(p.id)}>
                <span>{p.name}</span>
                <small>{p.category}</small>
              </button>
            </li>
          ))}
          {!results.length && <li><small>No matches</small></li>}
        </ul>
      )}
    </div>
  );
}

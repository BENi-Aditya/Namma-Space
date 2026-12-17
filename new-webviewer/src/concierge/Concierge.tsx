/**
 * Space Concierge: ask for a place, browse what the building has, or take a tour. It shows
 * records and asks the visit to move; it never draws or steers anything itself.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { Icon } from '../building/icons';
import type { Floor } from '../building/model';
import { discover, type Knowledge, type Place } from './knowledge';
import { describe, type Router, type Trip } from './route';
import { answer, suggestions, tours, understand, type Answer, type Tour } from './understand';
import '../styles/concierge.css';

export interface Journey {
  to: Place;
  arrived: boolean;
  tour: { name: string; stops: Place[]; index: number; paused: boolean } | null;
}

interface Actions {
  /** @param from begin from this place instead of where the visitor stands */
  onNavigate(to: Place, from?: Place | null): void;
  /** Point it out on the map. */
  onShow(place: Place | null): void;
  /** Open that space directly. */
  onVisit(place: Place): void;
  onStop(): void;
  onTour(tour: Tour): void;
}

/** Its own description, else what is really marked there. */
export function about(place: Place, knowledge: Knowledge): string {
  if (place.description) return place.description;
  if (place.kind === 'poi') return `In ${place.space}, on ${place.floor.name}.`;
  const inside = knowledge.places.filter((p) => p.kind === 'poi' && p.instanceId === place.instanceId && !p.restricted && p.category !== 'Entrances and exits').map((p) => p.name);
  return inside.length ? `Here you can find ${inside.slice(0, 3).join(', ')}${inside.length > 3 ? ' and more' : ''}.` : `On ${place.floor.name}.`;
}

const doorsIn = (trip: Trip) => trip.legs.filter((l) => l.way).length;

function Away({ place, router, here }: { place: Place; router: Router; here: string | null }) {
  if (place.restricted) return <span data-state="no">Restricted</span>;
  if (place.instanceId === here) return <span data-state="here">{place.kind === 'space' ? 'You are here' : 'In this space'}</span>;
  const trip = router.to(place);
  if (!trip) return <span data-state="no">Not connected yet</span>;
  const doors = doorsIn(trip);
  return <span data-state="yes">{doors} door{doors === 1 ? '' : 's'} away</span>;
}

function PlaceCard({ place, knowledge, router, here, open, from, actions }: {
  place: Place;
  knowledge: Knowledge;
  router: Router;
  here: string | null;
  open: boolean;
  from?: Place | null;
  actions: Actions;
}) {
  const trip = open ? router.to(place) : null;
  const standing = place.kind === 'space' && place.instanceId === here;
  const steps = trip ? describe(knowledge.building, knowledge.pois, trip) : [];
  return (
    <li className="cg-place" data-open={open || undefined}>
      <button className="cg-place-head" aria-expanded={open} onClick={() => actions.onShow(open ? null : place)}>
        <i><Icon name={place.kind === 'space' ? 'cube' : 'pin'} /></i>
        <span>
          <strong>{place.name}</strong>
          <small>{place.floor.name}{place.kind === 'poi' ? ` · ${place.space}` : ''}{place.aliases.length ? ` · also ${place.aliases[0]}` : ''}</small>
        </span>
        <Away place={place} router={router} here={here} />
      </button>
      {open && (
        <div className="cg-place-body">
          <p>{about(place, knowledge)}</p>
          {steps.length > 0 && !standing && (
            <ol>{steps.map((s, i) => <li key={i}>{s.text}</li>)}</ol>
          )}
          {!trip && !standing && !place.restricted && <p className="cg-warn">Navigation to {place.name} is not set up yet: no connection in the Super Editor joins it to this space.</p>}
          {place.restricted && <p className="cg-warn">Its name says it is restricted, so there are no directions to it.</p>}
          <div className="cg-row">
            {!standing && !place.restricted && trip && <button className="cg-go" onClick={() => actions.onNavigate(place, from)}><Icon name="walk" /> Navigate</button>}
            {!place.restricted && place.instanceId !== here && <button onClick={() => actions.onVisit(place)}>Open this space</button>}
          </div>
          {from && from.instanceId !== here && <small>Navigation will begin in {from.name}, as you asked.</small>}
        </div>
      )}
    </li>
  );
}

export function Concierge({ knowledge, router, here, floor, shown, onClose, ...actions }: Actions & {
  knowledge: Knowledge;
  router: Router;
  here: string | null;
  floor: Floor | null;
  /** The place pointed out on the map. */
  shown: Place | null;
  onClose(): void;
}) {
  const [tab, setTab] = useState<'ask' | 'discover' | 'tours'>('ask');
  const [typed, setTyped] = useState('');
  const [reply, setReply] = useState<{ question: string; answer: Answer } | null>(null);
  const ideas = useMemo(() => suggestions(knowledge), [knowledge]);
  const groups = useMemo(() => discover(knowledge), [knowledge]);
  const trips = useMemo(() => tours(knowledge, router, here), [knowledge, router, here]);

  const ask = (question: string) => {
    if (!question.trim()) return;
    setTyped('');
    setTab('ask');
    const request = understand(question, knowledge, floor);
    if (request.intent === 'stop') {
      actions.onStop();
      return setReply(null);
    }
    if (request.intent === 'tour') {
      const wanted = request.floor ? trips.find((t) => t.id === `floor:${request.floor!.id}`) : /facilit|washroom/.test(question.toLowerCase()) ? trips.find((t) => t.id === 'facilities') : /auditorium|hall/.test(request.subject) ? trips.find((t) => t.id === 'halls') : null;
      if (wanted) return actions.onTour(wanted);
      return setTab('tours');
    }
    const found = answer(question, knowledge, router, here && floor ? { instanceId: here, floor } : null);
    setReply({ question, answer: found });
    actions.onShow(found.pick ?? (found.places.length === 1 ? found.places[0] : null));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    ask(typed);
  };
  const card = (place: Place, from: Place | null = null) => (
    <PlaceCard key={place.id} place={place} knowledge={knowledge} router={router} here={here} open={shown?.id === place.id} from={from} actions={actions} />
  );

  return (
    <section className="cg" aria-label="Space Concierge">
      <header>
        <div>
          <small>Space Concierge</small>
          <h2>Welcome to your campus.</h2>
        </div>
        <button aria-label="Close the concierge" title="Close" onClick={onClose}><Icon name="close" /></button>
      </header>
      <form onSubmit={submit}>
        <input value={typed} maxLength={200} onChange={(e) => setTyped(e.target.value)} placeholder="Where would you like to go?" aria-label="Ask about this building" enterKeyHint="search" />
        <button className="cg-go" aria-label="Ask" disabled={!typed.trim()}><Icon name="send" /></button>
      </form>
      <nav role="group" aria-label="Concierge views">
        <button aria-pressed={tab === 'ask'} onClick={() => setTab('ask')}>Ask</button>
        <button aria-pressed={tab === 'discover'} onClick={() => setTab('discover')}>Discover</button>
        {trips.length > 0 && <button aria-pressed={tab === 'tours'} onClick={() => setTab('tours')}>Tours</button>}
      </nav>
      <div className="cg-scroll">
        {tab === 'ask' && (
          <>
            {reply ? (
              <div className="cg-reply" aria-live="polite">
                <small>{reply.question}</small>
                <p>{reply.answer.text}</p>
                <ul>{reply.answer.places.map((p) => card(p, reply.answer.from))}</ul>
              </div>
            ) : <p className="cg-intro">Ask me anything about this building. I’ll help you find your way.</p>}
            <div className="cg-ideas">{ideas.map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>
          </>
        )}
        {tab === 'discover' && groups.map(({ floor: f, groups: list }) => (
          <div key={f.id} className="cg-floor">
            <h3>{f.name}</h3>
            {list.map((g) => (
              <details key={g.category} open={g.category === 'Spaces'}>
                <summary>{g.category}<span>{g.places.length}</span></summary>
                <ul>{g.places.map((p) => card(p))}</ul>
              </details>
            ))}
            {!list.length && <p>Nothing has been set up here yet.</p>}
          </div>
        ))}
        {tab === 'tours' && (
          <ul className="cg-tours">
            {trips.map((t) => (
              <li key={t.id}><button onClick={() => actions.onTour(t)}><strong>{t.name}</strong><small>{t.stops.length} stops: {t.stops.slice(0, 3).map((s) => s.name).join(', ')}{t.stops.length > 3 ? '…' : ''}</small></button></li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** The journey under way: where to, what to do now, and the steps left. */
export function JourneyCard({ journey, trip, knowledge, floor, instruction, atDoor, stuck, onWalk, onStop, onPause, onNext }: {
  journey: Journey;
  trip: Trip | null;
  knowledge: Knowledge;
  floor: Floor | null;
  /** The next turn, from the viewer's own directions. */
  instruction: string | null;
  /** The door to enter now, once reached. */
  atDoor: string | null;
  stuck: string | null;
  onWalk(): void;
  onStop(): void;
  onPause(): void;
  onNext(): void;
}) {
  const { to, arrived, tour } = journey;
  const [total, setTotal] = useState({ id: '', doors: 0 });
  const doors = trip ? doorsIn(trip) : 0;
  const id = `${to.id}|${tour?.index ?? ''}`;
  if (total.id !== id) setTotal({ id, doors });
  const whole = Math.max(total.doors, doors) + 1;
  const done = arrived ? whole : whole - doors - 1;
  const steps = trip ? describe(knowledge.building, knowledge.pois, trip) : [];
  const last = !tour || tour.index >= tour.stops.length - 1;
  return (
    <section className="cg-journey" data-arrived={arrived || undefined} aria-label="Navigation">
      <header>
        <div>
          <small>{tour ? `${tour.name} · stop ${tour.index + 1} of ${tour.stops.length}` : arrived ? 'You have arrived' : 'Going to'}</small>
          <strong>{to.name}</strong>
          <small>{to.floor.name}{to.kind === 'poi' ? ` · ${to.space}` : ''}{floor && !arrived && floor.id !== to.floor.id ? ` · you are on ${floor.name}` : ''}</small>
        </div>
        <button onClick={onStop}>{tour ? 'Exit tour' : arrived ? 'Done' : 'Stop'}</button>
      </header>
      <div className="cg-progress" role="progressbar" aria-valuemin={0} aria-valuemax={whole} aria-valuenow={done} aria-label="Part of the way">
        {Array.from({ length: whole }, (_, i) => <i key={i} data-done={i < done || undefined} data-now={i === done || undefined} />)}
      </div>
      {arrived ? (
        <p>{about(to, knowledge)}</p>
      ) : tour?.paused ? <p>The tour is paused. Look around, then carry on.</p> : stuck ? <p className="cg-warn">{stuck}</p> : (
        <>
          <p className="cg-now" aria-live="polite">{atDoor ? `Press Enter ${atDoor}` : (steps[0]?.text ?? `Go to ${to.name}`)}{!atDoor && instruction && <small>{instruction}</small>}</p>
          {steps.length > 1 && <details><summary>All steps</summary><ol>{steps.map((s, i) => <li key={i}>{s.text}</li>)}</ol></details>}
        </>
      )}
      <div className="cg-row">
        {!arrived && !tour?.paused && !atDoor && <button className="cg-go" onClick={onWalk}><Icon name="walk" /> Walk for me</button>}
        {tour && !arrived && <button onClick={onPause}>{tour.paused ? 'Resume' : 'Pause'}</button>}
        {tour && (arrived || tour.paused) && !last && <button className={arrived ? 'cg-go' : undefined} onClick={onNext}>Next: {tour.stops[tour.index + 1].name}</button>}
        {tour && arrived && last && <button className="cg-go" onClick={onStop}>Finish</button>}
      </div>
    </section>
  );
}

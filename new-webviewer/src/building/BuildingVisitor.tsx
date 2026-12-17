/**
 * viewer.html?building=ID — visit an assembled building. It opens on the designed model of the
 * whole building; choosing a room flies down to it, and only that room's scan is loaded. One full
 * scan is on screen at a time; a connected door offers Enter, and nothing changes until pressed.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LiveOverlay } from '../components/LivePanel';
import { FloorMap, NavigationBanner, useNavigator } from '../components/FloorMap';
import { Concierge, JourneyCard, type Journey } from '../concierge/Concierge';
import { buildKnowledge, findStart, type Place } from '../concierge/knowledge';
import { orderStops, routerFrom, type Trip } from '../concierge/route';
import type { Tour } from '../concierge/understand';
import { InfoPanel } from '../components/InfoPanel';
import { PoiCard } from '../components/PoiPanel';
import { ViewerToolbar } from '../components/ViewerToolbar';
import type { ModelEntry } from '../library/manifest';
import type { PoiRecord } from '../pois/model';
import { loadLibrary, loadPois, loadSpace, openForVisit } from './api';
import { Building3D } from './Building3D';
import { Icon } from './icons';
import { buildMaquette, type Maquette } from './maquette';
import {
  fileToLocal, guessSpace, instanceOf, localToFile, localToPlan, poiAt, poiOnPlan, scanEdge, startOf, tilted, waysFrom,
  type Building, type Point, type Space, type View, type Way,
} from './model';
import type { BuildingScene } from './scene3d';
import { openSpace, poseAtDoor, poseOf, SpaceStage, standAtDoor, toFile, toScene, useSession, useSnapshot, walkToDoor } from './SpaceStage';
import '../styles/super-editor.css';

interface World {
  building: Building;
  models: Map<string, ModelEntry>;
  pois: Map<string, PoiRecord[]>;
}

const params = new URLSearchParams(location.search);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function BuildingVisitor() {
  const [world, setWorld] = useState<World | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draft = params.has('draft');
  useEffect(() => {
    void (async () => {
      try {
        const building = await openForVisit(params.get('building')!, draft);
        const { models, ready } = await loadLibrary();
        const used = models.filter((m) => ready.has(m.id) && building.instances.some((i) => i.modelId === m.id));
        const pois = await Promise.all(used.map(async (m) => [m.id, await loadPois(m).catch(() => [])] as const));
        document.title = `${building.name} — Reality Reconstructed`;
        // a space whose model is gone cannot be walked into
        const instances = building.instances.map((i) => (used.some((m) => m.id === i.modelId) ? i : { ...i, visible: false }));
        setWorld({ building: { ...building, instances }, models: new Map(used.map((m) => [m.id, m])), pois: new Map(pois) });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [draft]);
  const start = world && instanceOf(world.building, world.building.start?.instanceId);
  if (error || (world && !start?.visible)) {
    return (
      <div className="ns-viewer">
        <div className="ns-error" role="alert">
          <h2>This building can’t be opened</h2>
          <p>{error ?? 'It has no starting space, or that space’s model is missing.'}</p>
          <div><a href="models.html">Back to the library</a></div>
        </div>
      </div>
    );
  }
  if (!world) return <div className="se-cover" data-on><span className="se-spin" /></div>;
  return <Visit world={world} draft={draft} />;
}

interface Going {
  to: string;
  from: string | null;
  progress: number;
  error: string | null;
}

function Visit({ world, draft }: { world: World; draft: boolean }) {
  const { building, models } = world;
  const pois = useCallback((id: string) => world.pois.get(id) ?? [], [world]);
  const session = useSession();
  const snapshot = useSnapshot(session);
  const [spaces, setSpaces] = useState<ReadonlyMap<string, Space>>(new Map());
  const [here, setHere] = useState<string | null>(null);
  const [going, setGoing] = useState<Going | null>(null);
  /** The room chosen on the model of the building. */
  const [picked, setPicked] = useState<string | null>(null);
  const scene = useRef<BuildingScene | null>(null);
  const [near, setNear] = useState<Way | null>(null);
  const [journey, setJourney] = useState<Journey | null>(null);
  const [shown, setShown] = useState<Place | null>(null);
  // open on a computer as a welcome; on a phone the 3D view comes first
  const [asking, setAsking] = useState(() => window.innerWidth > 900);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  const [overview, setOverview] = useState(false);
  const [at, setAt] = useState<{ point: Point; yaw: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const visitRoot = useRef<HTMLDivElement>(null);
  /** The door just used offers the way back only after stepping away from it. */
  const quiet = useRef<string | null>(null);
  /** The door being walked to: stop where Enter is offered, as the scan often ends at the door. */
  const walking = useRef<string | null>(null);
  /** Nobody has touched the controls since that door was chosen. */
  const untouched = useRef(false);
  /** The POI the journey last gave directions to. */
  const directed = useRef<string | null>(null);
  /** The connection the journey goes through next. */
  const nextDoor = useRef<string | null>(null);
  const entered = useRef(false);
  const onModel = useRef(true);
  const knowledge = useMemo(() => buildKnowledge(building, pois), [building, pois]);
  const space = useCallback((modelId: string) => spaces.get(modelId) ?? guessSpace(models.get(modelId) ?? { id: modelId, name: modelId }), [spaces, models]);

  // the designed model, as soon as every room's shape is known
  const maquette = useMemo(() => ([...models.keys()].every((id) => spaces.has(id)) ? buildMaquette(building, space, pois) : null), [building, models, spaces, space, pois]);
  const standing = useRef(at);
  standing.current = at;

  const go = useCallback(async (to: string, from: string | null, arrive: { view: View | null; door: PoiRecord | null; connection: string | null }) => {
    abort.current?.abort();
    const mine = (abort.current = new AbortController());
    const target = instanceOf(building, to)!;
    const model = models.get(target.modelId)!;
    setNear(null);
    setOverview(false);
    setPicked(null);
    directed.current = null;
    session.drawRoute(false);
    if (scene.current) {
      scene.current.drift = false;
      scene.current.paused = false;
      // a building with an outside opens up on the way in
      scene.current.setApart(1, false);
      // the view the visitor leaves from, unless they are looking at the whole building
      if (from && !onModel.current && standing.current) scene.current.stand(from, standing.current.point, standing.current.yaw);
    }
    setGoing({ to, from, progress: 0, error: null });
    try {
      // let the model cover the old space before it disappears
      if (from) await wait(380);
      if (mine.signal.aborted) return;
      const flight = scene.current?.toRoom(to, 2.2);
      await openSpace(session, model, target, pois(model.id), (progress) => !mine.signal.aborted && setGoing({ to, from, progress, error: null }), mine.signal);
      if (arrive.view) session.enterAt(poseOf(session, arrive.view));
      else if (arrive.door) session.enterAt(poseAtDoor(session, arrive.door.position, tilted(await loadSpace(model), target)));
      quiet.current = arrive.connection;
      walking.current = null;
      await flight;
      if (mine.signal.aborted) return;
      // down to the very spot the visitor will stand on, then let the scan through
      const pose = session.walkPose();
      const size = tilted(await loadSpace(model), target);
      const l = fileToLocal(size, toFile(session, pose.position));
      setAt({ point: localToPlan(target, [l.x, l.z]), yaw: pose.yaw - target.rotation });
      setHere(to);
      await Promise.all([scene.current?.toPlace(to, localToPlan(target, [l.x, l.z]), pose.yaw - target.rotation), wait(300)]);
      if (!mine.signal.aborted) setGoing(null);
    } catch (err) {
      if (!mine.signal.aborted) setGoing({ to, from, progress: 0, error: err instanceof Error ? err.message : String(err) });
    }
  }, [building, models, pois, session]);

  const enter = useCallback((way: Way) => {
    if (going || !here) return;
    void go(way.there.instanceId, here, { view: way.there.view ?? null, door: poiAt(building, pois, way.there) ?? null, connection: way.connection.id });
  }, [building, pois, go, going, here]);

  // brisker than in a single room; much faster and the steps of a hall stop the walk
  useEffect(() => session.setSpeed(1.8), [session]);

  /** How to appear in a place that is opened directly rather than walked to. */
  const arrivalAt = useCallback((place: Pick<Place, 'instanceId' | 'poiId'>) => {
    const starts = [building.start, ...building.floors.map((f) => f.start)];
    return {
      view: place.poiId ? null : (starts.find((s) => s?.instanceId === place.instanceId)?.view ?? null),
      door: place.poiId ? (poiAt(building, pois, { instanceId: place.instanceId, poiId: place.poiId }) ?? null) : null,
      connection: null,
    };
  }, [building, pois]);

  useEffect(() => {
    // a QR code or link can say where the visitor is standing: ?start=seminar-hall
    const wanted = params.get('start');
    const place = wanted ? findStart(knowledge, wanted) : null;
    if (wanted && !place) setNotice(`The starting place “${wanted}” is not set up in this building, so you begin at its usual start.`);
    if (!maquette || entered.current) return;
    if (!place) return void (scene.current && (scene.current.drift = true));
    // a moment to see the whole building first
    const timer = setTimeout(() => {
      entered.current = true;
      void go(place.instanceId, null, arrivalAt(place));
    }, 1100);
    return () => clearTimeout(timer);
  }, [building, go, knowledge, arrivalAt, maquette]);
  useEffect(() => () => abort.current?.abort(), []);

  // sizes for the map, the current floor first
  useEffect(() => {
    let gone = false;
    void (async () => {
      for (const model of models.values()) {
        const found = await loadSpace(model);
        if (gone) return;
        setSpaces((old) => new Map(old).set(model.id, found));
      }
    })();
    return () => {
      gone = true;
    };
  }, [models]);

  const ways = useMemo(() => (here ? waysFrom(building, pois, here) : []), [building, pois, here]);
  const current = instanceOf(building, here);
  const ready = snapshot.status === 'ready' && !going && !!here;

  // where the visitor is, and which door they have reached
  useEffect(() => {
    if (!ready || !current) return;
    const unit = session.unitsPerMeter();
    const measured = spaces.get(current.modelId);
    const size = measured && tilted(measured, current);
    const doors = ways.map((way) => {
      const poi = poiAt(building, pois, way.here)!;
      const p = toScene(session, poi.position);
      // a POI may sit on a wall or above the floor: the nearest place to stand counts too
      const stand = session.geometry.findStanding(p[0], p[2]);
      const spots = stand ? [p, stand] : [p];
      // a POI beyond the scan: offer its door where the picture ends, not in the blur after it
      const l = size && fileToLocal(size, poi.position);
      const edge = size && l && scanEdge(size, [l.x, l.z]);
      if (edge) spots.push(toScene(session, localToFile(size, { x: edge[0], y: l.y, z: edge[1] })));
      return { way, spots };
    });
    let last = { x: 0, z: 0, at: performance.now() };
    const look = () => {
      const pose = session.walkPose();
      // stuck on furniture on the way to a door: take the visitor there
      const moved = Math.hypot(pose.position[0] - last.x, pose.position[2] - last.z) > unit * 0.05;
      if (moved || !walking.current || !untouched.current) last = { x: pose.position[0], z: pose.position[2], at: performance.now() };
      else if (performance.now() - last.at > 1500) {
        const door = ways.find((w) => w.connection.id === walking.current);
        walking.current = null;
        if (door) standAtDoor(session, poiAt(building, pois, door.here)!.position, size);
      }
      const distance = (d: (typeof doors)[number]) => Math.min(...d.spots.map((s) => Math.hypot(s[0] - pose.position[0], s[2] - pose.position[2]))) / unit;
      const close = doors.map((d) => ({ way: d.way, metres: distance(d) })).filter((d) => d.metres <= d.way.connection.reach).sort((a, b) => a.metres - b.metres);
      if (quiet.current && !close.some((d) => d.way.connection.id === quiet.current)) quiet.current = null;
      const offered = close.filter((d) => d.way.connection.id !== quiet.current);
      const found = session.camera.mode === 'look' ? ((offered.find((d) => d.way.connection.id === nextDoor.current) ?? offered[0])?.way ?? null) : null;
      if (found && found.connection.id === walking.current) {
        walking.current = null;
        session.navigation.stop();
      }
      setNear((old) => (old?.connection.id === found?.connection.id && old?.here.poiId === found?.here.poiId ? old : found));
      if (!size) return;
      const l = fileToLocal(size, toFile(session, pose.position));
      const point = localToPlan(current, [l.x, l.z]);
      const yaw = pose.yaw - current.rotation;
      setAt((old) => (old && Math.hypot(old.point[0] - point[0], old.point[1] - point[1]) < 0.02 && Math.abs(old.yaw - yaw) < 0.5 ? old : { point, yaw }));
    };
    look();
    const timer = setInterval(look, 120);
    return () => clearInterval(timer);
  }, [ready, current, ways, session, spaces, building, pois]);

  // ---- finding the way ----------------------------------------------------------
  const locate = useCallback((instanceId: string, poiId: string): Point | null => {
    const i = instanceOf(building, instanceId);
    const size = i && spaces.get(i.modelId);
    const poi = i && poiAt(building, pois, { instanceId, poiId });
    return i && size && poi ? poiOnPlan(i, size, poi) : null;
  }, [building, pois, spaces]);
  // a few metres make no difference to which doors to take
  const near2m = at ? `${Math.round(at.point[0] / 2) * 2},${Math.round(at.point[1] / 2) * 2}` : '';
  const origin = useMemo(() => ({ instanceId: here ?? building.start!.instanceId, at: near2m ? (near2m.split(',').map(Number) as Point) : null }), [here, near2m, building]);
  const router = useMemo(() => routerFrom(building, pois, locate, origin), [building, pois, locate, origin]);
  const navigation = useNavigator(session);
  const trip: Trip | null = useMemo(() => (journey && !journey.arrived ? router.to(journey.to) : null), [journey, router]);
  const leg = ready && journey && !journey.arrived && !journey.tour?.paused ? (trip?.legs[0] ?? null) : null;
  const legWay = leg?.way ?? null;
  nextDoor.current = legWay?.connection.id ?? null;

  // ---- live 3D navigation across rooms -------------------------------------------
  const live = useSyncExternalStore(session.live.subscribe, session.live.getSnapshot);
  useEffect(() => {
    session.live.campus = true;
    session.setLiveOverlay(visitRoot.current);
    return () => {
      session.live.campus = false;
      session.setLiveOverlay(null);
    };
  }, [session]);
  // a leg that ends at a door only leads on: reaching it is not arriving
  session.live.expectDoor = !!legWay;
  // the phone's movement walks through the door: enter as soon as the next door is reached
  useEffect(() => {
    if (live.phase !== 'tracking' || going || !near || !legWay || near.connection.id !== legWay.connection.id) return;
    session.live.suspend(nameOf(near));
    enter(near);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.phase, going, near, legWay]);
  // the next room is on screen and the visitor stands at its door: the phone is there too
  useEffect(() => {
    if (live.phase === 'transition' && ready) session.live.rebase();
  }, [live.phase, ready, session]);
  // another room opened while choosing where to start: start over in it
  useEffect(() => {
    if (live.phase === 'setup' && ready) {
      session.live.resetStart();
      session.live.syncDestination();
    }
  }, [live.phase, ready, here, navigation.destination, session]);
  // the journey ended in a space (or at a place in it): live navigation is done too
  useEffect(() => {
    if (journey?.arrived && live.phase === 'tracking') session.live.arrive(journey.to.name);
  }, [journey?.arrived, live.phase, journey?.to.name, session]);
  const openLive = () => {
    if (!ready) return;
    if (journey && !journey.arrived) void session.live.open();
    else {
      setNotice('Choose where you want to go, then tap AR Directions.');
      setAsking(true);
    }
  };

  // give directions to the next door, or to the destination once in its space
  const legKey = leg ? `${leg.instanceId}/${leg.poiId}/${legWay?.connection.id}/${journey!.to.id}` : '';
  useEffect(() => {
    if (!leg) return;
    if (!leg.poiId) return setJourney((j) => j && { ...j, arrived: true });
    // the way on may be back through the door just used
    if (quiet.current === legWay?.connection.id) quiet.current = null;
    directed.current = leg.poiId;
    session.pois.select(null);
    session.navigator.choose(leg.poiId);
    session.navigator.start();
    // only a new leg starts new directions
  }, [legKey, session]);

  useEffect(() => {
    if (!ready || !journey || journey.arrived || !directed.current) return;
    // read now: the directions may have been given in this same update
    const navigation = session.navigator.get();
    if (navigation.status === 'arrived' && leg && !leg.way) {
      const id = leg.poiId!;
      directed.current = null;
      setJourney({ ...journey, arrived: true });
      session.navigator.stop();
      session.locatePoi(id);
      session.pois.select(null);
    } else if (navigation.destination !== directed.current && !journey.tour?.paused) {
      // the visitor ended the directions, or asked for others
      directed.current = null;
      setJourney(null);
    }
  }, [ready, navigation, journey, leg, session]);

  // the blue line on the floor, for a journey and for a POI's own directions alike
  useEffect(() => session.drawRoute(ready && !overview && navigation.status !== 'idle'), [session, ready, overview, navigation]);

  const stop = useCallback(() => {
    directed.current = null;
    walking.current = null;
    setJourney(null);
    session.navigator.stop();
    session.navigation.stop();
  }, [session]);

  /** Open a place at once, without walking. */
  const visit = (place: Place) => {
    if (going) return;
    stop();
    setOverview(false);
    if (place.instanceId === here && place.poiId) session.locatePoi(place.poiId);
    else void go(place.instanceId, here, arrivalAt(place));
  };
  const begin = (next: Journey, from: Place | null = null) => {
    if (going) return;
    stop();
    setOverview(false);
    setShown(next.to);
    setAsking(false);
    setNotice(null);
    setJourney(next);
    if (from && (from.instanceId !== here || from.poiId)) void go(from.instanceId, here, arrivalAt(from));
  };
  const navigate = (to: Place, from: Place | null = null) => begin({ to, arrived: false, tour: null }, from);
  const startTour = (tour: Tour) => {
    const stops = orderStops(building, pois, locate, origin, tour.stops);
    if (stops.length) begin({ to: stops[0], arrived: false, tour: { name: tour.name, stops, index: 0, paused: false } });
  };
  const nextStop = () => {
    const tour = journey?.tour;
    if (tour && tour.index + 1 < tour.stops.length) begin({ to: tour.stops[tour.index + 1], arrived: false, tour: { ...tour, index: tour.index + 1, paused: false } });
  };
  const pause = () => {
    if (!journey?.tour) return;
    const paused = !journey.tour.paused;
    if (paused) {
      directed.current = null;
      session.navigator.stop();
      session.navigation.stop();
    }
    setJourney({ ...journey, tour: { ...journey.tour, paused } });
  };
  const walkThrough = (way: Way) => {
    quiet.current = null;
    walking.current = way.connection.id;
    untouched.current = true;
    session.pois.select(null);
    walkToDoor(session, poiAt(building, pois, way.here)!.position);
  };
  const walkForMe = () => {
    if (!leg?.poiId) return;
    if (leg.way) walkThrough(leg.way);
    else walkToDoor(session, poiAt(building, pois, { instanceId: leg.instanceId, poiId: leg.poiId })!.position);
  };

  const toFloor = (floorId: string) => {
    const start = startOf(building, floorId);
    if (!start || going) return;
    stop();
    void go(start.instanceId, here, { view: start.view, door: null, connection: null });
  };
  const guide = (id: string) => {
    const place = knowledge.places.find((p) => p.kind === 'space' && p.instanceId === id);
    if (place && id !== here) navigate(place);
  };
  const floor = building.floors.find((f) => f.id === current?.floorId) ?? null;
  /** The map follows what is being pointed out, then the visitor. */
  const mapFloor = !journey && shown ? shown.floor.id : floor?.id;
  const stuck = journey && !journey.arrived && ready
    ? !trip ? `Navigation to ${journey.to.name} is not set up yet: no connection joins it to ${current?.name}.` : navigation.status === 'failed' ? `${navigation.message ?? 'No walkable route was found.'} Walk for me will take you there.` : null
    : null;

  const nameOf = (way: Way) => way.connection.label || instanceOf(building, way.there.instanceId)!.name;
  const floorName = (id: string | null | undefined) => building.floors.find((f) => f.id === instanceOf(building, id)?.floorId)?.name;
  const target = going && instanceOf(building, going.to);
  /** The model of the building covers the scan: at first, on the way to another room, and on request. */
  const model3d = overview || !!going || !here;
  onModel.current = model3d;
  const first = instanceOf(building, building.start!.instanceId)!;
  const chosen = knowledge.places.find((p) => p.kind === 'space' && p.instanceId === picked) ?? null;
  const showWhole = () => {
    setPicked(null);
    setOverview(true);
    if (scene.current && at) {
      scene.current.paused = false;
      scene.current.stand(here!, at.point, at.yaw);
      void scene.current.whole();
    }
  };
  const goIn = (id: string) => {
    entered.current = true;
    if (id === here) return setOverview(false);
    stop();
    void go(id, here, arrivalAt({ instanceId: id, poiId: null }));
  };

  return (
    <div
      ref={visitRoot}
      className="se-visit"
      onKeyDownCapture={() => (untouched.current = false)}
      onWheelCapture={() => (untouched.current = false)}
      onPointerDownCapture={() => (untouched.current = false)}
    >
      <SpaceStage
        session={session}
        onKey={(key) => {
          if (key === 'enter' && near) enter(near);
          else if (!ready) return;
          else if (key === 'r') session.resetCamera();
          else if (key === 'o') session.setMode(snapshot.mode === 'orbit' ? 'look' : 'orbit');
          else if (key === 'm') overview ? setOverview(false) : showWhole();
          else if (key === 'escape') { setOverview(false); setPanel(false); session.pois.select(null); }
        }}
      >
        <header className="ns-brand">
          <strong>REALITY RECONSTRUCTED</strong>
          <a href={draft ? `super-editor.html?project=${encodeURIComponent(building.id)}` : 'models.html'}>← {draft ? 'Editor' : 'Library'}</a>
          <span className="ns-title">{building.name}</span>
          {current && <span>{floorName(here)} · {current.name}</span>}
        </header>

        {ready && !overview && (
          <div className="se-left">
          <section className="se-vmap" aria-label="Building map">
            <header><strong>{current?.name}</strong><button onClick={showWhole}><Icon name="cube" size={14} /> Whole building</button></header>
            {building.floors.length > 1 && (
              <div className="se-vfloors" role="group" aria-label="Floors">
                {building.floors.map((f, n) => (
                  <button key={f.id} aria-label={f.name} aria-pressed={f.id === current?.floorId} disabled={!startOf(building, f.id)} title={`Go to ${f.name}`} onClick={() => f.id !== current?.floorId && toFloor(f.id)}>{building.floors.length > 2 ? n || 'G' : f.name}</button>
                ))}
              </div>
            )}
            <MiniMap building={building} maquette={maquette!} space={space} pois={pois} here={here!} floorId={mapFloor!} at={at} next={legWay} focus={journey?.to ?? shown} line={routeLine(trip, at?.point ?? null, locate)} onPick={guide} />
            {ways.length > 0 && (
              <details>
              <summary>Doors from here ({ways.length})</summary>
              <ul>
                {ways.map((w) => (
                  <li key={w.connection.id}>
                    <button onClick={() => walkThrough(w)} title={`Walk to ${poiAt(building, pois, w.here)!.name}`}>
                      <Icon name={w.connection.type === 'stairs' || w.connection.type === 'elevator' ? 'stairs' : 'door'} />
                      <span>{nameOf(w)}<small>{poiAt(building, pois, w.here)!.name}{floorName(w.there.instanceId) !== floorName(here) ? ` · ${floorName(w.there.instanceId)}` : ''}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
              </details>
            )}
          </section>
          <FloorMap key={here} session={session} />
          </div>
        )}

        {ready && !overview && (
          <div className="cg-right">
            {journey && (
              <JourneyCard
                journey={journey} trip={trip} knowledge={knowledge} floor={floor} stuck={stuck}
                instruction={navigation.status === 'active' && navigation.turn ? `${navigation.turn.text}, ${navigation.metres.toFixed(0)} m` : null}
                atDoor={near && near.connection.id === legWay?.connection.id ? nameOf(near) : null}
                onWalk={walkForMe} onStop={stop} onPause={pause} onNext={nextStop}
              />
            )}
            {asking
              ? <Concierge knowledge={knowledge} router={router} here={here} floor={floor} shown={shown} onClose={() => { setAsking(false); setShown(null); }} onNavigate={navigate} onShow={setShown} onVisit={visit} onStop={stop} onTour={startTour} />
              : <button className="cg-open" onClick={() => setAsking(true)}><Icon name="pin" /> Ask the concierge</button>}
            <button className="cg-open ns-live-open" onClick={openLive}>AR Directions</button>
          </div>
        )}
        <LiveOverlay
          session={session}
          campus={{
            rooms: building.instances.filter((i) => i.visible).map((i) => ({ id: i.id, name: i.name, floor: building.floors.find((f) => f.id === i.floorId)?.name ?? '' })),
            here,
            onRoom: (id) => {
              if (id === here || going) return;
              session.holdLive(true);
              void go(id, here, arrivalAt({ instanceId: id, poiId: null })).finally(() => session.holdLive(false));
            },
            goingTo: journey && !journey.arrived ? journey.to.name : null,
            onChooseDestination: () => setAsking(true),
          }}
        />
        {notice && <div className="ns-notice" role="status"><span>{notice}</span><button aria-label="Dismiss" onClick={() => setNotice(null)}>×</button></div>}

        {near && ready && !overview && (
          <div className="se-enter" role="status">
            <Icon name={near.connection.type === 'stairs' || near.connection.type === 'elevator' ? 'stairs' : 'door'} size={26} />
            <div><strong>{nameOf(near)}</strong><small>{poiAt(building, pois, near.here)?.name} · {floorName(near.there.instanceId)}</small></div>
            <button className="se-primary" onClick={() => enter(near)}>Enter {nameOf(near)}</button>
          </div>
        )}

        {ready && !overview && <PoiCard session={session} onEdit={() => {}} />}
        {ready && !overview && !(journey && navigation.status !== 'active') && <NavigationBanner session={session} />}
        {ready && panel && snapshot.info && <InfoPanel session={session} info={snapshot.info} />}
        {!overview && (
          <ViewerToolbar
            ready={ready}
            viewOnly
            mode={snapshot.mode}
            panel={panel ? 'info' : null}
            fullscreen={!!document.fullscreenElement}
            onMode={(m) => session.setMode(m)}
            onReset={() => session.resetCamera()}
            onPanel={() => setPanel((v) => !v)}
            onFullscreen={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}
          />
        )}
      </SpaceStage>

      <div className="se-app se-vover" data-on={model3d || undefined} aria-hidden={!model3d}>
        <Building3D
          building={building} space={space} pois={pois} measured={spaces.size} maquette={maquette} control={scene}
          focusFloor={target?.floorId ?? null} quiet={!!going} paused={!model3d} covered={!going && innerWidth > 900 ? Math.min(0.34, 440 / innerWidth) : 0} below={!going && innerWidth <= 900 ? 0.36 : 0}
          selected={going?.to ?? picked ?? (here ? (journey?.to.instanceId ?? here) : null)} onSelect={(id) => !going && setPicked(id)} onOpen={(id) => !going && goIn(id)}
          visitor={current && at && !going ? { floorId: current.floorId, at: at.point, yaw: at.yaw } : null}
        />
        {!going && model3d && maquette && (
          <section className="se-hello" aria-label="Visit">
            {chosen ? (
              <>
                <small>{chosen.floor.name}{picked === here ? ' · You are here' : ''}</small>
                <h1>{chosen.name}</h1>
                {chosen.description && <p>{chosen.description}</p>}
                <p>{inRoom(knowledge.places, chosen)}</p>
                <div>
                  <button className="se-primary" onClick={() => goIn(chosen.instanceId)}>{picked === here ? 'Back inside' : 'Go inside'}</button>
                  {here && picked !== here && <button onClick={() => navigate(chosen)}>Guide me there</button>}
                  <button onClick={() => setPicked(null)}>Close</button>
                </div>
              </>
            ) : (
              <>
                <small>{(maquette.shell?.levels ?? building.floors).length} floor{(maquette.shell?.levels ?? building.floors).length === 1 ? '' : 's'} · {maquette.rooms.length} spaces to walk through</small>
                <h1>{building.name}</h1>
                {building.description && <p>{building.description}</p>}
                <p className="se-tip">{here ? 'You are the blue dot. ' : ''}{maquette.shell ? 'Drag to turn it. Click the building to open it up, then click a room to go there.' : 'Drag to turn the building. Click a room to go there.'}</p>
                <div>
                  {here ? <button className="se-primary" onClick={() => setOverview(false)}>Back inside</button> : <button className="se-primary" onClick={() => goIn(first.id)}>Start at {first.name}</button>}
                  {!here && <a href={draft ? `super-editor.html?project=${encodeURIComponent(building.id)}` : 'models.html'}>{draft ? 'Editor' : 'Library'}</a>}
                </div>
              </>
            )}
          </section>
        )}
        {target && (
          <div className="se-arriving" role="status">
            <small>{going.from && going.from !== going.to ? `${instanceOf(building, going.from)?.name} →` : 'Going to'}</small>
            <strong>{target.name}</strong>
            <span>{floorName(going.to)}</span>
            {going.error ? (
              <>
                <p className="se-bad" role="alert">{going.error}</p>
                <button className="se-primary" onClick={() => {
                  const back = going.from;
                  void go(back ?? going.to, null, { view: !back || back === building.start?.instanceId ? (building.start?.view ?? null) : null, door: null, connection: null });
                }}>{going.from ? 'Go back' : 'Try again'}</button>
              </>
            ) : (
              <div className="ns-bar"><div style={{ width: `${here === going.to ? 100 : Math.max(4, snapshot.status === 'loading' ? 60 + snapshot.progress * 0.4 : going.progress * 0.6)}%` }} /></div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** What can be found in a room, from its POIs. */
function inRoom(places: Place[], room: Place): string {
  const names = places.filter((p) => p.kind === 'poi' && p.instanceId === room.instanceId && !p.restricted).map((p) => p.name);
  return names.length ? `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.` : '';
}

/** The journey on the plan, one line per space: from where it is entered to where it is left. */
function routeLine(trip: Trip | null, at: Point | null, locate: (instanceId: string, poiId: string) => Point | null): { instanceId: string; points: Point[] }[] {
  if (!trip) return [];
  return trip.legs.flatMap((leg, i) => {
    const entered = trip.legs[i - 1]?.way?.there;
    const from = i ? entered && locate(entered.instanceId, entered.poiId) : at;
    const to = leg.poiId ? locate(leg.instanceId, leg.poiId) : null;
    const vertical = leg.way && ['elevator', 'stairs'].includes(leg.way.connection.type);
    const after = leg.way && !vertical ? locate(leg.way.there.instanceId, leg.way.there.poiId) : null;
    const points = [from, to, after].filter((p): p is Point => !!p);
    return points.length > 1 ? [{ instanceId: leg.instanceId, points }] : [];
  });
}

/** One floor of the building, placed exactly as in the editor, with the visitor on it. */
function MiniMap({ building, maquette, space, pois, here, floorId, at, next, focus, line, onPick }: {
  building: Building;
  maquette: Maquette;
  space(modelId: string): Space;
  pois(modelId: string): PoiRecord[];
  here: string;
  at: { point: Point; yaw: number } | null;
  next: Way | null;
  floorId: string;
  /** The place being shown or walked to. */
  focus: Place | null;
  line: { instanceId: string; points: Point[] }[];
  onPick(id: string): void;
}) {
  const onFloor = (id: string) => instanceOf(building, id)?.floorId === floorId;
  const list = maquette.rooms.filter((r) => r.floorId === floorId);
  const p = list.flatMap((r) => r.poly);
  const shape = (points: Point[]) => `M${points.map((v) => `${v[0].toFixed(2)} ${v[1].toFixed(2)}`).join('L')}Z`;
  const x0 = Math.min(...p.map((v) => v[0])), x1 = Math.max(...p.map((v) => v[0]));
  const y0 = Math.min(...p.map((v) => v[1])), y1 = Math.max(...p.map((v) => v[1]));
  const span = Math.max(x1 - x0, y1 - y0);
  const pad = span * 0.05;
  const dot = span * 0.022;
  return (
    <svg viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`} role="img" aria-label="Map of this floor">
      {maquette.paths.filter((w) => w.floorId === floorId).map((w, n) => <polyline key={n} className="se-vpath" points={w.points.map((v) => v.join(' ')).join(' ')} />)}
      {list.map((r) => {
        const name = instanceOf(building, r.instanceId)!.name;
        return (
          <g key={r.instanceId} className="se-vroom" data-here={r.instanceId === here || undefined} data-focus={focus?.instanceId === r.instanceId || undefined} onClick={() => onPick(r.instanceId)}>
            <title>{r.instanceId === here ? `${name} (you are here)` : `Guide me to ${name}`}</title>
            <path d={shape(r.poly)} style={{ fill: r.color }} />
            <path className="se-vitems" d={r.items.map(shape).join('')} />
          </g>
        );
      })}
      {building.connections.flatMap((c) => [c.from, c.to].map((end) => {
        const i = instanceOf(building, end.instanceId);
        const poi = poiAt(building, pois, end);
        if (!i || !poi || !i.visible || i.floorId !== floorId) return null;
        const [x, y] = poiOnPlan(i, space(i.modelId), poi);
        return <circle key={c.id + end.instanceId} cx={x} cy={y} r={dot * 0.7} className="se-vdoor" data-next={(next?.connection.id === c.id && end.instanceId === here) || undefined} />;
      }))}
      {line.filter((l) => onFloor(l.instanceId)).map((l, n) => <polyline key={n} className="se-vroute" points={l.points.map((p) => p.join(' ')).join(' ')} />)}
      {focus?.poiId && onFloor(focus.instanceId) && (() => {
        const i = instanceOf(building, focus.instanceId)!;
        const poi = poiAt(building, pois, { instanceId: i.id, poiId: focus.poiId! });
        if (!poi) return null;
        const [x, y] = poiOnPlan(i, space(i.modelId), poi);
        return <circle className="se-vpin" cx={x} cy={y} r={dot * 1.1} />;
      })()}
      {at && onFloor(here) && (
        <g transform={`translate(${at.point[0]} ${at.point[1]}) rotate(${-at.yaw})`} className="se-vme">
          <path d={`M0 0L${-dot * 2.2} ${-dot * 4}H${dot * 2.2}Z`} />
          <circle r={dot} />
        </g>
      )}
    </svg>
  );
}

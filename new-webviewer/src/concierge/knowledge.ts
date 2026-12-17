/**
 * What is known about a building, gathered from its saved configuration and the POIs made in
 * the Model Editor. Everything the concierge says comes from these records.
 */
import { instanceOf, poiAt, type Building, type Floor, type Pois } from '../building/model';

/** Everyday words for kinds of places. They widen a search; they never add a place. */
export const CONCEPTS: { id: string; label: string; words: string[]; /** Found in names of this kind, but too particular to search for it by. */ signs?: string[] }[] = [
  { id: 'reception', label: 'Reception', words: ['reception', 'front desk', 'help desk', 'information desk', 'welcome desk', 'front office', 'enquiry', 'inquiry', 'receptionist'] },
  { id: 'auditorium', label: 'Auditoriums', words: ['auditorium', 'audi', 'theatre', 'theater'] },
  { id: 'seminar', label: 'Seminar rooms', words: ['seminar', 'lecture'] },
  { id: 'rest', label: 'Resting areas', words: ['rest', 'resting', 'relax', 'lounge', 'living room', 'sit', 'chill', 'unwind', 'nap', 'sofa', 'couch', 'break room', 'tired'] },
  { id: 'washroom', label: 'Washrooms', words: ['washroom', 'toilet', 'restroom', 'rest room', 'bathroom', 'loo', 'lavatory', 'wc', 'pee'], signs: ['gents', 'ladies'] },
  { id: 'gents', label: 'Washrooms', words: ['gents', 'gens', 'men', 'male', 'gentlemen', 'boys'] },
  { id: 'ladies', label: 'Washrooms', words: ['ladies', 'lady', 'women', 'female', 'girls'] },
  { id: 'class', label: 'Classrooms', words: ['classroom', 'class room', 'class'] },
  { id: 'meeting', label: 'Meeting rooms', words: ['meeting', 'conference', 'board room'] },
  { id: 'office', label: 'Offices', words: ['office'] },
  { id: 'lab', label: 'Labs', words: ['lab', 'laboratory'], signs: ['robotics', 'drone', 'workshop'] },
  { id: 'food', label: 'Food and drink', words: ['vending', 'snack', 'food', 'drink', 'eat', 'hungry', 'thirsty', 'cafeteria', 'canteen', 'cafe', 'coffee', 'water', 'lunch'] },
  { id: 'vertical', label: 'Lifts and stairs', words: ['lift', 'elevator', 'stairs', 'staircase', 'escalator'] },
  { id: 'seating', label: 'Stage and seating', words: ['stage', 'seating', 'seat', 'podium'] },
  { id: 'exit', label: 'Entrances and exits', words: ['exit', 'entrance', 'entry', 'way out', 'emergency', 'gate', 'leave', 'entered'] },
  { id: 'access', label: 'Accessible facilities', words: ['pwd', 'disabled', 'wheelchair', 'accessible', 'handicapped'] },
  { id: 'lobby', label: 'Lobbies', words: ['lobby', 'foyer', 'atrium'] },
];
export const OTHER = 'Other places';

export interface Place {
  /** Stable: made of the building's own ids. */
  id: string;
  kind: 'space' | 'poi';
  name: string;
  floor: Floor;
  level: number;
  instanceId: string;
  poiId: string | null;
  /** The space it is in (its own name, for a space). */
  space: string;
  category: string;
  description: string;
  /** Other names: configured ones, and what a door leading here is called. */
  aliases: string[];
  /** Its own name says visitors may not use it. */
  restricted: boolean;
}

export interface Knowledge {
  building: Building;
  pois: Pois;
  places: Place[];
}

export const normal = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** "washrooms" and "washroom" are one word here. */
export const stem = (word: string) => (word.length > 3 && /[^su]s$/.test(word) ? word.slice(0, -1) : word);
export const words = (text: string) => normal(text).split(' ').filter(Boolean).map(stem);

const hasPhrase = (list: string[], phrase: string[]) => list.some((_, i) => phrase.every((w, k) => list[i + k] === w));
const CONCEPT_WORDS = CONCEPTS.map((c) => ({ id: c.id, phrases: c.words.map(words), signs: (c.signs ?? []).map(words) }));
/** @param naming the text is the name of a place, not a question */
export const conceptsIn = (text: string, naming = false): Set<string> => {
  const list = words(text);
  return new Set(CONCEPT_WORDS.filter((c) => c.phrases.some((p) => hasPhrase(list, p)) || (naming && c.signs.some((p) => hasPhrase(list, p)))).map((c) => c.id));
};

export const isRestricted = (p: { name: string; description?: string }) => /\b(restricted|no entry|no entrance|staff only|authori[sz]ed)\b/i.test(`${p.name} ${p.description ?? ''}`);

/** The category saved with a location, else the kind of place its own name says it is. */
function categoryOf(name: string, configured: string): string {
  if (configured && !/^(other|scan)$/i.test(configured.trim())) return configured.trim();
  const found = conceptsIn(name, true);
  // the door to a lab is a door
  if (found.has('exit')) return CONCEPTS.find((c) => c.id === 'exit')!.label;
  return CONCEPTS.find((c) => found.has(c.id))?.label ?? OTHER;
}

/** A name made only of words like "Entrance 2" says nothing about what is behind the door. */
const isGeneric = (name: string) => words(name).every((w) => /^(main|entrance|entry|exit|door|gate|emergency|e?\d+|[a-z])$/.test(w));

export function buildKnowledge(building: Building, pois: Pois): Knowledge {
  const places: Place[] = [];
  const shown = building.instances.filter((i) => i.visible);
  // "Resting Room" on a door to the living room is another name for the living room
  const doorNames = new Map<string, string[]>();
  const doors = new Set<string>();
  for (const c of building.connections) {
    const poi = poiAt(building, pois, c.from);
    const to = instanceOf(building, c.to.instanceId);
    if (!poi || !to || c.type === 'stairs' || c.type === 'elevator' || isGeneric(poi.name)) continue;
    doors.add(`${c.from.instanceId}/${c.from.poiId}`);
    doorNames.set(to.id, [...(doorNames.get(to.id) ?? []), poi.name]);
  }
  for (const i of shown) {
    const level = building.floors.findIndex((f) => f.id === i.floorId);
    const floor = building.floors[level];
    const aliases = [...new Set([...(i.aliases ?? []), ...(doorNames.get(i.id) ?? [])])].filter((a) => normal(a) !== normal(i.name));
    const named = conceptsIn([i.name, ...aliases].join(' . '), true);
    const category = CONCEPTS.find((c) => conceptsIn(i.name, true).has(c.id)) ?? CONCEPTS.find((c) => named.has(c.id));
    places.push({ id: `space:${i.id}`, kind: 'space', name: i.name, floor, level, instanceId: i.id, poiId: null, space: i.name, category: category?.label ?? OTHER, description: i.description ?? '', aliases, restricted: isRestricted(i) });
    for (const p of pois(i.modelId)) {
      // the door to a space is not a second place with the same name
      if (doors.has(`${i.id}/${p.id}`)) continue;
      places.push({
        id: `poi:${i.id}/${p.id}`, kind: 'poi', name: p.name, floor, level, instanceId: i.id, poiId: p.id, space: i.name, category: categoryOf(p.name, p.category),
        description: p.description ?? '', aliases: building.poiAliases?.[`${i.id}/${p.id}`] ?? [], restricted: isRestricted(p),
      });
    }
  }
  return { building, pois, places };
}

/** Actual places grouped for the Discover list: floors from the bottom up, then categories. */
export function discover(k: Knowledge): { floor: Floor; groups: { category: string; places: Place[] }[] }[] {
  const order = [...CONCEPTS.map((c) => c.label)];
  return k.building.floors.map((floor) => {
    const here = k.places.filter((p) => p.floor.id === floor.id);
    const spaces = here.filter((p) => p.kind === 'space');
    const rest = here.filter((p) => p.kind === 'poi');
    const names = [...new Set(rest.map((p) => p.category))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    return { floor, groups: [...(spaces.length ? [{ category: 'Spaces', places: spaces }] : []), ...names.map((category) => ({ category, places: rest.filter((p) => p.category === category) }))] };
  });
}

const slug = (text: string) => normal(text).replace(/ /g, '-');

/** A link's ?start=…: an id, or the name of a space or POI written with dashes. */
export function findStart(k: Knowledge, start: string): Place | null {
  const wanted = slug(start);
  const by = (test: (p: Place) => boolean) => k.places.find((p) => p.kind === 'space' && test(p)) ?? k.places.find(test);
  return by((p) => p.instanceId === start && !p.poiId) ?? by((p) => p.poiId === start || `${p.instanceId}/${p.poiId}` === start) ?? (wanted ? (by((p) => slug(p.name) === wanted) ?? by((p) => p.aliases.some((a) => slug(a) === wanted)) ?? null) : null);
}

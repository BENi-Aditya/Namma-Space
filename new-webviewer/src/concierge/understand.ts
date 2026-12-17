/**
 * From a visitor's words to an answer. `understand` turns a question into a structured
 * request, `search` finds matching records, and `answer` says only what those records hold.
 * It runs in the page, so it needs no account or service and works on the public site.
 */
import type { Floor } from '../building/model';
import { CONCEPTS, conceptsIn, discover, normal, stem, words, type Knowledge, type Place } from './knowledge';
import type { Router } from './route';

export type Intent = 'navigate' | 'locate' | 'list' | 'unknown_fact' | 'here' | 'tour' | 'stop' | 'greeting' | 'help';

export interface Request {
  intent: Intent;
  /** What is being looked for, without the words around it. */
  subject: string;
  floor: Floor | null;
  /** "from the reception": another place to start. */
  from: string | null;
  nearest: boolean;
  /** What was asked that a building configuration does not hold, e.g. "capacity". */
  fact: string | null;
}

const FILLER = new Set(
  ('a an the is are was am be been do does did can could would will shall should may might i me my we us our you your it its this that these those there here of for to in at on by with and or not ' +
    'where what which who when how why whats wheres hey hi hello ok okay please thanks thank show tell find search look looking see locate located location situated take bring guide lead walk navigate navigation direct direction directions way route reach get go going come head want need like let lets know have has ' +
    'any some all every everything anything something somewhere anywhere place places spot area areas space spaces facility facilities room rooms building campus college available exist exists near nearest nearby closest close next around about visit point points interest s m re ve ll d list give help called named find').split(' ').map(stem),
);
/** Filler, unless it is all there is. */
const WEAK = new Set(['room', 'area', 'space', 'facility']);

const ORDINAL: Record<string, number> = { ground: 0, first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5 };

const FACTS: [RegExp, string][] = [
  [/\b(biggest|largest|smallest|capacity|how (big|large|many)|size|square (feet|meters|metres))\b/, 'size or capacity'],
  [/\b(open(ing)?|clos(e|ing)|hours|timings?|schedule|when (does|is|do))\b/, 'opening times'],
  [/\b(how (far|long)|distance|minutes)\b/, 'verified distances'],
  [/\b(price|cost|fee|ticket|phone|number|email|contact|wifi|password|who (is|works))\b/, 'that detail'],
];

function floorIn(text: string, k: Knowledge, here: Floor | null): { floor: Floor | null; rest: string } {
  const floors = k.building.floors;
  for (const f of floors) {
    const name = normal(f.name);
    if (name && ` ${text} `.includes(` ${name} `)) return { floor: f, rest: ` ${text} `.replace(` ${name} `, ' ').trim() };
  }
  const named = text.match(/\b(ground|first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|top)\s+(floor|level|storey)\b|\b(floor|level)\s+(\d+)\b/);
  if (named) {
    const level = named[4] ? Number(named[4]) : named[1] === 'top' ? floors.length - 1 : ORDINAL[named[1]];
    return { floor: floors[level] ?? ({ id: '', name: named[0], height: 0 } as Floor), rest: text.replace(named[0], ' ').trim() };
  }
  const way = text.match(/\b(upstairs|downstairs)\b/);
  if (way && here) {
    const floor = floors[floors.findIndex((f) => f.id === here.id) + (way[1] === 'upstairs' ? 1 : -1)];
    if (floor) return { floor, rest: text.replace(way[1], ' ').trim() };
  }
  return { floor: null, rest: text };
}

const subjectOf = (text: string) => {
  const list = normal(text).split(' ').filter(Boolean);
  const strong = list.filter((w) => !FILLER.has(stem(w)));
  // "a room to rest" is about resting; "room 5" keeps its number because numbers are never filler
  return strong.length ? list.filter((w) => !FILLER.has(stem(w)) || WEAK.has(stem(w))).join(' ') : '';
};

export function understand(question: string, k: Knowledge, here: Floor | null): Request {
  const text = normal(question);
  const base: Request = { intent: 'help', subject: '', floor: null, from: null, nearest: /\b(nearest|closest|nearby|near me|close by)\b/.test(text), fact: null };
  if (!text) return base;
  if (/^(stop|cancel|end|quit)( the)?( navigation| navigating| tour| route| directions)?$/.test(text)) return { ...base, intent: 'stop' };
  if (/\bwhere am i\b|\bmy (current )?location\b/.test(text)) return { ...base, intent: 'here' };
  const { floor, rest } = floorIn(text, k, here);
  if (/\btour\b/.test(text)) return { ...base, intent: 'tour', floor, subject: subjectOf(rest.replace(/\b(guided|complete|full|campus|tour)\b/g, ' ')) };

  const route = rest.match(/\bfrom (?:the )?(.+?) to (?:the )?(.+)$/) ?? null;
  const reverse = route ? null : rest.match(/^(.*?\bto (?:the )?.+?) from (?:the )?(.+)$/);
  const from = route ? route[1] : reverse ? reverse[2] : null;
  const target = route ? route[2] : reverse ? reverse[1] : rest;
  const subject = subjectOf(target);
  const fact = FACTS.find(([r]) => r.test(rest))?.[1] ?? null;
  const request = { ...base, subject, floor, from: from && subjectOf(from) ? subjectOf(from) : null };
  if (fact) return { ...request, intent: 'unknown_fact', fact, subject: subjectOf(FACTS.reduce((t, [r]) => t.replace(new RegExp(r.source, 'g'), ' '), target)) };
  if (!subject) {
    if (floor || /\b(what|which|everything|all|list|facilit|space|place|available|discover|show)/.test(text)) return { ...request, intent: 'list' };
    return { ...base, intent: /\b(hi|hey|hello|thanks|thank)\b/.test(text) ? 'greeting' : 'help' };
  }
  const moving = /\b(take|bring|guide|lead|navigate|direct|walk) (me|us)\b|\bhow (do|can|would|to)\b.*\b(get|reach|go|find)\b|\bdirections?\b|\b(way|route) to\b|\b(go|navigate|head) to\b|^to\b/.test(text);
  return { ...request, intent: moving || request.from ? 'navigate' : 'locate' };
}

/** One typing slip in a longer word, two in a long one. */
function alike(a: string, b: string): boolean {
  if (a === b) return true;
  const n = Math.min(a.length, b.length);
  if (n >= 4 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 3) return true;
  const allowed = n >= 8 ? 2 : n >= 5 ? 1 : 0;
  if (!allowed || Math.abs(a.length - b.length) > allowed) return false;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  let before: number[] = [];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // two letters swapped is one slip
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    [before, row] = [row, next];
  }
  return row[b.length] <= allowed;
}

export interface Match {
  place: Place;
  score: number;
  /** Every word asked for was found; otherwise it is only related. */
  full: boolean;
}

export function search(k: Knowledge, subject: string, floor: Floor | null = null): Match[] {
  const asked = words(subject).filter((w) => !WEAK.has(w));
  if (!asked.length) return [];
  const phrase = words(subject).join(' ');
  // a mistyped "washrom" should still mean washrooms
  const spelled = asked.map((w) => CONCEPTS.flatMap((c) => c.words.flatMap(words)).find((x) => x.length > 4 && alike(w, x)) ?? w);
  const wanted = new Set([...conceptsIn(subject), ...conceptsIn(spelled.join(' '))]);
  const conceptOf = (w: string) => CONCEPTS.filter((c) => wanted.has(c.id) && c.words.some((x) => words(x).some((y) => y === w || (w.length > 4 && alike(w, y))))).map((c) => c.id);
  const out: Match[] = [];
  for (const place of k.places) {
    if (floor && place.floor.id !== floor.id) continue;
    const names = [place.name, ...place.aliases];
    const own = names.map(words);
    const kinds = conceptsIn([...names, place.category].join(' . '), true);
    const described = words(place.description);
    const said = conceptsIn(place.description, true);
    let score = 0;
    let found = 0;
    for (const w of asked) {
      const exact = own.some((list) => list.includes(w));
      const typo = !exact && own.some((list) => list.some((x) => alike(w, x)));
      const kind = conceptOf(w).some((c) => kinds.has(c));
      const told = described.includes(w) || conceptOf(w).some((c) => said.has(c));
      const points = exact ? 20 : typo ? 15 : kind ? 14 : told ? 8 : 0;
      if (points) found++;
      score += points;
    }
    if (!score) continue;
    if (own.some((list) => list.join(' ') === phrase)) score += 60;
    else if (own.some((list) => (list.length > 1 && ` ${phrase} `.includes(` ${list.join(' ')} `)) || ` ${list.join(' ')} `.includes(` ${phrase} `))) score += 30;
    if (place.kind === 'space') score += 6;
    if (place.restricted) score -= 12;
    out.push({ place, score, full: found === asked.length });
  }
  out.sort((a, b) => Number(b.full) - Number(a.full) || b.score - a.score);
  const top = out[0];
  return top ? out.filter((m) => m.full === top.full && m.score >= top.score * 0.55) : [];
}

export interface Answer {
  request: Request;
  text: string;
  places: Place[];
  /** The one place meant, when there is no doubt. */
  pick: Place | null;
  /** Start from here instead of where the visitor is. */
  from: Place | null;
}

const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const onFloor = (p: Place) => (p.kind === 'space' ? `on ${p.floor.name}` : `in ${p.space}, on ${p.floor.name}`);
const called = (p: Place) => (p.kind === 'space' ? `The ${p.name.replace(/^the /i, '')}` : `“${p.name}”`);

export function answer(question: string, k: Knowledge, router: Router, here: { instanceId: string; floor: Floor } | null): Answer {
  const request = understand(question, k, here?.floor ?? null);
  const say = (text: string, places: Place[] = [], pick: Place | null = null, from: Place | null = null): Answer => ({ request, text, places, pick, from });
  const spaces = k.places.filter((p) => p.kind === 'space');
  const { floor, subject } = request;

  if (floor && !floor.id) return say(`This building has no ${floor.name}. It has ${list(k.building.floors.map((f) => f.name))}.`);
  if (request.intent === 'stop' || request.intent === 'tour') return say('');
  if (request.intent === 'greeting') return say('Hello! Ask me where something is, or tell me where you would like to go.');
  if (request.intent === 'help') return say('Ask for a place, such as “Where is the reception?”, or a floor, such as “What is on the ground floor?”.');
  if (request.intent === 'here') {
    const at = spaces.find((p) => p.instanceId === here?.instanceId);
    return at ? say(`You are in ${at.name}, on ${at.floor.name}.`, [at]) : say('I do not know where you are yet. Choose a starting place.');
  }
  if (request.intent === 'list') {
    if (!floor) return say(`This building has ${spaces.length} spaces on ${k.building.floors.length} floor${k.building.floors.length === 1 ? '' : 's'}.`, spaces);
    const group = discover(k).find((g) => g.floor.id === floor.id);
    const all = group?.groups.flatMap((g) => g.places) ?? [];
    const here = all.filter((p) => p.kind === 'space');
    if (!all.length) return say(`Nothing has been set up on ${floor.name} yet.`);
    const inside = all.length - here.length;
    return say(`${floor.name} has ${list(here.map((p) => p.name))}${inside ? `, with ${inside} marked place${inside === 1 ? '' : 's'} inside` : ''}.`, all);
  }

  let found = subject ? search(k, subject, floor) : [];
  if (request.intent === 'unknown_fact') {
    return say(`The building’s information does not include ${request.fact}, so I can’t say.${found.length ? ' Here is what I do have.' : ''}`, found.map((m) => m.place).slice(0, 4));
  }
  if (!found.length && floor) {
    const elsewhere = search(k, subject).filter((m) => m.full);
    if (elsewhere.length) return say(`There is none on ${floor.name}, but I found this ${onFloor(elsewhere[0].place)}.`, elsewhere.map((m) => m.place).slice(0, 5));
  }
  if (!found.length) return say(`I can’t find “${subject}” in this building. These are the spaces it has.`, spaces);
  if (!found[0].full) return say(`I can’t find “${subject}” in this building. These are the closest matches.`, found.map((m) => m.place).slice(0, 5));

  const cost = (p: Place) => (here?.instanceId === p.instanceId && !p.poiId ? 0 : (router.to(p)?.cost ?? Infinity));
  const from = request.from ? (search(k, request.from).find((m) => m.full)?.place ?? null) : null;
  if (request.from && !from) return say(`I can’t find “${request.from}” to start from. I can guide you from where you are.`, found.map((m) => m.place).slice(0, 4));
  if (request.nearest) {
    found = [...found].filter((m) => !m.place.restricted).sort((a, b) => cost(a.place) - cost(b.place));
    const reached = found.filter((m) => cost(m.place) < Infinity);
    if (reached.length) {
      const [first] = reached;
      return say(`The nearest is ${called(first.place).replace(/^The/, 'the')}, ${onFloor(first.place)}.`, reached.map((m) => m.place).slice(0, 4), first.place, from);
    }
  }
  const [best, second] = found;
  const clear = !second || best.score >= second.score + 12 || found.every((m) => m.place.instanceId === best.place.instanceId && best.place.kind === 'space');
  const places = found.map((m) => m.place).slice(0, 8);
  if (!clear) {
    return say(`I found ${places.length} matches. Which one would you like?`, places, null, from);
  }
  const p = best.place;
  // found by what a door calls it: say so, as the visitor will see the other name
  const sought = words(subject).filter((w) => !WEAK.has(w));
  const ideas = conceptsIn(subject);
  const alias = sought.some((w) => words(p.name).includes(w)) ? undefined : p.aliases.find((a) => words(a).some((w) => sought.includes(w)) || [...conceptsIn(a)].some((c) => ideas.has(c)));
  const name = alias ? `${called(p)} (also called ${alias})` : called(p);
  if (p.restricted) return say(`${name} is ${onFloor(p)}, but its name says it is restricted, so I won’t guide you there.`, [p], p);
  if (here?.instanceId === p.instanceId && p.kind === 'space' && !from) return say(`You are already there: ${name} is ${onFloor(p)}.`, [p], p);
  if (!from && !router.to(p)) return say(`${name} is ${onFloor(p)}. Navigation there is not set up yet: no connection joins it to where you are.`, places, p);
  return say(`${name} is ${onFloor(p)}. ${request.intent === 'navigate' ? 'I can take you there.' : 'Would you like me to take you there?'}`, places, p, from);
}

/** Questions this building can really answer. */
export function suggestions(k: Knowledge): string[] {
  const spaces = k.places.filter((p) => p.kind === 'space');
  const has = (category: string) => k.places.some((p) => p.category === category && !p.restricted);
  const named = (p: Place) => p.name.replace(/^the /i, '');
  const out: string[] = [];
  const last = [...spaces].sort((a, b) => b.level - a.level)[0];
  if (last) out.push(`Take me to the ${named(last)}`);
  if (has('Resting areas') || spaces.some((p) => conceptsIn(p.aliases.join(' . ')).has('rest'))) out.push('Where can I rest?');
  if (has('Washrooms')) out.push('Nearest washroom');
  const other = spaces.find((p) => p !== last && p.category === 'Auditoriums');
  if (other) out.push(`How do I reach the ${named(other)}?`);
  for (const f of k.building.floors.slice(0, 2)) if (k.places.some((p) => p.floor.id === f.id)) out.push(`What is on ${f.name}?`);
  return out.slice(0, 6);
}

export interface Tour {
  id: string;
  name: string;
  stops: Place[];
}

/** Tours of places that exist, are open to visitors and can be reached. */
export function tours(k: Knowledge, router: Router, here: string | null): Tour[] {
  const open = k.places.filter((p) => !p.restricted && ((p.kind === 'space' && p.instanceId === here) || router.to(p)));
  const spaces = open.filter((p) => p.kind === 'space');
  const out: Tour[] = [];
  const add = (id: string, name: string, stops: Place[], least = 2) => stops.length >= least && out.push({ id, name, stops });
  add('campus', 'Complete campus tour', spaces);
  add('halls', 'Auditorium tour', spaces.filter((p) => ['Auditoriums', 'Seminar rooms'].includes(p.category)));
  add('facilities', 'Facilities tour', open.filter((p) => p.kind === 'poi' && ['Washrooms', 'Lifts and stairs', 'Food and drink'].includes(p.category)));
  if (k.building.floors.length > 1) {
    for (const f of k.building.floors) {
      const on = spaces.filter((p) => p.floor.id === f.id);
      // a floor with one room is shown by what is marked inside it
      add(`floor:${f.id}`, `${f.name} tour`, on.length > 1 ? on : [...on, ...open.filter((p) => p.kind === 'poi' && p.floor.id === f.id && p.category !== 'Entrances and exits').slice(0, 5)]);
    }
  }
  return out;
}

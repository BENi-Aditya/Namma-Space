import { describe, expect, it } from 'vitest';
import type { Building, Point } from '../src/building/model';
import { buildKnowledge, discover, findStart } from '../src/concierge/knowledge';
import { describe as inWords, orderStops, routerFrom, type Origin } from '../src/concierge/route';
import { answer, suggestions, tours, understand } from '../src/concierge/understand';
import type { PoiRecord } from '../src/pois/model';

const poi = (id: string, name: string, description = '') => ({ id, name, description, category: 'Other', position: { x: 0, y: 0, z: 0 } }) as PoiRecord;
const space = (id: string, name: string, floorId: string, x = 0) => ({ id, modelId: id, name, floorId, x, y: 0, rotation: 0, scale: 1, visible: true, locked: false, footprint: null });
const link = (id: string, a: string, b: string, type = 'door') => {
  const end = (s: string) => ({ instanceId: s.split('/')[0], poiId: s.split('/')[1] });
  return { id, type, from: end(a), to: end(b), twoWay: true, label: '', reach: 2.5 };
};
/** The shape of the real college, including its own spellings. */
const college = {
  version: 1, id: 'c', name: 'College', description: '', rev: 1, start: { instanceId: 'reception', view: null },
  floors: [{ id: 'g', name: 'Ground Floor', height: 4 }, { id: 'f', name: 'First Floor', height: 4 }],
  instances: [space('reception', 'Reception', 'g'), space('auditorium', 'Auditorium', 'g'), space('lobby', 'Lobby', 'g'), space('lab', 'Scaler Innovation Lab', 'g'), space('living', 'Living Room', 'g'), space('seminar', 'Seminar Hall', 'f')],
  connections: [link('1', 'reception/aud', 'auditorium/view'), link('2', 'reception/lob', 'lobby/exit'), link('3', 'reception/lab', 'lab/in'), link('4', 'reception/rest', 'living/in'), link('5', 'reception/lift', 'seminar/e1', 'elevator')],
} as unknown as Building;
const POIS: Record<string, PoiRecord[]> = {
  reception: [poi('aud', 'Auditorium'), poi('lob', 'Lobby 1'), poi('lab', 'Scaler Innovation Lab'), poi('rest', 'Resting Room'), poi('lift', 'Lift Area'), poi('desk', 'Reception'), poi('pwd', 'PWD Washrooms'), poi('ladies', 'Ladies Washrooms'), poi('gents', 'Gens Washrooms'), poi('a2', 'Audi entrance 2, Restricted')],
  auditorium: [poi('view', 'Stage view'), poi('stage', 'Stage')],
  lobby: [poi('exit', 'Emergency exit'), poi('vend', 'Gredo Vending Machine'), poi('l2', 'Lift Area 2')],
  lab: [poi('in', 'Scaler Innovation Lab (Entrance)'), poi('m1', 'Meeting room 1'), poi('robot', 'Robotics Lab 01'), poi('drone', 'Drone Lab 02'), poi('l5', 'Lab 5')],
  living: [poi('in', 'Entrance')],
  seminar: [poi('e1', 'Entrance E1'), poi('back', 'Back Row Seating')],
};
const pois = (id: string) => POIS[id] ?? [];
const AT: Record<string, Point> = { 'reception/pwd': [30, 0], 'reception/ladies': [2, 0], 'reception/gents': [9, 0] };
const locate = (i: string, p: string): Point => AT[`${i}/${p}`] ?? [5, 5];
const k = buildKnowledge(college, pois);
const start: Origin = { instanceId: 'reception', at: [0, 0] };
const router = routerFrom(college, pois, locate, start);
const ground = college.floors[0];
const ask = (q: string, b = k, r = router) => answer(q, b, r, { instanceId: 'reception', floor: ground });
const picked = (q: string) => ask(q).pick?.name ?? ask(q).places.map((p) => p.name).join('|');

describe('understanding questions', () => {
  it.each([
    ['Where is the seminar hall?', 'Seminar Hall'],
    ['Take me to the seminar hall.', 'Seminar Hall'],
    ['hey, I need to find the seminar hall. Can you take me there?', 'Seminar Hall'],
    ['seminr hal', 'Seminar Hall'],
    ['How do I reach the auditorium?', 'Auditorium'],
    ['Is there an auditorium in this building?', 'Auditorium'],
    ['where is the theatre', 'Auditorium'],
    ['Where can I sit and relax?', 'Living Room'],
    ['Take me to a place where I can relax', 'Living Room'],
    ['Where is the nearest resting area?', 'Living Room'],
    ['resting room', 'Living Room'],
    ['innovation lab', 'Scaler Innovation Lab'],
    ['is there anything to drink?', 'Gredo Vending Machine'],
    ['meeting room', 'Meeting room 1'],
    ['robotics', 'Robotics Lab 01'],
    ['drone lab', 'Drone Lab 02'],
    ['gents toilet', 'Gens Washrooms'],
    ['ladies washroom', 'Ladies Washrooms'],
    ['Nearest toilet', 'Ladies Washrooms'],
    ['wheelchair accessible washroom', 'PWD Washrooms'],
  ])('%s → %s', (question, name) => expect(picked(question)).toBe(name));

  it('mentions the name on the door', () => {
    expect(ask('where can I rest').text).toContain('also called Resting Room');
    expect(ask('resting room').text).toContain('also called Resting Room');
    expect(k.places.find((p) => p.name.includes('(Entrance)'))!.category).toBe('Entrances and exits');
  });

  it('offers all of several equal matches', () => {
    expect(ask('where are the washrooms').places.map((p) => p.name).sort()).toEqual(['Gens Washrooms', 'Ladies Washrooms', 'PWD Washrooms']);
  });

  it('makes a structured request', () => {
    expect(understand('Take me from the reception to the seminar hall', k, ground)).toMatchObject({ intent: 'navigate', subject: 'seminar hall', from: 'reception' });
    expect(understand('take me to the lobby from the auditorium', k, ground)).toMatchObject({ intent: 'navigate', subject: 'lobby', from: 'auditorium' });
    expect(understand('What is upstairs?', k, ground)).toMatchObject({ intent: 'list', floor: { id: 'f' } });
    expect(understand('labs on the 1st floor', k, ground)).toMatchObject({ subject: 'labs', floor: { id: 'f' } });
    expect(understand('stop navigation', k, ground).intent).toBe('stop');
    expect(understand('take a tour of this campus', k, ground).intent).toBe('tour');
  });

  it('lists only what is on a floor', () => {
    const first = ask('Show me everything available on the first floor');
    expect(first.text).toBe('First Floor has Seminar Hall, with 2 marked places inside.');
    expect(first.places.every((p) => p.floor.id === 'f')).toBe(true);
    expect(ask('What facilities are available on the ground floor?').places.some((p) => p.name === 'Seminar Hall')).toBe(false);
    expect(ask('what is on the third floor').text).toContain('has no third floor');
    expect(ask('seminar hall on the ground floor').text).toContain('none on Ground Floor');
  });
});

describe('honesty', () => {
  it('never offers a place that is not there', () => {
    for (const q of ['where is the swimming pool', 'chemistry lab', 'take me to the library']) {
      const a = ask(q);
      expect(a.text).toMatch(/^I can’t find/);
      expect(a.pick).toBeNull();
      expect(a.places.every((p) => k.places.includes(p))).toBe(true);
    }
  });

  it('says when a fact is not recorded', () => {
    expect(ask('What is the biggest auditorium?').text).toContain('does not include size or capacity');
    expect(ask('how far is the lobby').text).toContain('verified distances');
  });

  it('does not guide anyone to a restricted door', () => {
    expect(ask('audi entrance 2').text).toContain('restricted');
    const only = { ...college, connections: [{ ...college.connections[0], from: { instanceId: 'reception', poiId: 'a2' } }] } as Building;
    expect(routerFrom(only, pois, locate, start).to({ instanceId: 'auditorium', poiId: null })).toBeNull();
  });

  it('reports a missing connection instead of guessing one', () => {
    const cut = { ...college, connections: college.connections.filter((c) => c.id !== '5') } as Building;
    const known = buildKnowledge(cut, pois);
    const r = routerFrom(cut, pois, locate, start);
    expect(r.to({ instanceId: 'seminar', poiId: null })).toBeNull();
    expect(ask('seminar hall', known, r).text).toContain('not set up yet');
  });
});

describe('routes', () => {
  it('cross floors by the configured lift', () => {
    const trip = routerFrom(college, pois, locate, { instanceId: 'auditorium', at: null }).to({ instanceId: 'seminar', poiId: 'back' })!;
    expect(trip.legs.map((l) => `${l.instanceId}/${l.poiId}`)).toEqual(['auditorium/view', 'reception/lift', 'seminar/back']);
    expect(inWords(college, pois, trip).map((s) => s.text)).toEqual(['Head to Stage view', 'Go through the door, into Reception', 'Head to Lift Area', 'Take the lift to First Floor, into Seminar Hall', 'Go to Back Row Seating']);
  });

  it('prefer the cheaper way round', () => {
    const b = { ...college, connections: [...college.connections, link('6', 'lobby/l2', 'seminar/back', 'opening')] } as unknown as Building;
    const far = (i: string, p: string): Point => (p === 'lift' ? [500, 0] : locate(i, p));
    expect(routerFrom(b, pois, far, start).to({ instanceId: 'seminar', poiId: null })!.legs.map((l) => l.instanceId)).toEqual(['reception', 'lobby', 'seminar']);
  });

  it('use one-way doors one way', () => {
    const b = { ...college, connections: college.connections.map((c) => ({ ...c, twoWay: false })) } as Building;
    expect(routerFrom(b, pois, locate, { instanceId: 'lobby', at: null }).to({ instanceId: 'reception', poiId: null })).toBeNull();
  });
});

describe('discover, tours and start links', () => {
  it('groups what exists', () => {
    const [g, f] = discover(k);
    expect(g.groups.map((x) => x.category)).toContain('Washrooms');
    expect(f.groups[0].places.map((p) => p.name)).toEqual(['Seminar Hall']);
    // the Auditorium door in Reception is not listed as a second auditorium
    expect(k.places.filter((p) => p.name === 'Auditorium')).toHaveLength(1);
  });

  it('builds tours and questions from real places', () => {
    const list = tours(k, router, 'reception');
    expect(list.find((t) => t.id === 'campus')!.stops).toHaveLength(6);
    expect(list.find((t) => t.id === 'halls')!.stops.map((p) => p.name)).toEqual(['Auditorium', 'Seminar Hall']);
    const order = orderStops(college, pois, locate, start, list[0].stops);
    expect(order[0].name).toBe('Reception');
    expect(new Set(order).size).toBe(6);
    for (const q of suggestions(k)) expect(ask(q).places.length, q).toBeGreaterThan(0);
  });

  it('finds the place a QR code names', () => {
    expect(findStart(k, 'seminar-hall')?.instanceId).toBe('seminar');
    expect(findStart(k, 'resting-room')?.instanceId).toBe('living');
    expect(findStart(k, 'reception/lift')?.poiId).toBe('lift');
    expect(findStart(k, 'main-entrance')).toBeNull();
  });

  it('uses configured other names', () => {
    const b = { ...college, instances: college.instances.map((i) => (i.id === 'lab' ? { ...i, aliases: ['Maker space'] } : i)), poiAliases: { 'reception/desk': ['Registration counter'] } } as Building;
    const known = buildKnowledge(b, pois);
    expect(ask('where is the maker space', known).pick?.name).toBe('Scaler Innovation Lab');
    expect(ask('registration counter', known).pick?.poiId).toBe('desk');
  });
});

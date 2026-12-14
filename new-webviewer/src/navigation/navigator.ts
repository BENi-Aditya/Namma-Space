/**
 * The state of navigating to one location. It only reads the camera: the visitor walks with
 * the usual controls and is never turned or moved by it.
 */
import type { Vec3Tuple } from '../utils/math';
import type { NavGrid } from './navgrid';
import { lineClear } from './pathfinding';
import type { Poi } from './poi';
import { flatDistance, planRoute, progress, routeLength, turnOf, type Turn } from './route';

/** Metres. */
const OFF_ROUTE = 0.6;
const ARRIVED = 1.2;

export interface NavContext {
  /** Null when the scene has no walkable floor. */
  grid: NavGrid | null;
  unitsPerMeter: number;
  avoid?: (cell: number) => boolean;
  feet: Vec3Tuple;
  yaw: number;
}

export interface NavigationState {
  status: 'idle' | 'ready' | 'active' | 'arrived' | 'failed';
  destination: string | null;
  name: string;
  /** From the visitor to the destination, on the floor. */
  route: Vec3Tuple[];
  metres: number;
  turn: Turn | null;
  message: string | null;
}

const IDLE: NavigationState = { status: 'idle', destination: null, name: '', route: [], metres: 0, turn: null, message: null };

export class Navigator {
  private state = IDLE;
  private listeners = new Set<() => void>();
  /** The planned path, and what it was planned for. */
  private path: Vec3Tuple[] = [];
  private planned: { grid: NavGrid; target: string } | null = null;
  private seen = '';

  constructor(
    private context: () => NavContext,
    private find: (id: string) => Poi | undefined,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  get = () => this.state;

  private set(patch: Partial<NavigationState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Pick a destination and show the way there. */
  choose(id: string) {
    this.path = [];
    this.planned = null;
    this.seen = '';
    this.state = { ...IDLE, status: 'ready', destination: id };
    this.update();
  }

  start() {
    if (this.state.status !== 'ready') return;
    this.seen = '';
    this.set({ status: 'active' });
    this.update();
  }

  stop() {
    this.path = [];
    this.planned = null;
    if (this.state !== IDLE) this.set(IDLE);
  }

  private fail(message: string) {
    this.path = [];
    this.set({ status: 'failed', route: [], metres: 0, turn: null, message });
  }

  /** Cheap to call often: it works only when the visitor or the destination has changed. */
  update() {
    const { destination, status } = this.state;
    if (!destination || status === 'arrived') return;
    const poi = this.find(destination);
    if (!poi) return this.stop();
    const { grid, unitsPerMeter: unit, avoid, feet, yaw } = this.context();
    const target = `${poi.position}`;
    const seen = `${feet.map((v) => Math.round((v / unit) * 20))}|${Math.round(yaw / 4)}|${target}|${poi.name}`;
    const changed = this.planned?.grid !== grid || this.planned?.target !== target;
    if (seen === this.seen && !changed) return;
    this.seen = seen;
    if (!grid) return this.fail('Navigation needs a walkable floor, which this scene does not have.');

    let at = progress(this.path, feet);
    const strayed =
      this.path.length < 2 ||
      at.off > OFF_ROUTE * unit ||
      // cut across a corner: the next point must still be walkable in a straight line
      !lineClear(grid, feet, this.path[at.segment + 1]);
    // after a failure, try again only when something has changed
    if (changed || strayed) {
      const plan = planRoute(grid, feet, poi.position, unit, avoid);
      this.planned = { grid, target };
      if ('error' in plan) {
        this.state = { ...this.state, name: poi.name };
        return this.fail(plan.error);
      }
      this.path = plan.points;
      at = { segment: 0, off: 0 };
    }

    const here: Vec3Tuple = [feet[0], this.path[at.segment][1], feet[2]];
    const route = [here, ...this.path.slice(at.segment + 1)];
    const metres = routeLength(route) / unit;
    const current = this.state.status === 'failed' ? 'ready' : this.state.status;
    const arrived = current === 'active' && metres < ARRIVED && flatDistance(here, this.path[this.path.length - 1]) < ARRIVED * unit;
    this.set({
      status: arrived ? 'arrived' : current,
      name: poi.name,
      route: arrived ? [] : route,
      metres: arrived ? 0 : metres,
      turn: arrived ? null : turnOf(route, yaw, unit),
      message: arrived ? `You have arrived at ${poi.name}.` : null,
    });
  }
}

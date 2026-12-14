/**
 * POI markers: small buttons kept over their 3D positions. They are real DOM elements, so
 * hover, click and keyboard focus come for free, and only the dot itself takes the pointer.
 */
import type { CameraPose } from '../camera/CameraController';
import type { Poi } from '../navigation/poi';
import type { PoiController } from '../pois/controller';
import { colorOf } from '../pois/model';
import type { Clutter } from '../spatial/clutter';
import { viewOf } from './projection';

export class PoiLayer {
  private root = document.createElement('div');
  private markers = new Map<string, HTMLButtonElement>();
  private frame = 0;
  private drawn = '';
  private version = 0;
  private unsubscribe: () => void;

  constructor(
    private surface: HTMLElement,
    private controller: PoiController,
    private pose: () => CameraPose,
    private scene: () => { unitsPerMeter: number; clutter: Clutter | null; destination: string | null },
  ) {
    this.root.className = 'ns-pois';
    // after the input surface, so markers can be hovered and clicked
    surface.after(this.root);
    this.unsubscribe = controller.subscribe(() => this.version++);
    const tick = () => {
      this.draw();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.unsubscribe();
    this.root.remove();
  }

  private create(id: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ns-poi';
    button.append(document.createElement('i'), document.createElement('span'));
    button.addEventListener('click', () => this.controller.select(id));
    // the wheel should still move the camera when the pointer rests on a marker
    button.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.surface.dispatchEvent(new WheelEvent('wheel', e));
    });
    this.root.appendChild(button);
    this.markers.set(id, button);
    return button;
  }

  private draw() {
    const width = this.surface.clientWidth;
    const height = this.surface.clientHeight;
    if (!width || !height) return;
    const pose = this.pose();
    const { unitsPerMeter, clutter, destination } = this.scene();
    const key = `${this.version}|${width}x${height}|${pose.position}|${pose.yaw}|${pose.pitch}|${pose.fov}|${unitsPerMeter}|${!!clutter}|${destination}`;
    if (key === this.drawn) return;
    this.drawn = key;

    const { selected, draft } = this.controller.get();
    const view = viewOf(pose, width, height);
    let list: Poi[] = this.controller.visible();
    // the destination is shown whatever the filters say
    const goal = this.controller.get().pois.find((p) => p.id === destination);
    if (goal && !list.some((p) => p.id === goal.id)) list = [...list, goal];
    const wanted = new Set(list.map((p) => p.id));
    for (const [id, element] of this.markers) {
      if (wanted.has(id)) continue;
      element.remove();
      this.markers.delete(id);
    }
    // markers must not swallow the click that places one
    this.root.classList.toggle('ns-pois-picking', !!draft?.picking);
    for (const poi of list) {
      const element = this.markers.get(poi.id) ?? this.create(poi.id);
      const c = view.toCamera(poi.position);
      const [x, y] = c[2] > 0.02 ? view.toScreen(c) : [-999, -999];
      const on = x > -20 && y > -20 && x < width + 20 && y < height + 20;
      element.style.display = on ? '' : 'none';
      if (!on) continue;
      element.style.transform = `translate(${x}px, ${y}px)`;
      const metres = unitsPerMeter > 0 ? Math.hypot(...poi.position.map((v, i) => v - pose.position[i])) / unitsPerMeter : 0;
      const isDraft = draft?.poi.id === poi.id;
      // behind furniture or a wall: kept, but quieter
      const behind = !isDraft && poi.id !== selected && (clutter?.blocks(pose.position, poi.position) ?? false);
      element.classList.toggle('ns-poi-behind', behind);
      element.classList.toggle('ns-poi-selected', poi.id === selected || isDraft);
      element.classList.toggle('ns-poi-draft', isDraft);
      element.classList.toggle('ns-poi-destination', poi.id === destination);
      element.classList.toggle('ns-poi-named', isDraft || poi.id === selected || poi.id === destination || (!behind && metres < 6));
      element.style.zIndex = String(1000 - Math.min(999, Math.round(metres * 10)));
      element.style.setProperty('--poi', colorOf(poi.category));
      const name = poi.name || 'New location';
      element.setAttribute('aria-label', `${name}, ${poi.category}`);
      element.title = `${name} · ${poi.category}`;
      (element.lastElementChild as HTMLElement).textContent = name;
    }
  }
}

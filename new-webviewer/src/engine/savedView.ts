import type { CameraPose } from '../camera/CameraController';
import type { Orientation } from '../scene/orientation';

/** Per-scene configuration a host (or the user) can pin: start view and orientation. */
export interface SceneViewConfig {
  start?: CameraPose;
  orientation?: Orientation;
}

const key = (file: File) => `namma.view:${file.name}:${file.size}`;

export function readSavedView(file: File): SceneViewConfig | null {
  try {
    const raw = localStorage.getItem(key(file));
    return raw ? (JSON.parse(raw) as SceneViewConfig) : null;
  } catch {
    return null;
  }
}

export function writeSavedView(file: File, config: SceneViewConfig | null) {
  try {
    if (config) localStorage.setItem(key(file), JSON.stringify(config));
    else localStorage.removeItem(key(file));
  } catch {
    // storage unavailable: the view simply is not remembered
  }
}

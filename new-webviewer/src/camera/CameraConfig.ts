export type CameraMode = 'look' | 'orbit';

export interface CameraConfig {
  /** Multiplier on drag rotation. 1 = the scene stays under the cursor in Look mode. */
  rotateSensitivity: number;
  /** Multiplier on wheel / pinch movement. */
  zoomSensitivity: number;
  /** Multiplier on right-drag / two-finger pan. */
  panSensitivity: number;
  /** Approximate settle time (seconds) for drag, zoom and pan. */
  damping: number;
  /** Approximate settle time (seconds) for reset / mode transitions. */
  transitionTime: number;
  /** Drag direction in Look mode. 'grab' drags the world (Matterport style). */
  lookDrag: 'grab' | 'turn';
  minPitch: number;
  maxPitch: number;
  minFov: number;
  maxFov: number;
}

export const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  rotateSensitivity: 1,
  zoomSensitivity: 1,
  panSensitivity: 1,
  damping: 0.12,
  transitionTime: 0.7,
  lookDrag: 'grab',
  minPitch: -88,
  maxPitch: 88,
  minFov: 30,
  maxFov: 105,
};

# Live 3D Navigation (Android Chrome + WebXR)

Open a model on an Android phone in Chrome, pick where you stand and where you are going,
calibrate once, then walk. The phone's tracked movement drives the camera inside the digital
twin, with a blue route on the floor and turn-by-turn directions.

## Requirements

- Android phone supported by ARCore, with **Google Play Services for AR** installed and current.
- Google Chrome (recent). The page must be on HTTPS (the Vercel site is).
- Camera permission for the site. AR tracking cannot work without it.
- A model that has a walkable floor (Automate run, or a plan), and at least two locations (POIs).
- If the picture is blank during AR, reload the page with `?webgl` added to the address.

No GPS, compass or gyro-only orientation is used. Position comes from `XRFrame.getViewerPose()`.

## How it works

| Piece | File |
|---|---|
| Tracking-space to model-space maths (rotation about up, scale, translation) | `new-webviewer/src/live/transform.ts` |
| WebXR session and the labelled desktop simulation | `new-webviewer/src/live/poseSource.ts` |
| Smoothing (One Euro) and tracking quality | `new-webviewer/src/live/filter.ts` |
| Turn-by-turn text and progress along the route | `new-webviewer/src/live/instructions.ts` |
| Session logic: calibration, per-frame pipeline, guidance, off-route | `new-webviewer/src/live/LiveSession.ts` |
| Blue route, chevrons, next-turn disc, user marker (engine meshes) | `new-webviewer/src/overlay/RouteLayer.ts`, `live/routeGeometry.ts` |
| Interface | `new-webviewer/src/components/LivePanel.tsx` |

Reused as they were: the existing navigation grid, `planRoute`, `Navigator` (gained a confirmed
off-route delay, `refresh()` and the planned path), the camera, the POI list and the renderer.

### Coordinates

`model = scale * Ry(theta) * xr + translation`. Yaw uses the viewer's convention (0 looks down
-Z, positive turns left), so a tracked heading plus `theta` is the model heading.

- **Scale** comes from the model (`unitsPerMeter` of its walkable geometry). "Check scale" walks
  between two marked points and compares the distance; it can switch to the measured scale.
- **Calibration**: stand on the chosen start spot, face the way the preview shows (along the
  first leg of the route), tap *Set start here*. That fixes `theta` and the translation; the
  floor height comes from `local-floor` (or an assumed hand height without it).
- **Fix position** re-anchors at a marked turn without touching rotation or scale.
- **Recalibrate** repeats the whole step.

### Per frame vs. per 100 ms

Per XR frame: transform, smooth, move the camera and the user marker. No React, no routing.
Every 100 ms: guidance, route progress, off-route check. The interface re-renders only when the
displayed numbers change.

### Honest limits

- The camera in the twin never rolls (the viewer's camera has no roll). Position and heading
  follow the phone; sideways tilt does not.
- Drift: ARCore drifts over long walks. Use *Fix position* at marked turns.
- One floor only. Stairs and multi-floor routing are not handled.
- Splats do not write depth, so the route is drawn in a layer after them; it can show through
  walls where the route goes around a corner.
- The simulated mode (desktop) is labelled "SIMULATED" everywhere and is not tracking.

## Testing on a phone (checklist)

1. Open the Vercel site on the phone in Chrome, open a model, tap **Live 3D Navigation**.
2. Choose where you stand and the destination; the preview shows the route.
3. Tap **Start live navigation (AR)**, allow the camera.
4. Stand on the start spot, face the way the preview shows, tap **Set start here**.
5. Walk. Check the blue line stays on the floor, directions change at the right points,
   turn left and right, then walk away from the route and wait ~3 s for the new route.
6. **Recalibrate**, then **Stop**.

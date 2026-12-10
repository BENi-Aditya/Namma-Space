# Namma Space Viewer

A standalone, embeddable web viewer for indoor Gaussian Splat reconstructions, with
boundaries, collision, cleanup and indoor navigation. Files stay in the browser; nothing is
uploaded.

## Run

Needs Node.js 20 or later (developed on 24).

```
npm install
npm run dev        # http://127.0.0.1:5173
npm test           # generates the synthetic test building, then runs the unit tests
npm run build      # type-check and production build into dist/
```

Open a `.ply` with the upload button or by dropping it on the page.

URL parameters (same-origin files only): `?src=`, `?geometry=`, `?pois=`, `?webgl`.
For a large local scene during development, put its absolute path in `test-data/scene.path`
and open `/?src=/__test-scene` (dev server only).

The synthetic test building: `npm run make-test-scene`, then
`/?src=/demo/rooms.ply&geometry=/demo/rooms.collision.glb&pois=/demo/rooms.pois.json`.
Note that `public/demo/` is copied into `dist/`; delete it before deploying.

## Controls

| Input | Walkthrough view | Inspection view |
| --- | --- | --- |
| Left drag | Look around | Orbit |
| Click on floor | Walk there (needs geometry) | |
| Wheel / pinch | Move forward or back | Zoom |
| Shift + wheel | Lens zoom | Lens zoom |
| Right or middle drag, two fingers | Slide | Pan |
| `R` `O` `F` `I` | Reset, inspection, fullscreen, information | |

Settings panel: rotation, zoom, slide speed, smoothing, drag direction, saved start view,
up axis, levelling, quality.

## Architecture

```
src/
  engine/       SplatRenderer (adapter over the official viewer), ViewerSession (lifecycle),
                GeometryController, NavigationController, savedView
  camera/       CameraController (springs, modes, constraint hook), InputController
  scene/        PLY validation, sampling worker, orientation, start-view layout
  spatial/      GLB reader, floor plan -> triangles, BVH, collision, floor detection
  navigation/   navigation grid, A*, path follower, locations
  cleanup/      non-destructive PLY filtering (worker)
  overlay/      2D debug drawing and screen/world projection
  components/   React UI
tests/          unit tests (synthetic building)
```

Decisions:

- **Rendering is the official `@playcanvas/supersplat-viewer` 1.44.0** (engine PlayCanvas
  2.24.3) created with `ui: false`. It does loading, sorting, spherical harmonics and
  WebGPU/WebGL2 selection. Nothing in it is forked or patched. `SplatRenderer` overrides the
  camera pose each frame, after the viewer's own update.
- **That override and a few reads use engine internals** (`app.root.findByName('camera' |
  'gsplat')`, resource data for SOG/SPZ sampling). The versions are therefore pinned. Retest
  after any upgrade.
- **Splats are appearance only.** Collision and navigation use a separate triangle mesh and
  never read the splats. Cleanup never reads the collision mesh; it only accepts an optional
  footprint (plain polygons).
- **One collision choke point.** Whatever moves the camera (drag, wheel, path, smoothing
  lag), the rendered eye position is validated against the previous accepted one.
- **No physics or pathfinding libraries.** A small BVH, sphere sweep and grid A*.

### How PLY loading works

1. A worker checks the header: format, required properties, SH layout, truncation. It also
   samples opaque positions without loading the whole file at once.
2. The `File` is handed to the viewer as a `blob:` URL; the engine streams and parses it.
3. Orientation is applied (`Vertical Axis: z` in the header, as Nerfstudio writes, is honoured).
4. The sample gives the floor height, a start position with room around it, and a heading.
   This is a heuristic, not geometry. "Use current view" overrides it per scene.

A rejected file leaves the current scene on screen. A file that passes these checks but fails
inside the engine unloads the scene and shows the error.

### Camera

Critically damped springs solved analytically (frame-rate independent). Orientation is yaw
and pitch only, so there is no roll. `CameraConfig.ts` holds the sensitivities and limits.

### Performance

GPU sorting on WebGPU, CPU sorting on the WebGL2 fallback. Rendering is on demand (idle
scenes draw nothing). File analysis and cleanup run in workers. The information panel shows
backend, resolution and frame rate. The "Performance" quality level renders at half
resolution. Level of detail and splat budgets only apply to **streamed LOD formats**, which
a single `.ply` is not: every splat of a PLY is drawn.

## Formats

| Format | Tested with | Notes |
| --- | --- | --- |
| `.ply` (binary little endian, float) | real 2.4M splat Nerfstudio export, synthetic | SH degree 0-3 |
| `.compressed.ply` | synthetic (splat-transform) | |
| `.sog` | synthetic (splat-transform) | |
| `.spz` | synthetic v4 (splat-transform) | see below |

SPZ has no reliable up marker. The viewer assumes the specification's +Y up, but
`splat-transform` writes SPZ without converting coordinates, so such files appear upside
down: choose "-Y" under Settings > Orientation. SOG and SPZ with SH data were not tested.
`.splat`, `.ksplat`, streamed LOD and LCC are not offered.

## Boundaries and collision

Without geometry the viewer behaves as a free camera and **nothing stops it passing through
walls**.

Level the scene first (Settings > "Level to floor"); changing orientation unloads geometry.

### A. Draw a floor plan (works with any splat scene)

Boundaries panel > Draw floor plan. The background is a top-down view of splats between
floor and ceiling.

- **room**: trace the inside face of the walls. Rooms need a gap (wall thickness) between them;
  two rooms that share an edge are treated as open to each other.
- **door**: a small rectangle overlapping both rooms. This opens the walls.
- **obstacle**: furniture or pillars, with a height.
- **restricted**: full-height no-go area.
- Check **Floor Y / Ceiling Y** (suggested from the scan) and the real **room height**, which
  sets the scale.

The plan is saved in this browser per file, with the orientation it was drawn in. "Export
plan" writes the JSON (`public/demo/rooms.spatial.json` is an example).

### B. Import a GLB collision mesh

Boundaries panel > Import. Model it in Blender or similar. Category comes from the object
name (children inherit):

| Name prefix | Meaning |
| --- | --- |
| `floor`, `walk`, `ground`, `navmesh` | walkable surface |
| `wall` | wall |
| `ceil`, `roof` | ceiling |
| `obstacle`, `furniture` | solid obstacle |
| `restrict`, `nogo` | forbidden volume (closed top) |
| `bound` | outer limit |
| `door` | ignored, i.e. an opening (`door_closed` is a wall) |
| anything else | solid obstacle, with a warning |

Export without Draco or meshopt compression. Choose "Viewer space (Y up)" if the mesh is in
viewer coordinates, or "Same as the splat file" if you modelled over the original PLY. GLB
files are not remembered between sessions.

### Walkable surfaces

A grid cell is walkable when the highest floor under it has head room, the body (radius,
eye height) clears walls and obstacles, and it is not inside a restricted volume. Steps up to
"Max step" are climbed. Only floor-named triangles (or rooms and doors in a plan) count.
"Show walkable surfaces" draws the result. Radius, eye height, step and units per metre are
in the Boundaries panel. Overlays are drawn without depth testing, so lines behind walls show.

## Room-only overview

On load the viewer estimates the room's rectangle (any heading) between the detected floor
and ceiling. In the inspection view it hides everything outside that rectangle, lifts off
the ceiling and frames the room. It runs on the GPU through the engine's work-buffer modifier:
nothing is deleted. The walkthrough view always draws every splat, because cropping there left
dark patches on our glossy lobby floor. Settings > Room turns it off or changes the margin. A
floor plan, if present, defines the rectangle instead. L-shaped spaces are shown as their
bounding rectangle.

## Cleanup

Uncompressed `.ply` only. The source file is never modified.

1. Choose filters, then **Preview**: removed splats are marked red.
2. **Apply** shows a filtered copy; **Show original** reverts.
3. **Download copy** saves the filtered PLY (kept records are byte-identical).

Filters: low opacity (off by default), oversized splats, small detached clumps, outside the
boundaries.

On our lobby scan, **removing faint splats, or clipping tightly above and below the floor
plan, left visible holes** in the floor and ceiling: glossy surfaces are built from faint
splats and from splats beyond the surface. Clipping to the footprint gave a much clearer
inspection view but a patchier interior. Always compare before keeping a copy.

## Navigation and locations

Click the floor to walk. The click is cast against the collision mesh; walls, ceiling,
obstacles and unreachable places are refused. A* finds the route, the walk accelerates and
brakes, dragging looks around while walking, scrolling cancels. Speed is in the Boundaries
panel. One floor level per (x, z): stacked storeys and lifts are not supported.

Locations ("POIs"): stand somewhere, type a name in the Boundaries panel, "Add here"; or
import JSON. No location data ships with the viewer.

```json
{ "version": 1, "pois": [
  { "id": "lab-1", "name": "Innovation Lab", "category": "lab", "level": 0,
    "position": [4.2, 0.0, 1.5],
    "destination": { "position": [4.0, 0.0, 2.0], "yaw": 90 } }
] }
```

Positions are floor points in viewer coordinates. `level` is stored but not yet used for
routing. A search box appears when a scene has locations.

## Integrating into a React app

```tsx
import { Viewer } from './namma-viewer/src';

<div style={{ height: 600 }}>
  <Viewer initialFile={file} initialGeometry={planFile} initialPois={poiFile} allowUpload={false} />
</div>
```

The host needs `react`, `playcanvas@2.24.3`, `@playcanvas/supersplat-viewer@1.44.0`, a bundler
that supports `new Worker(new URL(...))`, and `public/vendor/zstd-decoder.wasm` served at
`<base>/vendor/` (see `scripts/copy-assets.mjs`). `src/index.ts` is the public surface. This
has not yet been tried inside a second application.

## Known limitations

- Native fullscreen could not be verified in the test browser (it never granted the request).
- Not tested on a phone or in Firefox or Safari; only a narrow emulated viewport.
- Walking over the 2.4M splat scene on integrated graphics showed occasional 70-90 ms frames.
- Floor / ceiling detection finds two horizontal layers and a tilt. **Walls and rooms are
  not detected automatically.**
- Reconstruction defects (floaters, hazy glossy floor, ragged ceiling) are in the training
  data and are drawn as they are.
- Locations and plans are stored in `localStorage`, per browser.
- The "Download" buttons were not exercised by the automated checks.

## Licences

SuperSplat Viewer and PlayCanvas are MIT licensed. `npm run build` copies their licences and
the third-party notices to `vendor/` in the output; keep them when redistributing.

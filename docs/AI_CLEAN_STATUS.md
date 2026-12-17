# AI Clean status

## Reception photo detail

Open Reception in Model Editor, select AI Clean → Refine and wait for **Photo detail active**.
Brush a surface, release, then compare with Before refinement. The original stays unchanged.
Download copy includes both the scale edits and the corrected base colors.

The local Reception model uses a 9 MB file, `splat.detail`, beside `splat.ply`.
It is ignored by Git. Keep it alongside that exact PLY if moving the editor.
Raw captures stay outside the viewer. The worker checks the SHA-256 of all XYZ rows
and matches file order to engine order. Use localhost or HTTPS for Web Crypto.
A new model without a matching detail file gets geometry refinement only.

To regenerate with NumPy and Pillow from the matching export_a training data,
run from the repository root after restoring the scene and images.

```powershell
python scripts/photo_detail.py apps/viewer/models/reception-best-6ca146/splat.ply namma-space-project/.work/reception-photo/scene.npz namma-space-project/.work/reception-photo/sample/images --step 4
```

The sampled set uses zero-based indices 1, 5, 9 and so on from scene.npz.
The bake checks visibility and color alignment against a shifted control, then
combines local photo contrast and color residuals from multiple views. Of 639
sampled views, 343 passed. 1,464,061 of 2,999,539 splats had consistent support.
This is a count of splats, not a percentage of visible floor area.
The result is limited by the existing centers and camera accuracy. It cannot
resolve writing finer than the splats or repair missing surfaces.

## Earlier geometry-only implementation

## Refine brush, 17 December 2026

Open Model Editor → AI Clean → Refine. Adjust radius and strength before painting.
Release to apply. Use Before refinement to compare, then uncheck it to resume.
Undo and redo apply to the current tool. Download copy exports an edited Gaussian
PLY. Save as new model requires the local server and uploads the full edited file.
Save or download before changing models or reloading.

Refine uses local geometry and no learned weights. It estimates the nearest
surface in four-pixel cells, tightens large Gaussians more at depth jumps,
and feathers the brush perimeter. Overlapping strokes keep the strongest change.
Sparse regions can develop gaps and the depth estimate can miss thin occluders.
It cannot reconstruct missing texture or correct misplaced geometry.

The viewer build and 251 tests passed. A Seminar Hall stroke and comparison
worked in the browser. The improvement was subtle. Library upload and full-scale
performance remain unverified.

## Earlier SAGA selection work

The notes below describe the separate Select & erase mode.

Written 17 December 2026. Work stopped mid-verification at your request. Nothing is committed.

## What it is

A new **AI Clean** tool in the Model Editor (toolbar sparkle button). You click an object, SAGA's
per-Gaussian features pick every splat that belongs to it, the selection is tinted pink, and only
then do you erase it. Erases can be restored, undone, redone, previewed and compared with the
original. The result is exported as a new .ply; the original is never changed.

## SAGA compatibility findings

- Our PLYs are Nerfstudio 1.1.5 exports: 62 properties (x y z, normals, f_dc x3, f_rest x45, opacity,
  scale x3, rot x4), log scales, logit opacity. This is the standard 3DGS layout, so SAGA's `load_ply`
  reads it unchanged.
- SAGA cannot work from the PLY alone. It needs, per model:
  1. the **training cameras and images** of the Nerfstudio run,
  2. **SAM masks** (ViT-H checkpoint, 2.5 GB) and mask scales,
  3. a **contrastive feature training run** (10,000 iterations), which gives one 32-number feature per
     Gaussian in the PLY's order, plus a small "scale gate".
  It needs CUDA, custom rasterizer extensions, and an old stack (Python 3.7, torch 1.12). It is meant for
  the college GPU server, not the laptop (RTX 3050, 6 GB).
- Only IMG_2008 has cameras and images locally. For every other model the source data is on the GPU
  server. A model uploaded only as a .ply (no capture) cannot be given SAGA features.
- Frame: the PLY is in Nerfstudio's scene frame, SAGA reads COLMAP cameras. The plan is to write the
  cameras in the PLY's own frame (taken from the trained Nerfstudio pipeline), so the PLY goes to SAGA
  byte for byte and the feature rows keep the file's order.
- SAGA's reader accepts PINHOLE cameras (with a principal-point option); training reads the splat file
  as `point_cloud/iteration_N/scene_point_cloud.ply`.
- Licence: SAGA is Apache-2.0, but its rasterizer submodules carry the Inria 3DGS licence
  (non-commercial, research and evaluation). Fine for a college event; matters if this ever ships commercially.

## How the viewer uses SAGA

SAGA's segmentation is cheap once features exist, so it runs in the browser with no GPU:
gate = sigmoid(w * scale + b); query = unit(unit(feature at the click) * gate);
score = (cosine + 1) / 2; chosen = score above the threshold. This is the formula in `saga_gui.py`.
The feature "at the click" is blended from the Gaussians under that pixel, the same front-to-back
blend the rasterizer does, so no render is needed. Defaults: scale 0.5, threshold 0.875 (cosine 0.75).

Features live next to the model: `models/<id>/saga/meta.json` and `features.i8`
(count x 32 signed bytes, unit rows). `meta.json` carries a fingerprint of the model's positions, so
features made for a different export are refused.

## Built and tested

| Piece | Where | Tests |
|---|---|---|
| Feature file format, fingerprint, subset | `scripts/saga/bundle.py` | `scripts/tests/test_saga.py` (9 pass) |
| Nerfstudio to COLMAP camera conversion | `scripts/saga/cameras.py` | same file: same pixels through both conventions |
| Scoring, query, pixel blend, order matching, edit history | `new-webviewer/src/aiclean/{segment,pixel,order,edits,bundle}.ts` | `new-webviewer/tests/aiclean.test.ts` (19 pass) |
| Background worker holding the features | `aiclean/ai.worker.ts`, `aiWorker.ts` | exercised in the browser |
| Controller (selection, erase, undo, restore, preview, export bits) | `aiclean/AiClean.ts` | exercised in the browser |
| Highlight + Gaussian columns in the renderer | `engine/SplatRenderer.ts` | exercised in the browser |
| Session wiring, export union with the eraser brush | `engine/ViewerSession.ts`, `cleanup/cleanPly.ts`, `cleanup.worker.ts` | type-check clean |
| Panel, click/brush layer, toolbar button, styles | `components/AiClean{Panel,Layer}.tsx`, `ViewerToolbar.tsx`, `Viewer.tsx`, `styles/viewer.css` | seen working |
| "Save as new model" keeps the matching feature rows | `scripts/admin_server.py` (`carry_saga`) | `test_saga.py` end to end |

Bugs found by testing and fixed: a score clamp that made dissimilar splats look similar; "Restore all"
needing one undo per item; and (in the browser) a giant off-screen Gaussian taking 90% of every click,
fixed by adding the rasterizer's off-axis clamp and 0.2 near cut-off in `pixel.ts`.

## Seen working in the browser

On the Living room model (1,032,828 splats) with a **synthetic** feature file: the panel opens,
loads the features, a click selects splats, the Object size slider re-selects. Used to test the
mechanics at scale only; the selections are not meaningful objects.

## Not verified yet

1. The off-axis clamp fix was **not re-checked in the browser** (my last check was interrupted).
   Unit tests pass; the same floater should no longer dominate clicks.
2. Timing and memory on a million-plus splats: load time, click latency, memory. Not measured.
3. Pink highlight on a large selection, Erase, Preview, Undo / Redo / Restore in the UI, Download copy,
   and Ctrl+Z / Delete / Esc keys. Code is written and type-checks; not clicked through.
4. The brush tool in AI Clean (adds painted splats to the selection).
5. Saving through a server running the new code. Port 8080 runs older server code; only the Python unit
   test covers this path.
6. **Real SAGA output.** Nothing has been run on a GPU. No real feature file exists.

## Left to do

1. Finish the browser checks above (and measure speed and memory on the 3M-splat Reception model).
2. Write the GPU-side scripts (not started): `scripts/saga/nerfstudio_to_saga.py` (cameras, images and
   PLY into a SAGA scene folder, with an alignment check), `run_saga.sh` (SAM masks, scales, feature
   training), `export_features.py` (SAGA output to our feature file), `install_features.py` (validate and
   copy into `models/<id>/saga/`).
3. Run SAGA once on the college GPU for one model, to prove the compatibility claims for real. This
   needs your OK: it installs a conda environment and downloads the 2.5 GB SAM checkpoint on a shared server.
4. Write `docs/AI_CLEAN.md` (how to prepare a model, how to use the tool) and update `docs/WORKFLOW.md`.
5. `npm run build` to refresh the committed viewer in `apps/viewer/` (not done: your tree already has
   uncommitted build changes), then run the full test suites.
6. Public site: feature files are large (about 32 MB per million splats). Decide whether they ship with
   the published models or stay laptop-only.
7. Known limit: applying the automatic cleanup reloads the model, so it is blocked while AI erasures
   exist (a notice explains).

## Temporary things to clean up

- `new-webviewer/src/components/Viewer.tsx`: a `TEMP-DEBUG` line exposing `window.__ns`. **Remove.**
- `apps/viewer/models/kitchen_30k/saga/`: the synthetic test features. **Delete** (they are not SAGA output).
- `.claude/launch.json`: added a `viewer-dev` entry (Vite dev server, port 5173). Keep or remove.
- The Vite dev server (port 5173) may still be running.
- A read-only clone of SAGA is in the session scratchpad; it is outside the project.

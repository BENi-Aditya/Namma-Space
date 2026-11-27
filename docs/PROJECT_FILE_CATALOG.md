# Namma Space project file catalog

**Workspace inspected:** `C:\Users\vakka\Desktop\Namma-Space`<br>
**Catalog scope:** 168 Git-tracked paths plus the two non-ignored, untracked files present when this catalog was prepared.<br>
**Purpose:** explain the repository's project-owned files and how the main parts fit together.

This is a source and deliverables catalog, not an inventory of every byte in the working directory. Git internals (`.git`), installed dependencies (`node_modules`), build output (`dist`), Python caches, local videos, frame sets, COLMAP databases, training logs/checkpoints and other ignored data are deliberately not listed file by file. They are local/generated data rather than source-controlled project files, and some are large or machine-specific. Their locations and exclusion rules are described below. File status can change; the status notes here describe the workspace at the time of inspection.

## What the repository does

Namma Space is a local prototype for taking smartphone video captures through image processing and camera reconstruction, training or importing a 3D representation, and viewing that result in a browser. It contains a supported viewer and a dry-run-first reconstruction entry point, alongside preserved historical experiments, older training scripts, competition materials, and local model outputs.

The project has important limits: the supported reconstruction script handles one video per run; separate independent reconstructions do not automatically share coordinates; and the machine's recorded Apple Silicon test was for a short Nerfacto run, not proof that Splatfacto works on MPS. See the current audit and the multi-pass runbook before starting a real training job.

## Directory map

```text
Namma-Space/
|-- .agents/rules/                   Repository-specific agent guidance
|-- apps/viewer/                     Supported static browser viewer and vendored runtime
|-- config/                          Recorded environment/package snapshot
|-- data/                            Compatibility links into the working-data area
|-- docs/                            User guides, audits, history, and technical runbooks
|-- experiments/
|   |-- legacy-react-viewer/         Archived React/Vite viewer experiment
|   `-- spatial-engine-v2/            Record3D/LiDAR and COLMAP experiments
|-- namma-space-project/
|   |-- input-videos/                Local source-video location (video files are ignored)
|   |-- output-models/                Viewer-facing model outputs and compatibility links
|   `-- .work/                        Ignored disposable processing/diagnostic data
|-- scripts/
|   |-- pipeline/                    Supported processing, viewer, and export helpers
|   |-- setup/                       Historical setup scripts
|   |-- tests/                       Historical shell/Python probes
|   `-- training/                    Preserved training attempts and presets
|-- submission/round1/                Competition submission drafts and document builder
|-- test/                             Supported project regression tests and small fixture
|-- root shell scripts                Convenience launchers and legacy training presets
|
`-- ignored/local-only areas: .git/, node_modules/, dist/, web-viewer/,
    Python caches, source videos, model weights, and reconstruction work data
```

In the Windows checkout, some entries below are Git symbolic links stored as small text files. Git records them as links; a Windows checkout may expose their link target text instead of following them. `data/input-videos`, `data/raw-videos`, `data/processed`, `exports`, `models`, `apps/viewer/models`, and several paths under `namma-space-project/output-models/` are such compatibility links.

## Full project-controlled tree

This tree lists Git-tracked paths plus the non-ignored local files found during inspection. It includes this catalog and the local PLY so the view is useful for the current workspace, not just for a clean checkout. It intentionally excludes ignored dependency/build/cache/data trees described later.

```text
Namma-Space/
|-- .agents/
|   `-- rules/
|       `-- antigravity-rtk-rules.md
|-- apps/
|   `-- viewer/
|       |-- lib/
|       |   |-- licenses/
|       |   |   |-- gaussian-splats-3d-LICENSE.txt
|       |   |   `-- three-LICENSE.txt
|       |   |-- three-addons/
|       |   |   |-- controls/
|       |   |   |   |-- OrbitControls.js
|       |   |   |   `-- TransformControls.js
|       |   |   |-- exporters/
|       |   |   |   `-- STLExporter.js
|       |   |   `-- loaders/
|       |   |       |-- PLYLoader.js
|       |   |       `-- STLLoader.js
|       |   |-- gaussian-splats-3d.module.js
|       |   `-- three.module.js
|       |-- admin.html
|       |-- admin.js
|       |-- gallery.js
|       |-- index.html
|       |-- models -> ../../namma-space-project/output-models/models
|       |-- models.json
|       |-- studio.css
|       |-- THIRD_PARTY_NOTICES.md
|       `-- viewer.html
|-- config/
|   `-- environment-observed.txt
|-- CUsersvakka/
|   `-- miniconda3/
|       `-- _conda
|-- data/
|   |-- input-videos -> ../namma-space-project/input-videos
|   |-- processed -> ../namma-space-project/.work
|   `-- raw-videos -> ../namma-space-project/input-videos
|-- docs/
|   |-- audit/
|   |   `-- 2026-10-24/
|   |       |-- AUDIT.md
|   |       |-- fresh-source-check.txt
|   |       |-- git-status-before.txt
|   |       |-- inventory-before.json
|   |       |-- mac-smoke-log.txt
|   |       |-- model-library.png
|   |       |-- PLAN.md
|   |       |-- recovered-gaussian-view.png
|   |       |-- REQUIREMENTS.md
|   |       |-- STRUCTURE.md
|   |       |-- training-studio.png
|   |       |-- TRAINING_STUDIO_VERIFICATION.md
|   |       |-- VERIFICATION.md
|   |       `-- viewer-fresh-checkout.png
|   |-- history/
|   |   |-- ARCHITECTURE.md
|   |   |-- CURRENT_STATE.md
|   |   |-- DECISIONS.md
|   |   |-- docs-quickstart.md
|   |   |-- docs-README.md
|   |   |-- MODELS.md
|   |   |-- root-package-lock.json
|   |   |-- Round-1-info.md
|   |   `-- ROUND-1.md
|   |-- capture_sop.md
|   |-- competition_guide.html
|   |-- competition_guide.md
|   |-- competition_problem_statement.pdf
|   |-- how_it_works.md
|   |-- IMG_2008_LARGE_ROOM_RECONSTRUCTION_RUNBOOK.md
|   |-- project_context.md
|   |-- PROJECT_FILE_CATALOG.md
|   |-- quickstart.md
|   |-- README.md
|   |-- REPRODUCTION.md
|   |-- training_options.md
|   |-- TRAINING_STUDIO.md
|   `-- troubleshooting.md
|-- experiments/
|   |-- legacy-react-viewer/
|   |   |-- public/
|   |   |   |-- models/
|   |   |   |   `-- img2008-splatfacto-8000.ply
|   |   |   `-- models.json
|   |   |-- src/
|   |   |   |-- components/
|   |   |   |   |-- Controls.jsx
|   |   |   |   |-- GaussianSplat.jsx
|   |   |   |   |-- Instructions.jsx
|   |   |   |   `-- Scene.jsx
|   |   |   |-- App.css
|   |   |   |-- App.jsx
|   |   |   |-- index.css
|   |   |   `-- main.jsx
|   |   |-- index.html
|   |   |-- package-lock.json
|   |   |-- package.json
|   |   |-- README.md
|   |   |-- splat-viewer.html
|   |   |-- STATUS.md
|   |   `-- vite.config.js
|   `-- spatial-engine-v2/
|       |-- capture/
|       |   |-- enhanced_colmap_pipeline.py
|       |   `-- r3d_to_nerfstudio.py
|       |-- docs/
|       |   |-- LIDAR_INTEGRATION_STATUS.md
|       |   `-- RECORD3D_CAPTURE.md
|       |-- test-runs/
|       |   `-- test_enhanced_colmap.sh
|       `-- README.md
|-- namma-space-project/
|   |-- input-videos/
|   |   `-- .gitkeep
|   |-- output-models/
|   |   |-- models/
|   |   |   |-- 1-emergency/
|   |   |   |   |-- mesh/
|   |   |   |   |   |-- model.obj
|   |   |   |   |   |-- model.stl
|   |   |   |   |   `-- model_mesh.ply
|   |   |   |   `-- pointcloud/
|   |   |   |       |-- point_cloud.ply
|   |   |   |       `-- sparse_point_cloud.ply
|   |   |   |-- IMG_2008/
|   |   |   |   `-- splat.ply
|   |   |   `-- your-video/
|   |   |       |-- mesh/
|   |   |       |   |-- model.obj
|   |   |       |   |-- model.stl
|   |   |       |   `-- model_mesh.ply
|   |   |       `-- pointcloud/
|   |   |           `-- point_cloud.ply
|   |   |-- your-video.zip
|   |   |-- index.html -> ../../apps/viewer/index.html
|   |   |-- lib -> ../../apps/viewer/lib
|   |   |-- models.json -> ../../apps/viewer/models.json
|   |   `-- viewer.html -> index.html
|   |-- export_pipeline.py
|   `-- web-app -> ../web-viewer
|-- scripts/
|   |-- pipeline/
|   |   |-- export-model.sh
|   |   |-- export-python.py
|   |   |-- export_model.py
|   |   |-- extract-frames.sh
|   |   |-- process_video.sh
|   |   |-- reconstruct.py
|   |   |-- run-simple.sh
|   |   |-- run.sh
|   |   |-- start-tensorboard.sh
|   |   |-- view-3d-model.sh
|   |   `-- view-mesh.sh
|   |-- setup/
|   |   |-- clean-install.sh
|   |   |-- preflight-check.sh
|   |   |-- setup-fixed.sh
|   |   `-- setup.sh
|   |-- tests/
|   |   |-- test-basename.sh
|   |   |-- test-crash.sh
|   |   |-- test-seg.py
|   |   |-- test_cp2.sh
|   |   |-- test_cp_exact.sh
|   |   `-- test_snippet.sh
|   |-- training/
|   |   |-- archive/
|   |   |   |-- train-fast-gpu.sh
|   |   |   |-- train-fastest-cpu.sh
|   |   |   |-- train-super-fast.sh
|   |   |   |-- train-ultra-fast-fixed.sh
|   |   |   |-- train-ultra-fast.sh
|   |   |   |-- train-video-1.sh
|   |   |   `-- train_gpu_attempt.py
|   |   |-- emergency-train.sh
|   |   |-- fix-pytorch-and-train-with-viewer.sh
|   |   |-- resume-training.sh
|   |   |-- start-training-cli.sh
|   |   |-- start-training-final.sh
|   |   |-- start-training.sh
|   |   |-- start-ultimate-training.sh
|   |   |-- train-1-competition.sh
|   |   |-- train-competition.sh
|   |   |-- train-now.sh
|   |   |-- train_direct.py
|   |   |-- train_force_gpu.py
|   |   |-- train_gpu_viewer_working.py
|   |   |-- train_gpu_with_viewer.py
|   |   `-- train_ultimate_gpu_fast.py
|   |-- admin_server.py
|   |-- check_project.py
|   |-- package_viewer.py
|   |-- README.md
|   `-- serve_viewer.py
|-- submission/
|   `-- round1/
|       |-- Additional_Links_and_Prototypes_DRAFT.pdf
|       |-- build_documents.py
|       |-- DEMO_STORYBOARD.md
|       |-- README.md
|       `-- Technical_Abstract_DRAFT.pdf
|-- test/
|   |-- data/
|   |   `-- tabletop-sample.mp4
|   |-- assets.json
|   |-- README.md
|   |-- test_admin.py
|   |-- test_pipeline.py
|   `-- test_view_state.cjs
|-- .gitattributes
|-- .gitignore
|-- README.md
|-- exports -> namma-space-project/output-models
|-- models -> namma-space-project/output-models/models
|-- start-admin.sh
|-- start-viewer.sh
|-- train-nerfacto-emergency.sh
|-- train-splatfacto-emergency.sh
`-- train-video-2.sh
```

## File-by-file catalog

### Repository root and agent guidance

| File | What it is used for |
|---|---|
| `.agents/rules/antigravity-rtk-rules.md` | Repository-specific guidance for an agent integration. It is instruction/configuration material, not part of the runtime application. |
| `.gitattributes` | Git attributes that control repository-wide handling such as line endings and file types. |
| `.gitignore` | Excludes local videos, generated frames, datasets, checkpoints, caches, frontend dependencies/builds, local backups, and generated model assets from normal Git status. It also has explicit exceptions for required checked-in viewer runtime files and a small test fixture. |
| `README.md` | Main project introduction, current state, high-level workflow, and starting links for users/contributors. Read it with the current audit because some older entry points are experimental. |
| `exports` | Git symbolic link to `namma-space-project/output-models`; a compatibility shortcut to the model-output area. |
| `models` | Git symbolic link to `namma-space-project/output-models/models`; a shortcut to stored viewer model assets. |
| `start-admin.sh` | Root-level convenience launcher for the local viewer administration interface. |
| `start-viewer.sh` | Root-level convenience launcher for the supported static viewer, with optional port selection. |
| `train-nerfacto-emergency.sh` | Legacy emergency Nerfacto training preset. It is preserved for history and should not be assumed to match current pipeline behavior. |
| `train-splatfacto-emergency.sh` | Legacy emergency Splatfacto preset. Its device/backend claims are not authoritative; verify CUDA/gsplat support before use. |
| `train-video-2.sh` | Older video training workflow. Despite its historical name, it uses the Nerfacto/point-cloud path rather than proving a Gaussian Splat export. |

### Accidental or non-project-looking tracked path

| File | What it is used for |
|---|---|
| `C\357\200\272Usersvakka/miniconda3/_conda` (Git-quoted path; the colon is a private-use Unicode character in the stored name) | A Conda executable accidentally tracked under a malformed Windows-style path. It is not application source or a supported runtime dependency; do not execute or redistribute it. Its presence is a repository-cleanup concern. |

### `apps/viewer/` — supported viewer

| File | What it is used for |
|---|---|
| `apps/viewer/THIRD_PARTY_NOTICES.md` | Records important third-party components, versions, license references, and model provenance cautions for viewer/runtime redistribution. |
| `apps/viewer/admin.html` | HTML shell for the local model-administration page. |
| `apps/viewer/admin.js` | Admin-page behavior for listing/registering viewer models and applying its client-side controls. |
| `apps/viewer/gallery.js` | Gallery-page logic for loading the model manifest and presenting available models. |
| `apps/viewer/index.html` | Viewer/gallery document entry point served by the local static server. |
| `apps/viewer/lib/gaussian-splats-3d.module.js` | Vendored GaussianSplats3D browser runtime used to parse/render supported splat assets. |
| `apps/viewer/lib/licenses/gaussian-splats-3d-LICENSE.txt` | License text accompanying the vendored GaussianSplats3D module. |
| `apps/viewer/lib/licenses/three-LICENSE.txt` | License text accompanying vendored Three.js code and addons. |
| `apps/viewer/lib/three-addons/controls/OrbitControls.js` | Three.js camera orbit/pan/zoom control addon. |
| `apps/viewer/lib/three-addons/controls/TransformControls.js` | Three.js object transform control addon. |
| `apps/viewer/lib/three-addons/exporters/STLExporter.js` | Three.js addon for exporting supported geometry as STL. |
| `apps/viewer/lib/three-addons/loaders/PLYLoader.js` | Three.js addon for loading PLY assets. |
| `apps/viewer/lib/three-addons/loaders/STLLoader.js` | Three.js addon for loading STL assets. |
| `apps/viewer/lib/three.module.js` | Vendored Three.js ES module used by the viewer and addons. |
| `apps/viewer/models` | Git symbolic link to `../../namma-space-project/output-models/models`; shared model directory used by the viewer. |
| `apps/viewer/models.json` | Manifest describing viewer-visible models and their metadata/asset paths. |
| `apps/viewer/studio.css` | Styles for the model/studio interface. |
| `apps/viewer/viewer.html` | Browser document for rendering an individual selected 3D model. |

### `config/`

| File | What it is used for |
|---|---|
| `config/environment-observed.txt` | Frozen package/environment observation from a prior machine. It is evidence of that environment, not an installer lockfile or guarantee that the current machine has those packages. |

### `data/` compatibility links

| File | What it is used for |
|---|---|
| `data/input-videos` | Git symbolic link to `../namma-space-project/input-videos`; compatibility route to original input videos. |
| `data/processed` | Git symbolic link to `../namma-space-project/.work`; compatibility route to generated processing work. The target is ignored/local-only. |
| `data/raw-videos` | Git symbolic link to `../namma-space-project/input-videos`; second legacy name for the source-video folder. |

### `docs/` — guides, audit evidence, and project history

| File | What it is used for |
|---|---|
| `docs/README.md` | Documentation index and guidance about which current audit documents take precedence over older guides. |
| `docs/REPRODUCTION.md` | Current reproduction/setup guidance for the supported workflow and environment. |
| `docs/TRAINING_STUDIO.md` | Guide to the training-studio interface and its intended operation. |
| `docs/IMG_2008_LARGE_ROOM_RECONSTRUCTION_RUNBOOK.md` | Detailed multi-pass room reconstruction runbook. Includes the bounded `IMG_2008.MOV` COLMAP test, verified environment limitations, shared-pose strategy, staged commands, and unverified steps. |
| `docs/capture_sop.md` | Standard operating procedure for recording captures suitable for reconstruction. |
| `docs/competition_guide.html` | HTML version of competition guidance for convenient browser viewing. |
| `docs/competition_guide.md` | Markdown source version of the competition guidance. |
| `docs/competition_problem_statement.pdf` | Official competition/problem statement reference PDF. |
| `docs/how_it_works.md` | Conceptual explanation of the product and its capture-to-view workflow. |
| `docs/project_context.md` | Background/context for the project, useful for contributors and future sessions. |
| `docs/quickstart.md` | Short getting-started instructions. |
| `docs/training_options.md` | Describes training choices and their tradeoffs; confirm current support before relying on an old option. |
| `docs/troubleshooting.md` | Known symptoms and recovery suggestions for setup, processing, training, and viewing. |
| `docs/history/ARCHITECTURE.md` | Historical architecture overview; retained to preserve earlier design context. |
| `docs/history/CURRENT_STATE.md` | Historical snapshot of project status at the time it was written. |
| `docs/history/DECISIONS.md` | Historical design decisions and their rationale. |
| `docs/history/MODELS.md` | Historical notes about model assets and formats. |
| `docs/history/ROUND-1.md` | Earlier Round 1 project/submission notes. |
| `docs/history/Round-1-info.md` | Additional historical Round 1 information. |
| `docs/history/docs-README.md` | Historical documentation index from an earlier project layout. |
| `docs/history/docs-quickstart.md` | Historical quickstart from an earlier project layout. |
| `docs/history/root-package-lock.json` | Archived JavaScript dependency lockfile from an earlier root-level frontend arrangement; not the active viewer dependency lock. |
| `docs/audit/2026-10-24/AUDIT.md` | Audit summary of the repository/runtime state and identified risks. |
| `docs/audit/2026-10-24/PLAN.md` | Prioritized audit follow-up plan. |
| `docs/audit/2026-10-24/REQUIREMENTS.md` | Evidence-backed requirements and acceptance criteria for that audit. |
| `docs/audit/2026-10-24/STRUCTURE.md` | Architecture/structure notes captured during the audit. |
| `docs/audit/2026-10-24/TRAINING_STUDIO_VERIFICATION.md` | Verification record for the training-studio surface. |
| `docs/audit/2026-10-24/VERIFICATION.md` | Audit test and validation results. |
| `docs/audit/2026-10-24/fresh-source-check.txt` | Raw text evidence from checking source/checkout state during the audit. |
| `docs/audit/2026-10-24/git-status-before.txt` | Captured Git status from before audit actions; historical evidence, not current status. |
| `docs/audit/2026-10-24/inventory-before.json` | Machine-readable inventory snapshot from before audit changes. |
| `docs/audit/2026-10-24/mac-smoke-log.txt` | Recorded Mac smoke-test output. It documents only the test shown in the log; do not generalize it to untested methods. |
| `docs/audit/2026-10-24/model-library.png` | Screenshot evidence of the model library UI. |
| `docs/audit/2026-10-24/recovered-gaussian-view.png` | Screenshot evidence of a recovered Gaussian viewer result. |
| `docs/audit/2026-10-24/training-studio.png` | Screenshot evidence of the training-studio UI. |
| `docs/audit/2026-10-24/viewer-fresh-checkout.png` | Screenshot evidence of viewer behavior from a fresh checkout. |

### `experiments/legacy-react-viewer/` — archived frontend experiment

This is explicitly an archived React/Vite snapshot, not the supported viewer. Its README/STATUS files warn that its model assets and build assumptions are incomplete.

| File | What it is used for |
|---|---|
| `experiments/legacy-react-viewer/README.md` | Explains that this is a historical viewer snapshot and documents its status/limitations. |
| `experiments/legacy-react-viewer/STATUS.md` | Records that the experiment has not been verified as the current supported app. |
| `experiments/legacy-react-viewer/index.html` | Vite/React HTML mount point for the archived application. |
| `experiments/legacy-react-viewer/package.json` | Package manifest with the experiment's scripts and frontend dependencies. |
| `experiments/legacy-react-viewer/package-lock.json` | Exact dependency-resolution lockfile for the archived React experiment. |
| `experiments/legacy-react-viewer/vite.config.js` | Vite development/build configuration. |
| `experiments/legacy-react-viewer/public/models.json` | Public model manifest expected by the legacy React viewer. |
| `experiments/legacy-react-viewer/splat-viewer.html` | Standalone legacy splat-viewer page. |
| `experiments/legacy-react-viewer/src/main.jsx` | React application bootstrap that mounts the root component. |
| `experiments/legacy-react-viewer/src/App.jsx` | Main React application composition and top-level page behavior. |
| `experiments/legacy-react-viewer/src/App.css` | Styles for the main React application. |
| `experiments/legacy-react-viewer/src/index.css` | Global/base CSS for the React experiment. |
| `experiments/legacy-react-viewer/src/components/Controls.jsx` | UI controls for the legacy scene/viewer. |
| `experiments/legacy-react-viewer/src/components/GaussianSplat.jsx` | React component responsible for loading/rendering a Gaussian Splat in the experiment. |
| `experiments/legacy-react-viewer/src/components/Instructions.jsx` | Instruction/help panel component. |
| `experiments/legacy-react-viewer/src/components/Scene.jsx` | Scene container/composition component for the legacy viewer. |

The worktree also contains `experiments/legacy-react-viewer/public/models/img2008-splatfacto-8000.ply` as an untracked local model file. It is a large model asset, not source code, and is intentionally not embedded in this catalog or added to Git by this document. The previously tracked `public/models/splat.ply` is staged for deletion, while an ignored local file with that name is still present. Neither model file was changed by preparing this catalog.

### `experiments/spatial-engine-v2/` — capture and reconstruction experiments

| File | What it is used for |
|---|---|
| `experiments/spatial-engine-v2/README.md` | Overview of the experimental spatial-engine branch of work. |
| `experiments/spatial-engine-v2/capture/enhanced_colmap_pipeline.py` | Experimental Python driver for enhanced COLMAP processing. |
| `experiments/spatial-engine-v2/capture/r3d_to_nerfstudio.py` | Experimental converter from Record3D capture data to Nerfstudio-style data. |
| `experiments/spatial-engine-v2/docs/LIDAR_INTEGRATION_STATUS.md` | Status/limitations of LiDAR integration work. |
| `experiments/spatial-engine-v2/docs/RECORD3D_CAPTURE.md` | Notes on capturing data using Record3D. |
| `experiments/spatial-engine-v2/test-runs/test_enhanced_colmap.sh` | Historical shell test/driver for the experimental COLMAP pipeline; inspect before running. |

### `namma-space-project/` — input, model output, and export compatibility

| File | What it is used for |
|---|---|
| `namma-space-project/export_pipeline.py` | Legacy multi-format export helper. It targets Nerfstudio point-cloud/mesh export paths and is not the supported Gaussian Splat export workflow. |
| `namma-space-project/input-videos/.gitkeep` | Keeps the otherwise-empty input-video folder in Git. Actual video files are local and ignored. |
| `namma-space-project/output-models/index.html` | Git symbolic link to `../../apps/viewer/index.html`; compatibility entry point to the supported gallery page. |
| `namma-space-project/output-models/lib` | Git symbolic link to `../../apps/viewer/lib`; shares the vendored viewer runtime. |
| `namma-space-project/output-models/models.json` | Git symbolic link to `../../apps/viewer/models.json`; shared viewer model manifest. |
| `namma-space-project/output-models/viewer.html` | Git symbolic link to `index.html`; legacy path to the gallery entry page. |
| `namma-space-project/output-models/models/1-emergency/mesh/model.obj` | Wavefront OBJ mesh output for the historical emergency reconstruction. |
| `namma-space-project/output-models/models/1-emergency/mesh/model.stl` | STL mesh output for the historical emergency reconstruction. |
| `namma-space-project/output-models/models/1-emergency/mesh/model_mesh.ply` | PLY mesh output for the historical emergency reconstruction. |
| `namma-space-project/output-models/models/1-emergency/pointcloud/point_cloud.ply` | Point-cloud export for the historical emergency reconstruction. |
| `namma-space-project/output-models/models/1-emergency/pointcloud/sparse_point_cloud.ply` | Sparse point-cloud output for the historical emergency reconstruction. |
| `namma-space-project/output-models/models/IMG_2008/splat.ply` | Existing large Gaussian Splat export for IMG_2008. It is a model asset rather than source code; the original local copy is to be preserved. |
| `namma-space-project/output-models/models/your-video.zip` | Packaged historical `your-video` model/export bundle. |
| `namma-space-project/output-models/models/your-video/mesh/model.obj` | Wavefront OBJ mesh from the historical `your-video` output. |
| `namma-space-project/output-models/models/your-video/mesh/model.stl` | STL mesh from the historical `your-video` output. |
| `namma-space-project/output-models/models/your-video/mesh/model_mesh.ply` | PLY mesh from the historical `your-video` output. |
| `namma-space-project/output-models/models/your-video/pointcloud/point_cloud.ply` | Point-cloud export from the historical `your-video` output. |
| `namma-space-project/web-app` | Git symbolic link to `../web-viewer`; that target is an ignored/local frontend tree and is not the supported checked-in viewer. |

Local-only inputs and processing data, excluded by ignore rules, are stored in `namma-space-project/input-videos/` and `namma-space-project/.work/`. The source videos include private capture material and should not be copied into a public report or committed.

### `scripts/` — pipeline, setup, checks, and historical training utilities

#### Pipeline and project utilities

| File | What it is used for |
|---|---|
| `scripts/README.md` | Identifies supported entry points and explicitly warns that many setup/training/test scripts are preserved legacy tools. |
| `scripts/admin_server.py` | Local server/backend for the viewer's admin workflow. |
| `scripts/check_project.py` | Validates project/model manifest structure and checks expected model assets and paths. |
| `scripts/package_viewer.py` | Builds a portable static viewer bundle and protects against overwriting an existing output. |
| `scripts/serve_viewer.py` | Serves the supported static viewer locally for browser access. |
| `scripts/pipeline/reconstruct.py` | Supported video-to-reconstruction entry point. Defaults to dry-run; `--execute` performs processing/training. Its current scope is one input video per invocation. |
| `scripts/pipeline/process_video.sh` | Shell wrapper that forwards arguments to `reconstruct.py`. |
| `scripts/pipeline/run.sh` | Older general pipeline launcher. Treat as legacy unless confirmed against the current supported workflow. |
| `scripts/pipeline/run-simple.sh` | Older simplified pipeline launcher. |
| `scripts/pipeline/extract-frames.sh` | Shell helper for extracting sampled images from a video. |
| `scripts/pipeline/export-model.sh` | Shell-facing model export helper. |
| `scripts/pipeline/export-python.py` | Legacy Python export helper. |
| `scripts/pipeline/export_model.py` | Supported export wrapper/helper for producing viewer-compatible model output from a training result. |
| `scripts/pipeline/start-tensorboard.sh` | Starts TensorBoard for inspecting training logs. |
| `scripts/pipeline/view-3d-model.sh` | Legacy helper for opening/viewing a 3D model. |
| `scripts/pipeline/view-mesh.sh` | Legacy helper for opening/viewing a mesh asset. |

#### Setup scripts

| File | What it is used for |
|---|---|
| `scripts/setup/clean-install.sh` | Historical clean-install procedure. Inspect its actions before running because setup scripts can remove or replace environment files. |
| `scripts/setup/preflight-check.sh` | Checks whether prerequisite tools/environment settings are present. |
| `scripts/setup/setup-fixed.sh` | Historical setup variant containing prior fixes. |
| `scripts/setup/setup.sh` | Original/general setup procedure. |

#### Historical tests and probes

These are exploratory scripts, not the supported regression suite. The project documentation warns that some can delete or mutate reconstruction outputs; inspect before executing.

| File | What it is used for |
|---|---|
| `scripts/tests/test-basename.sh` | Historical test of basename/path handling. |
| `scripts/tests/test-crash.sh` | Historical crash/recovery diagnostic. |
| `scripts/tests/test-seg.py` | Historical Python segmentation/processing probe. |
| `scripts/tests/test_cp2.sh` | Historical copy/command experiment. |
| `scripts/tests/test_cp_exact.sh` | Historical exact-copy behavior probe. |
| `scripts/tests/test_snippet.sh` | Historical shell snippet/quoting probe. |

#### Training scripts

| File | What it is used for |
|---|---|
| `scripts/training/emergency-train.sh` | Legacy emergency training launcher. |
| `scripts/training/fix-pytorch-and-train-with-viewer.sh` | Historical combined dependency-repair and training script; may mutate the environment, so do not run without review. |
| `scripts/training/resume-training.sh` | Legacy checkpoint-resume launcher. |
| `scripts/training/start-training-cli.sh` | Historical CLI-based training launcher. |
| `scripts/training/start-training-final.sh` | Historical training preset/launcher labeled final. |
| `scripts/training/start-training.sh` | General historical training launcher. |
| `scripts/training/start-ultimate-training.sh` | Historical high-speed training launcher. |
| `scripts/training/train-1-competition.sh` | Competition-oriented legacy training preset. |
| `scripts/training/train-competition.sh` | Another competition-oriented legacy training preset. |
| `scripts/training/train-now.sh` | Historical immediate-training shortcut. |
| `scripts/training/train_direct.py` | Direct Python training experiment. |
| `scripts/training/train_force_gpu.py` | Experiment attempting to force GPU use; verify backend support rather than trusting its name. |
| `scripts/training/train_gpu_viewer_working.py` | Historical GPU/training/viewer integration experiment. |
| `scripts/training/train_gpu_with_viewer.py` | Historical combined GPU training and viewer experiment. |
| `scripts/training/train_ultimate_gpu_fast.py` | Historical fast-GPU training experiment. |
| `scripts/training/archive/train-fast-gpu.sh` | Archived fast-GPU shell preset. |
| `scripts/training/archive/train-fastest-cpu.sh` | Archived CPU-focused training preset. |
| `scripts/training/archive/train-super-fast.sh` | Archived speed-oriented training preset. |
| `scripts/training/archive/train-ultra-fast-fixed.sh` | Archived modified ultra-fast preset. |
| `scripts/training/archive/train-ultra-fast.sh` | Archived ultra-fast training preset. |
| `scripts/training/archive/train-video-1.sh` | Archived training attempt for an earlier video workflow. |
| `scripts/training/archive/train_gpu_attempt.py` | Archived Python GPU training attempt. |

### `submission/round1/` — competition submission drafts

| File | What it is used for |
|---|---|
| `submission/round1/README.md` | Index and guidance for the Round 1 submission materials. |
| `submission/round1/DEMO_STORYBOARD.md` | Draft storyboard for demonstrating the project. |
| `submission/round1/Additional_Links_and_Prototypes_DRAFT.pdf` | Draft PDF collecting additional links and prototype references. |
| `submission/round1/Technical_Abstract_DRAFT.pdf` | Draft technical abstract PDF. |
| `submission/round1/build_documents.py` | Python script for generating/building submission documents from source materials. |

### `test/` — supported test suite and fixtures

| File | What it is used for |
|---|---|
| `test/README.md` | Explains the supported tests and how to run them safely. |
| `test/assets.json` | Test fixture/manifest describing expected sample assets. |
| `test/data/tabletop-sample.mp4` | Small, metadata-stripped sample video fixture used in tests; not the user's original capture. |
| `test/test_admin.py` | Python tests for admin/server behavior. |
| `test/test_pipeline.py` | Python regression tests for project/pipeline behavior, designed to avoid destructive full training. |
| `test/test_view_state.cjs` | Node/CommonJS tests for viewer state behavior. |

## Local and generated files not individually cataloged

The working directory contains many more physical files than the 170 project-controlled paths above. A recursive count during inspection found **31,932 files outside `.git`**, mostly generated, ignored, or installed content. These include:

| Area | Why the files are local/ignored |
|---|---|
| `experiments/legacy-react-viewer/node_modules/` | Installed npm package files; generated by the package manager and described by `package.json`/`package-lock.json`. |
| `experiments/legacy-react-viewer/dist/` | Generated frontend build output. |
| `web-viewer/` | Ignored external/local viewer tree, reached through the `namma-space-project/web-app` compatibility link. |
| `namma-space-project/.work/` | Video frames, COLMAP databases/models, intermediate datasets, logs, checkpoints, and diagnostic outputs. |
| `namma-space-project/input-videos/` | Original local capture videos; intentionally excluded from Git. |
| Python `__pycache__/` directories | Disposable bytecode caches generated when Python modules run. |
| Local generated model files under `experiments/legacy-react-viewer/public/models/` | Large PLY assets that should be treated as model outputs, not source files. |
| `.git/` | Git's internal object database, refs, and index; it is not part of the application file catalog. |

`.gitignore` is the authoritative list of ignored patterns. To inspect the current full physical tree locally (including dependencies and generated files), use a read-only PowerShell listing:

```powershell
Get-ChildItem -LiteralPath . -Recurse -File -Force |
  Where-Object { $_.FullName -notmatch '\\\.git\\' } |
  Select-Object FullName, Length
```

This prints names and sizes, not a trustworthy purpose for each generated dependency file. Do not commit the resulting list or generated directories unless a project change specifically requires them.

## Current-worktree notes

- The catalog file itself is newly added and untracked until explicitly staged.
- The multi-pass runbook is also untracked at the time of inspection.
- `experiments/legacy-react-viewer/src/components/GaussianSplat.jsx`, `.gitignore`, and `scripts/pipeline/process_video.sh` already had local modifications; this catalog does not describe those diffs or change them.
- `experiments/legacy-react-viewer/public/models/splat.ply` was staged for deletion, while an ignored local file with that path remained on disk. A second untracked PLY (`img2008-splatfacto-8000.ply`) was present. Large local models are intentionally not copied or reindexed by this document.
- The catalog documents observed paths and roles, not a claim that every legacy script or model has been validated or is safe to run.

## Where to start

1. For the current supported workflow and risks, begin with `docs/audit/2026-10-24/AUDIT.md` and `docs/REPRODUCTION.md`.
2. For the multi-video/global-coordinate strategy, read `docs/IMG_2008_LARGE_ROOM_RECONSTRUCTION_RUNBOOK.md`.
3. For the supported viewer, begin at `start-viewer.sh` and `apps/viewer/index.html`.
4. For supported tests and scripts, read `test/README.md` and `scripts/README.md`.
5. Treat files in `scripts/training/`, `scripts/setup/`, `scripts/tests/`, root `train-*.sh`, and `experiments/` as historical/experimental until their behavior is reviewed.

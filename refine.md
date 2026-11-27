# Auditorium Gaussian Splat Refinement

This note records what can be verified about the refined auditorium model and how to rebuild a new version using this repository. It distinguishes the saved model facts from missing historical details so that the original cleanup method is not misrepresented.

## Result in this checkout

The viewer's current default is `auditorium_30k_room_only`, listed in `apps/viewer/models.json`.

| Property | Verified value |
|---|---|
| Method | Nerfstudio Splatfacto |
| Training label | 30,000 iterations |
| Final PLY | `namma-space-project/output-models/models/auditorium_30k_room_only/splat.ply` |
| PLY vertex/splat count | 853,567 |
| PLY size | 211,686,209 bytes |
| Model axis | Z-up |
| Recorded cleanup description | “unsupported floaters removed” |
| Deployment SHA-256 | `7ef375824f28712f1cfada664025dbe6d3f856fbff16c36839cd736aa73e3fd1` |

Three local exports are present in this checkout:

| Local export | PLY vertex/splat count |
|---|---:|
| `auditorium_30k` | 876,113 |
| `auditorium_30k_clean` | 866,849 |
| `auditorium_30k_room_only` | 853,567 |

These counts confirm successive smaller exports, but do not reveal which regions or individual splats were removed. The model registry and deployment asset index identify the final export; they do not include the input video, COLMAP poses, training config/checkpoint, cleanup program, selection criteria, or a run log that ties the source and each export together. The phrase “COLMAP-supported” is a registry label, not a substitute for those missing provenance files. Do not claim that a particular local video produced this auditorium model without verifying it.

## Rebuild from a fresh capture

### 1. Prepare and inspect the capture

Use an authorized video of the auditorium. Capture a slow, steady walkthrough with overlapping views, textured surfaces, good light, and enough camera translation to show parallax. Avoid motion blur, rapid turns, zoom/lens changes, and moving people where possible. Keep the original video private; source captures may contain personal or location information.

Place the video in `namma-space-project/input-videos/`, then set `VIDEO` to its actual path. Review sampled frames and confirm that the whole room is visible before starting a long training run. See [`docs/capture_sop.md`](docs/capture_sop.md) for capture guidance.

### 2. Check the training environment

The repository's supported Gaussian Splat path requires a CUDA-capable environment with Nerfstudio, gsplat, FFmpeg, and COLMAP available. Splatfacto on MPS is not supported by this project's pipeline.

```bash
conda activate namma-space
python -c 'import torch; print("torch", torch.__version__, "CUDA", torch.cuda.is_available())'
ns-process-data video --help
ns-train splatfacto --help
ns-export gaussian-splat --help
ffmpeg -version
colmap -h
```

Stop if CUDA is unavailable or a required command is missing. Do not substitute Nerfacto/MPS and describe its point-cloud export as a Gaussian Splat.

### 3. Run the existing reconstruction pipeline

Choose a new, unused model ID for each attempt. The runner is dry-run by default, processes the video, validates the generated poses, trains, exports, and registers the model only when the full pipeline succeeds.

```bash
VIDEO="namma-space-project/input-videos/your-auditorium-video.mov"
MODEL_ID="auditorium_rebuild_20261105"

test -f "$VIDEO"

# First print and review the commands and output paths; this does not start training.
python scripts/pipeline/reconstruct.py "$VIDEO" "$MODEL_ID" \
  --method splatfacto --device cuda --iterations 30000

# After reviewing the dry run, explicitly execute it.
python scripts/pipeline/reconstruct.py "$VIDEO" "$MODEL_ID" \
  --method splatfacto --device cuda --iterations 30000 --execute
```

The runner uses `ns-process-data video` with sequential matching and a default target of 300 frames, then runs Splatfacto and exports through `scripts/pipeline/export_model.py`. Its working data and training outputs go under `namma-space-project/.work/`; the export goes under `apps/viewer/models/<MODEL_ID>/`. The pipeline avoids overwriting existing runs, so use a fresh ID rather than deleting an earlier attempt.

Inspect the processed images and `transforms.json` before relying on the result. The automated minimum of 20 registered, finite camera poses is a validity guard, not evidence that room coverage or reconstruction quality is good.

### 4. Review and refine the exported model

Open the locally registered model in the viewer:

```text
http://127.0.0.1:8080/viewer.html?model=MODEL_ID
```

Inspect the entire room from multiple viewpoints. Check for missing walls/floor/ceiling, duplicated surfaces, floating fragments, blurred areas, and incorrect scale or orientation. Keep the raw export unchanged. For each cleanup iteration:

1. Copy the PLY to a new, clearly named output.
2. Record the tool/version, the viewpoints used, and the exact selection or filtering operation.
3. Remove only artifacts that are unsupported by the captured scene; do not remove real room geometry just to make one camera angle look cleaner.
4. Record the resulting PLY vertex count and SHA-256.
5. Reopen the cleaned PLY in the viewer and inspect it from the same viewpoints as the raw export.

The historical cleanup code and exact selection/filtering rules for `auditorium_30k_clean` and `auditorium_30k_room_only` are not present in the repository. Therefore this document does not invent a filter threshold or claim that the historical exports can be recreated bit-for-bit. If the original cleanup procedure is recovered, add its exact commands or script and parameters here.

### 5. Register and package the accepted export

The reconstruction runner registers a successful raw export in `apps/viewer/models.json`. If a separately cleaned PLY is chosen instead, keep it under a unique model directory and update the matching manifest entry to point at that file. Preserve the stable model ID, method (`splatfacto`), Gaussian asset type, and units (`uncalibrated reconstruction units`). Record the iteration count, cleanup provenance, PLY count, and hash alongside the entry or in the run log.

For static deployment, include the exact PLY referenced by the viewer manifest and refresh the deployment asset index/bundle using the repository's release workflow. Verify the model after packaging; a locally working viewer does not prove that the deployed chunks correspond to the final PLY.

## Repository code involved

- [`scripts/pipeline/reconstruct.py`](scripts/pipeline/reconstruct.py) — dry-run-first video processing, pose validation, Splatfacto training, export, and model registration.
- [`scripts/pipeline/export_model.py`](scripts/pipeline/export_model.py) — repository export wrapper used by the runner.
- [`apps/viewer/models.json`](apps/viewer/models.json) — model metadata, viewer defaults, and selected model.
- [`deployment/assets/index.json`](deployment/assets/index.json) — packaged asset size, hash, and chunk references.
- [`docs/REPRODUCTION.md`](docs/REPRODUCTION.md) — environment and supported reconstruction workflow.

## Reproducibility checklist

- [ ] Preserve the source video privately and record its SHA-256 in the run log.
- [ ] Save the exact command, environment versions, device, and iteration count.
- [ ] Keep processed images, `transforms.json`, training config, checkpoints, and logs for the accepted run.
- [ ] Record every cleanup action and preserve both raw and cleaned exports.
- [ ] Record PLY count, byte size, and SHA-256 after cleanup.
- [ ] Verify the selected manifest entry and inspect the exported model in the viewer.
- [ ] Refresh and verify deployment assets after packaging.

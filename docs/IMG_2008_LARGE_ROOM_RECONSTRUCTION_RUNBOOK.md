# Verified Large-Room Gaussian Splat Reconstruction Runbook

**Status:** This is an evidence-based runbook and a bounded COLMAP diagnostic, not a completed room reconstruction. The `IMG_2008.MOV` found in this workspace depicts an outdoor bench/tabletop with a laptop, not a large indoor room. The diagnostic registered only 8 of 64 sampled images. No unified room model, Gaussian Splat training, new PLY export, or new-model viewer test was completed.

## 1. Environment and path verification

### Source and existing artifacts found

The source video found during this inspection is:

```text
C:\Users\vakka\Desktop\Namma-Space\namma-space-project\input-videos\IMG_2008.MOV
```

Its WSL path is:

```text
/mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/input-videos/IMG_2008.MOV
```

The file is 410,456,027 bytes. FFprobe reported:

| Property            | Observed value                                                         |
| ------------------- | ---------------------------------------------------------------------- |
| Video codec/profile | HEVC, Main 10                                                          |
| Image size          | 3840 × 2160                                                            |
| Nominal frame rate  | 24/1 fps                                                               |
| Average frame rate  | 918000/38251 fps (approximately 24 fps)                                |
| Duration            | 127.503333 seconds                                                     |
| Video frame count   | 3060                                                                   |
| Container           | MOV/MP4 family                                                         |
| Rotation            | No rotate tag or numeric rotation value was reported                   |
| Source metadata     | Apple iPhone 17 metadata is present; location metadata is also present |
| File size           | 410,456,027 bytes                                                      |

Do not copy the source's location coordinates into public documentation or logs. Keep the original video private unless its owner has approved sharing it.

The existing export at `namma-space-project/output-models/models/IMG_2008/splat.ply` is 161,370,667 bytes. It was not opened, overwritten, or used by this diagnostic. Existing repository documentation says its source/configuration/provenance are unconfirmed, so do not assume that it was produced from the video found above. The viewer's `apps/viewer/models` path is a relative symlink to `../../namma-space-project/output-models/models`.

### Host boundary and software evidence

The execution environment available for this runbook was **Windows with Ubuntu 26.04 under WSL2**, not macOS or Apple Silicon:

| Component           | Current WSL observation                                                |
| ------------------- | ---------------------------------------------------------------------- |
| Architecture/kernel | x86_64, Microsoft WSL2 kernel                                          |
| Python              | 3.14.4                                                                 |
| FFmpeg/FFprobe      | FFmpeg 8.0.1                                                           |
| COLMAP              | 3.12.6, build reports “without CUDA”                                   |
| NVIDIA visibility   | `nvidia-smi` sees an RTX 3050 Laptop GPU with 6,144 MiB                |
| PyTorch             | Not installed in the WSL system Python; `import torch` fails           |
| Nerfstudio/gsplat   | `ns-train`, `ns-process-data`, and `ns-export` are not on the WSL PATH |
| Disk at test time   | 61 GiB free on the Windows volume mounted at `/mnt/c`                  |

The repository contains earlier Mac evidence, not a live connection to that Mac. The dated audit records an Apple M5 Max with 32 GPU cores, MPS available, and a 10-step **Nerfacto** MPS smoke test using 20 already-posed 320×180 images. The user's stated 36 GB RAM was not independently verified in this session. The recorded environment package versions are Python 3.10, PyTorch 2.3.1, Nerfstudio 1.1.5, and gsplat 1.4.0. Those records do **not** show a Splatfacto/gsplat Metal training test.

In the recorded stack, gsplat is CUDA-based. PyTorch MPS availability does not make Splatfacto run on Metal. On this Mac stack, Nerfacto is the documented MPS option, but its point-cloud export is not a Gaussian Splat. For a Gaussian model, use a CUDA-capable host with a supported Nerfstudio/gsplat environment, or independently validate a different Metal-native Gaussian trainer and exporter before relying on it. Do not pass `--machine.device-type mps` to Splatfacto and claim it is supported.

The repository's `train-splatfacto-emergency.sh` incorrectly labels its Splatfacto command as MPS-compatible. `train-video-2.sh` actually trains `nerfacto` and exports a point cloud; it is not a Gaussian Splat pipeline. The supported `scripts/pipeline/reconstruct.py` explicitly rejects Splatfacto with a non-CUDA device, but processes only one video and does not implement a joint multi-pass reconstruction. These legacy commands are not used in this runbook.

### Recheck on the intended Mac

Run from the repository root in the Mac terminal. The Windows absolute path above is the only path discovered in this session; it is not a valid Mac path. First check whether the video is present in the Mac checkout. If it is elsewhere, use the path printed by `find` rather than guessing:

```bash
REPO="$PWD"
find "$REPO/namma-space-project/input-videos" -type f -iname 'IMG_2008.MOV' -print
find "$HOME" -type f -iname 'IMG_2008.MOV' -print 2>/dev/null
```

After confirming the file is in the repository's `namma-space-project/input-videos` directory:

```bash
VIDEO="$REPO/namma-space-project/input-videos/IMG_2008.MOV"
test -f "$VIDEO"
wc -c < "$VIDEO"
shasum -a 256 "$VIDEO"
ffprobe -v error \
  -show_entries format=filename,format_name,duration,size:stream=index,codec_type,codec_name,profile,width,height,r_frame_rate,avg_frame_rate,nb_frames:stream_tags=rotate:stream_side_data=rotation \
  -of json "$VIDEO"
```

The following checks are appropriate for the Apple Silicon host. They were **not** run in this Windows/WSL session:

```bash
sw_vers
uname -sm
sysctl -n hw.memsize
system_profiler SPHardwareDataType | grep -E 'Chip|Memory'
df -h "$REPO"
conda env list
conda run -n namma-space python -c 'import torch; print("torch", torch.__version__, "MPS", torch.backends.mps.is_available(), "CUDA", torch.cuda.is_available())'
conda run -n namma-space python -c 'from importlib.metadata import version; print("nerfstudio", version("nerfstudio"), "gsplat", version("gsplat"))'
ffmpeg -version
ffprobe -version
colmap -h
ns-process-data images --help
ns-train splatfacto --help
ns-export gaussian-splat --help
```

If `ns-process-data`, `ns-train`, or `ns-export` is missing, stop and resolve the environment before running those stages. Do not install or upgrade packages into the existing environment as part of this runbook.

## 2. Recommended reconstruction architecture

| Goal                      | Recommended approach                                                                                                                                                                            | Why                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Keep each pass auditable  | Extract each video's frames and logs into a separate `passes/<pass-id>/` directory                                                                                                              | Makes sampling, blur, coverage, and failures traceable per source                                |
| One room coordinate frame | Put all selected pass images, with unique pass-prefixed relative names, under one shared Nerfstudio `images/` directory; use one COLMAP database, one connected match graph, and one mapper run | COLMAP estimates all camera poses and 3D points in a common coordinate system                    |
| Cross-pass alignment      | Include static, textured views that overlap between passes; use joint matching across the union of images                                                                                       | A connected set of cross-pass feature matches allows the mapper to place every pass in one model |
| Intrinsics                | Keep resolution, physical lens, zoom, and crop constant across passes when using the stock Nerfstudio 1.1.5 COLMAP conversion                                                                   | Avoids forcing different camera intrinsics into one camera model                                 |
| Final scene               | Train one Splatfacto model from the single validated combined `transforms.json` on CUDA                                                                                                         | Produces one shared Gaussian model, rather than independent splats in unrelated frames           |

Do **not** independently train one final splat per video and expect the splats to merge. Independent COLMAP models have arbitrary origins, orientations, and monocular scale. COLMAP's `model_merger` is not a universal alignment operation: it can only help when the models have sufficient shared reconstructed imagery or other valid correspondences from which a transform can be estimated. Without overlap or external alignment control, there is no evidence that their coordinate frames agree. Prefer a single joint reconstruction. COLMAP also provides `image_registrator` for registering new images against an existing reconstruction, but those images still need database matches to existing 3D points and enough overlap.

COLMAP sparse SfM estimates camera poses and sparse points. Dense COLMAP MVS is a separate, optional reconstruction stage. Nerfacto is NeRF training. Splatfacto is Gaussian training. A sparse point cloud or a NeRF point-cloud export must not be described as a Gaussian Splat.

## 3. Isolated per-run directory layout

Run all commands from the repository root and keep them in the **same Bash session** so the variables persist. The run directory is created under the existing ignored `.work` directory and refuses to reuse an existing timestamped path.

```bash
set -euo pipefail
REPO="$PWD"
VIDEO="$REPO/namma-space-project/input-videos/IMG_2008.MOV"
RUN="$REPO/namma-space-project/.work/large-room-$(date +%Y%m%d-%H%M%S)"
test -f "$VIDEO"
test ! -e "$RUN"
mkdir -p "$RUN/logs" "$RUN/passes/IMG_2008/frames" \
  "$RUN/nerfstudio-data/images" "$RUN/nerfstudio-data/colmap/sparse"
DATA="$RUN/nerfstudio-data"
IMAGES="$DATA/images"
DB="$DATA/colmap/database.db"
SPARSE="$DATA/colmap/sparse"
printf 'RUN=%s\nVIDEO=%s\n' "$RUN" "$VIDEO"
```

For each additional video, first discover its real path and use a unique, filesystem-safe pass ID. Do not reuse a pass ID or image filename across videos:

```bash
find "$REPO/namma-space-project/input-videos" -type f -print
```

Keep the outputs separate as follows:

```text
RUN/
  logs/
  passes/
    IMG_2008/
      frames/
      ffprobe.json
      extraction.log
    <other-pass-id>/
      frames/
      ffprobe.json
      extraction.log
  nerfstudio-data/
    images/
      IMG_2008/
      <other-pass-id>/
    colmap/
      database.db
      sparse/0/
    transforms.json
  training/
  exported-models/
```

`<other-pass-id>` and the corresponding input path are intentionally not invented; substitute the pass ID and exact path found on the machine. Keep each extracted pass's frames in `passes/<pass-id>/frames/`, and copy those frames into the matching subdirectory under `nerfstudio-data/images/` before joint feature extraction.

## 4. Ordered pipeline commands

### Stage 1 — Inspect the source and verify tools

**Working directory:** repository root.<br>
**Reads:** original video and installed tools.<br>
**Writes:** `RUN` initialization above; FFprobe output is saved below.<br>
**Success:** metadata is readable, source exists, and the intended versions are recorded.<br>
**Failure:** if the source is missing, locate it with `find`; if a command is absent, stop rather than substituting an unverified executable.

```bash
ffprobe -v error \
  -show_entries format=filename,format_name,duration,size:stream=index,codec_type,codec_name,profile,width,height,r_frame_rate,avg_frame_rate,nb_frames:stream_tags=rotate:stream_side_data=rotation \
  -of json "$VIDEO" | tee "$RUN/passes/IMG_2008/ffprobe.json"
ffmpeg -version | head -n 3
ffprobe -version | head -n 1
colmap -h
```

FFmpeg may report an unsupported auxiliary iPhone audio/data stream while probing this MOV. The tested extraction explicitly selects the first video stream and disables audio; do not transcode or modify the source to silence that warning.

### Stage 2 — Extract sampled frames per pass

The bounded test used one frame every two seconds at 1280×720. It produced 64 frames from this 127.5-second clip, but the sparse registration result was poor. For a room capture, this manual, quality-first command starts with one frame per second at a 1600-pixel maximum width (about 1/24 of the source frame rate), then asks you to inspect sharpness and overlap before adjusting the interval. This is a starting sampling choice, not a proven quality setting for a room. The supported automated runner (`scripts/pipeline/reconstruct.py`) instead uses FFprobe to request at least 1,001 frames when the source has that many, or approximately 8 frames per second for longer clips, capped to the video's actual frame count. Its denser sampling increases COLMAP and storage costs; inspect images for redundancy. Never blindly extract every source frame.

**Working directory:** repository root.<br>
**Reads:** `"$VIDEO"`.<br>
**Writes:** only the new pass frame directory and log.<br>
**Success:** a non-zero image count, expected dimensions, and visually sharp frames showing consistent overlap.<br>
**Failure:** if images are blurry, widely separated, or omit parts of the room, slow the capture or sample more densely; if too many are near duplicates, sample less densely.

```bash
PASS=IMG_2008
PASS_FRAMES="$RUN/passes/$PASS/frames"
mkdir -p "$PASS_FRAMES" "$IMAGES/$PASS"
ffmpeg -nostdin -hide_banner -i "$VIDEO" -map 0:v:0 -an \
  -vf 'fps=1,scale=1600:-2' -qscale 2 -n \
  "$PASS_FRAMES/frame_%04d.jpg" 2>&1 | tee "$RUN/passes/$PASS/extraction.log"
find "$PASS_FRAMES" -type f -name '*.jpg' | wc -l
sips -g pixelWidth -g pixelHeight "$PASS_FRAMES/frame_0001.jpg"
cp -n "$PASS_FRAMES/"*.jpg "$IMAGES/$PASS/"
open "$PASS_FRAMES"
```

For each later pass, run the same FFmpeg command with its own `$VIDEO`, `$PASS`, `$PASS_FRAMES`, and `$IMAGES/$PASS` directory. Do not reuse `IMG_2008` for a different video. `cp -n` refuses to overwrite an existing destination frame.

### Stage 3 — Review frame sampling and camera consistency

**Working directory:** repository root.<br>
**Reads:** each `passes/<pass-id>/frames/` directory and source metadata.<br>
**Writes:** no data unless the next stage copies reviewed frames.<br>
**Success:** pass paths have visible shared static detail, enough translation/parallax, and no abrupt changes in lens, zoom, orientation, or resolution.<br>
**Failure:** if consecutive frames have no common detail, capture more slowly or sample more densely; if a pass uses another lens/zoom/crop, do not force it into the same-camera workflow below.

Inspect the images visually in Finder/Preview (the `open` command above) and compare the pass starts, ends, and shared room areas. Prefer several shared, textured viewpoints across passes rather than relying only on matching clip boundaries. The exact overlap percentage is scene-dependent; a percentage is not a COLMAP guarantee.

For the stock Nerfstudio 1.1.5 converter, the safe recommendation is to capture every pass with the same physical camera, lens, zoom, resolution, and crop so a single calibrated camera is appropriate. If the passes have different camera intrinsics or camera models, stop and validate a per-frame-intrinsics conversion separately; do not use `--ImageReader.single_camera 1` to conceal a real difference.

### Stage 4 — Build one shared image set without losing names

**Working directory:** repository root.<br>
**Reads:** individual per-pass frame directories.<br>
**Writes:** `nerfstudio-data/images/<pass-id>/`.<br>
**Success:** all images exist under unique relative paths and the source-specific names remain recognizable.<br>
**Failure:** duplicate filenames are safe only when they remain in different pass subdirectories; never flatten them into one directory.

The first pass copy is in Stage 2. Repeat that copy for each other pass:

```bash
PASS=<pass-id>
PASS_FRAMES="$RUN/passes/$PASS/frames"
mkdir -p "$IMAGES/$PASS"
cp -n "$PASS_FRAMES/"*.jpg "$IMAGES/$PASS/"
find "$IMAGES" -type f -name '*.jpg' | sort
```

COLMAP identifies images by their paths relative to `--image_path`. Nerfstudio 1.1.5 writes frame paths as `images/<COLMAP-image-name>`. Keeping the `images` tree and pass prefixes intact preserves the frame-to-pose mapping through conversion.

### Stage 5 — Extract features once into a fresh shared COLMAP database

**Working directory:** repository root.<br>
**Reads:** all images under `"$IMAGES"`.<br>
**Writes:** the new `"$DB"` with image names, one shared camera, keypoints, and descriptors.<br>
**Success:** COLMAP reports every intended image and one camera for same-lens passes.<br>
**Failure:** stop on missing images, unexpected camera count, or feature-extraction errors; confirm all pass images use the same calibration before changing camera settings.

```bash
test ! -e "$DB"
colmap feature_extractor \
  --database_path "$DB" \
  --image_path "$IMAGES" \
  --ImageReader.camera_model SIMPLE_RADIAL \
  --ImageReader.single_camera 1 \
  --SiftExtraction.use_gpu 0 \
  --SiftExtraction.max_image_size 1600 \
  --SiftExtraction.max_num_features 8192 \
  2>&1 | tee "$RUN/logs/feature-extractor.log"
```

`SIMPLE_RADIAL` is the documented COLMAP starting model for ordinary perspective lenses. Use a fisheye model only when the actual lens is fisheye; use a more complex model only when evidence and calibration support it. The diagnostic used `SIMPLE_RADIAL`, estimated one camera, and completed. Check the installed `colmap feature_extractor -h` before relying on these flags on another COLMAP version.

### Stage 6 — Match across video passes

**Working directory:** repository root.<br>
**Reads:** the single shared database.<br>
**Writes:** image-pair matches and geometrically verified two-view relations in that database.<br>
**Success:** the graph contains verified links within each pass and between every pass that should join the room.<br>
**Failure:** if cross-pass links are absent, increase cross-pass shared views or use a supported global matcher; do not map and train separate final scenes as a substitute.

For one continuous video, the tested bounded command was sequential matching:

```bash
colmap sequential_matcher \
  --database_path "$DB" \
  --SiftMatching.use_gpu 0 \
  --SequentialMatching.overlap 10 \
  2>&1 | tee "$RUN/logs/sequential-matcher.log"
```

For a combined, moderate-size multi-pass set, use exhaustive matching on the union so candidate pairs can cross pass boundaries:

```bash
colmap exhaustive_matcher \
  --database_path "$DB" \
  --SiftMatching.use_gpu 0 \
  2>&1 | tee "$RUN/logs/exhaustive-matcher.log"
```

Exhaustive matching grows quadratically with image count. If the combined set is too large for the measured time/storage budget, use COLMAP sequential matching with loop detection and a compatible vocabulary tree, or `vocab_tree_matcher` with its required vocabulary tree. The installed COLMAP 3.12.6 help exposes these commands/options; a vocabulary tree path was not available or tested here. Do not invent a tree file path. Verify the installed options and obtain the tree from the official COLMAP resources before using that route.

### Stage 7 — Map all passes into one sparse reconstruction

**Working directory:** repository root.<br>
**Reads:** the joint database and the same `"$IMAGES"` tree used by feature extraction.<br>
**Writes:** `"$SPARSE/0"` and, if COLMAP finds disconnected components, potentially additional model directories.<br>
**Success:** a single model contains the intended passes, with measured camera, registered-image, point, and reprojection statistics.<br>
**Failure:** a zero exit status alone is not success; reject a model with missing passes, too few registered images, disconnected components, or unreasonable reprojection error.

```bash
colmap mapper \
  --database_path "$DB" \
  --image_path "$IMAGES" \
  --output_path "$SPARSE" \
  --Mapper.ba_use_gpu 0 \
  2>&1 | tee "$RUN/logs/mapper.log"
find "$SPARSE" -type f -print
```

Analyze every resulting model directory:

```bash
colmap model_analyzer --path "$SPARSE/0" 2>&1 | tee "$RUN/logs/model-analyzer-0.log"
```

Do not train unless all intended passes are registered in the same model and the camera path/coverage has been reviewed visually. Set an explicit project acceptance threshold for registered frames before the full run; a low mean reprojection error from only a small subset is not evidence that the whole scene is valid.

### Stage 8 — Diagnose registration failures

**Working directory:** repository root.<br>
**Reads:** mapper log, model analyzer output, and database.<br>
**Writes:** diagnostic log only.<br>
**Success:** failure cause is tied to measurable coverage, camera, or matching evidence before any retry.<br>
**Failure:** preserve the failed run and create a new uniquely named run for parameter changes.

Use this order:

1. Compare registered image names with all extracted names; check whether every pass appears in the model.
2. Check for blur, repeated/textureless walls, moving objects, auto-exposure changes, or long gaps between sampled views.
3. If sampling is sparse, create a new frame directory at a denser interval (for example 1 fps rather than 0.5 fps); do not overwrite the original frames.
4. Confirm the camera model matches the real lens. Begin with SIMPLE_RADIAL for an ordinary lens; do not add distortion parameters merely to raise the registered count.
5. Confirm matching includes cross-pass pairs. Use a joint exhaustive test on a manageable subset or a vocabulary-tree matcher with a verified tree.
6. Retry mapping in a new run directory. Do not weaken geometric inlier, reprojection, or pose checks merely to make the count pass.

### Stage 9 — Export and verify the COLMAP sparse model

**Working directory:** repository root.<br>
**Reads:** `"$SPARSE/0"`.<br>
**Writes:** a diagnostic text-model export, not a dense model or Gaussian model.<br>
**Success:** the text model contains `cameras.txt`, `images.txt`, and `points3D.txt`; image names and camera intrinsics agree with the database/model analyzer.<br>
**Failure:** if conversion fails, check that the destination directory exists before invoking the installed converter.

```bash
MODEL="$SPARSE/0"
MODEL_TXT="$RUN/diagnostics/model-txt"
mkdir -p "$RUN/diagnostics" "$MODEL_TXT"
colmap model_converter \
  --input_path "$MODEL" \
  --output_path "$MODEL_TXT" \
  --output_type TXT \
  2>&1 | tee "$RUN/logs/model-converter.log"
cat "$MODEL_TXT/cameras.txt"
grep -c '\.jpg$' "$MODEL_TXT/images.txt"
```

The bounded model's final camera line was `SIMPLE_RADIAL`, 1280×720, focal length 1128.8599 px, principal point (640, 360), and radial parameter 0.00617. This calibration and its 0.344 px mean reprojection error describe only the 8 registered images, not a room-quality model.

### Stage 10 — Convert the one COLMAP model to Nerfstudio data

**Working directory:** repository root, with the existing `namma-space` environment activated.<br>
**Reads:** `"$IMAGES"` and `"$DATA/colmap/sparse/0"`.<br>
**Writes:** `"$DATA/transforms.json"`; it skips COLMAP and image copying/downscaling.<br>
**Success:** every frame in `transforms.json` refers to an existing image, and its camera transform is finite.<br>
**Failure:** stop if the converter reports missing COLMAP files or if any frame path is missing; do not train on a partial conversion.

The command below follows the Nerfstudio 1.1.5 source defaults: the model path is relative to `--output-dir`, and the converter prefixes COLMAP image names with `images/`. It was source-checked but could not be executed in this WSL environment because Nerfstudio is absent:

```bash
ns-process-data images \
  --data "$IMAGES" \
  --output-dir "$DATA" \
  --skip-colmap \
  --skip-image-processing \
  --colmap-model-path colmap/sparse/0 \
  2>&1 | tee "$RUN/logs/ns-process-data.log"
```

Validate the produced JSON and files before training:

```bash
python - "$DATA" <<'PY'
import json
import math
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
data = json.loads((root / "transforms.json").read_text())
frames = data.get("frames", [])
assert frames, "transforms.json has no frames"
for frame in frames:
    image = (root / frame["file_path"]).resolve()
    assert image.is_relative_to(root) and image.is_file(), f"missing/unsafe image: {image}"
    matrix = frame["transform_matrix"]
    assert len(matrix) == 4 and all(len(row) == 4 for row in matrix)
    assert all(math.isfinite(float(value)) for row in matrix for value in row)
print(f"validated_frames={len(frames)}")
PY
```

### Stage 11 — Check the actual Gaussian backend before training

**Working directory:** repository root and the intended training host.<br>
**Reads:** installed PyTorch, Nerfstudio, and gsplat.<br>
**Writes:** no project data.<br>
**Success:** for Splatfacto, `torch.cuda.is_available()` is true and the host's supported CUDA/gsplat rasterizer is available.<br>
**Failure:** on this Mac/MPS stack, stop Splatfacto here; use a verified CUDA host or report the Gaussian-training blocker.

```bash
conda activate namma-space
python -c 'import torch; print(torch.__version__, "MPS", torch.backends.mps.is_available(), "CUDA", torch.cuda.is_available())'
ns-train splatfacto --help
```

`--machine.device-type mps` is not a Gaussian-backend compatibility test. The repository's current Mac route is Nerfacto-on-MPS and exports a point cloud, not a splat. If using a CUDA host, copy the validated dataset there without changing `transforms.json` or image names, then record hashes on both ends.

### Stage 12 — Run a short CUDA Splatfacto smoke test

**Working directory:** repository root on the CUDA training host.<br>
**Reads:** the verified combined dataset.<br>
**Writes:** a new smoke-test config, log, and checkpoint under `"$RUN/training/smoke"`.<br>
**Success:** training starts on CUDA, reaches the configured final step, and writes a real checkpoint. Inspect the checkpoint and viewer output before full training.<br>
**Failure:** stop and retain the log/checkpoint; do not silently switch to NeRF, CPU, or MPS and call it a Gaussian result.

```bash
SMOKE="$RUN/training/smoke"
mkdir -p "$SMOKE"
ns-train splatfacto \
  --data "$DATA" \
  --output-dir "$SMOKE" \
  --experiment-name large-room-smoke \
  --max-num-iterations 1000 \
  --machine.device-type cuda \
  2>&1 | tee "$RUN/logs/splatfacto-smoke.log"
find "$SMOKE" -type f \( -name '*.ckpt' -o -name 'config.yml' \) -print
```

This command is a CUDA-host procedure, not an executed command in this session. Verify actual installed help before relying on it. Do not begin the longer run unless the smoke checkpoint exists and the registered poses/initialization are plausible.

### Stage 13 — Train one unified Gaussian Splat

**Working directory:** repository root on the CUDA training host.<br>
**Reads:** the one validated combined dataset and fresh Splatfacto run configuration.<br>
**Writes:** checkpoints, configuration, metrics, and logs in `"$RUN/training/full"`.<br>
**Success:** a usable final checkpoint exists, the training config records the actual data path/device/iterations, and training covers the whole shared scene.<br>
**Failure:** preserve partial checkpoints and logs; resume only from a checkpoint belonging to this run and the same dataset/configuration.

```bash
FULL="$RUN/training/full"
mkdir -p "$FULL"
ns-train splatfacto \
  --data "$DATA" \
  --output-dir "$FULL" \
  --experiment-name large-room-unified \
  --max-num-iterations 20000 \
  --machine.device-type cuda \
  2>&1 | tee "$RUN/logs/splatfacto-full.log"
find "$FULL" -type f -name '*.ckpt' -print
find "$FULL" -type f -name 'config.yml' -print
```

20,000 iterations is a target, not a quality guarantee or a measured runtime. Splatfacto's GPU memory and time depend on image resolution, image count, scene content, and backend. Nerfstudio's documentation estimates about 6 GB for default Splatfacto and about 12 GB for `splatfacto-big`; those are CUDA-oriented estimates, not evidence that an Apple MPS device can run them.

### Stage 14 — Export and validate the final PLY

**Working directory:** repository root on the CUDA training host.<br>
**Reads:** the final run's `config.yml` and checkpoint.<br>
**Writes:** a new PLY under `"$RUN/exported-models"`.<br>
**Success:** export exits zero, file size is non-zero, and the header includes Gaussian properties required by the Namma-Space viewer.<br>
**Failure:** preserve config/checkpoints and export log; do not copy a partial or point-cloud PLY into the Gaussian model path.

```bash
CONFIG="$(find "$FULL" -type f -name config.yml -print -quit)"
test -n "$CONFIG"
mkdir -p "$RUN/exported-models"
python "$REPO/scripts/pipeline/export_model.py" gaussian-splat \
  --load-config "$CONFIG" \
  --output-dir "$RUN/exported-models" \
  2>&1 | tee "$RUN/logs/gaussian-export.log"
PLY="$RUN/exported-models/splat.ply"
test -s "$PLY"
wc -c < "$PLY"
```

The export wrapper initializes PyTorch before Open3D to avoid a documented native import-order crash on macOS; it invokes Nerfstudio's normal exporter. The export command was not run here. Verify the actual output filename with `find "$RUN/exported-models" -type f -print` before continuing.

The viewer registration helper validates Gaussian PLY properties (`x`, `opacity`, `scale_0`, `rot_0`) and atomically updates the manifest. Use a fresh model ID and preserve the current manifest first:

```bash
SCENE_ID="large-room-$(date +%Y%m%d)"
MODEL_DIR="$REPO/namma-space-project/output-models/models/$SCENE_ID"
test ! -e "$MODEL_DIR"
mkdir -p "$MODEL_DIR"
cp -n "$PLY" "$MODEL_DIR/splat.ply"
cp -n "$REPO/apps/viewer/models.json" "$RUN/models.json.before-viewer-register"
python - "$REPO/apps/viewer/models.json" "$SCENE_ID" <<'PY'
import json
import sys
from pathlib import Path

manifest = json.loads(Path(sys.argv[1]).read_text())
if any(model["id"] == sys.argv[2] for model in manifest["models"]):
    raise SystemExit(f"model id already exists: {sys.argv[2]}")
PY
python -c 'from pathlib import Path; from scripts.pipeline.reconstruct import register_model; import sys; register_model(Path("apps/viewer"), sys.argv[1], Path("namma-space-project/output-models/models") / sys.argv[1] / "splat.ply", "splatfacto")' "$SCENE_ID"
```

### Stage 15 — Verify the existing browser viewer

**Working directory:** repository root.<br>
**Reads:** the newly registered manifest entry and PLY.<br>
**Writes:** only normal viewer process output.<br>
**Success:** static requests succeed and the model renders in a desktop WebGL2 browser; inspect the full room, holes, floating geometry, and navigation manually.<br>
**Failure:** check the browser console, asset URL, PLY properties, and viewer memory; do not claim success based only on an HTTP 200 response.

```bash
./start-viewer.sh --port 8081
```

In another terminal:

```bash
curl -fI "http://127.0.0.1:8081/"
curl -fI "http://127.0.0.1:8081/models/$SCENE_ID/splat.ply"
open "http://127.0.0.1:8081/viewer.html?model=$SCENE_ID"
```

The local viewer port and route are documented in the repository. No new PLY was generated or loaded by this task, so the new-model browser stage remains unverified.

## 5. Bounded `IMG_2008.MOV` test results

All test outputs are under the ignored path:

```text
namma-space-project/.work/large-room-runbook-20261027/IMG_2008/
```

| Stage                                | Result                                    | Measured evidence                                                                                                                                   |
| ------------------------------------ | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source video                         | Passed                                    | FFprobe exit 0; HEVC Main 10, 3840×2160, nominal 24 fps, 127.503333 s, 410,456,027 bytes                                                            |
| Frame extraction attempt 1           | Failed                                    | Exit 234; WSL argument forwarding split `-frames:v`; 0 frames were written                                                                          |
| Frame extraction retry               | Passed                                    | FFmpeg exit 0; `fps=1/2`, 1280×720, 64 JPEGs, 16,528,948 bytes; FFmpeg log elapsed 35.97 s                                                          |
| Frame inspection                     | Passed, but invalidates room premise      | Opened first, middle, and last samples; they show an outdoor bench/tabletop and laptop, not an indoor room                                          |
| COLMAP SIFT feature extraction       | Passed                                    | Exit 0; 64/64 images in 2m 1s; one SIMPLE_RADIAL camera; 1280×720; initial focal estimate 1536 px                                                   |
| COLMAP sequential matching           | Passed                                    | Exit 0 in 1m 42s; 321 image pairs, 26,967 raw matches, 20,877 verified inliers across 321 geometries                                                |
| COLMAP mapping                       | Command passed; reconstruction inadequate | Exit 0 in 38s; mapper log repeatedly discarded candidate models for insufficient size/bad initial pair and eventually reported no good initial pair |
| Sparse model analysis                | Inadequate coverage                       | 8/64 registered images, 488 points, 1,579 observations, mean track length 3.236, mean reprojection error 0.344460 px                                |
| Registered image spread              | Inadequate                                | The 8 registered frames are `frame_0029`–`frame_0032` and `frame_0061`–`frame_0064`; 56 images were not registered                                  |
| Sparse text conversion               | Passed after correction                   | First exit 6 because `model_converter` requires the output directory to exist; created the directory and reran successfully                         |
| Final camera parameters              | Measured for the 8-image model only       | SIMPLE_RADIAL, 1280×720, focal 1128.8599 px, principal point (640,360), radial parameter 0.0061700                                                  |
| Nerfstudio conversion                | Not run                                   | `ns-process-data` is absent from WSL; command source was checked against Nerfstudio v1.1.5                                                          |
| MPS/CUDA training                    | Not run                                   | WSL Python has no torch or Nerfstudio; WSL exposes an RTX 3050 but its COLMAP build is without CUDA                                                 |
| Splatfacto checkpoint / PLY / viewer | Not run                                   | No Gaussian training, export, registration, or new-model render was attempted                                                                       |

The low registered-image count is the stop condition. The mean reprojection error is not a success metric when only 8 of 64 sampled images registered. The observed result is consistent with overly sparse sampling and/or weak initialization/overlap in this clip; it does not establish a room-scale COLMAP result. Because the clip is not a room, no denser retry was made. Do not spend room-training resources on this source unless its actual intended scene is confirmed.

## 6. Important commands actually executed

These are the relevant environment and reconstruction commands from the bounded diagnostic. WSL commands below were executed from PowerShell; their Linux paths identify the actual files. Logs are retained under the test directory above.

| Command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Exit | Result                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---: | ------------------------------------------------------------------------------------------ |
| `wsl.exe -d Ubuntu -- ffprobe -v error -show_entries format=filename,format_name,duration,size:stream=index,codec_name,profile,width,height,r_frame_rate,avg_frame_rate,nb_frames:stream_tags=rotate:stream_side_data=rotation -of json /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/input-videos/IMG_2008.MOV`                                                                                                                                                             |    0 | Source metadata recorded                                                                   |
| `wsl.exe -d Ubuntu -- ffmpeg -nostdin -hide_banner -loglevel info -i /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/input-videos/IMG_2008.MOV -vf fps=1/2,scale=1280:-2 -frames:v 64 -q:v 2 -n /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/frames/frame_%04d.jpg`                                                                                                                                                   |  234 | Failed because WSL argument forwarding delivered the option incorrectly; no images created |
| `wsl.exe -d Ubuntu -- ffmpeg -nostdin -hide_banner -loglevel info -i /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/input-videos/IMG_2008.MOV -map 0:v:0 -an -vf fps=1/2,scale=1280:-2 -qscale 2 -n /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/frames/frame_%04d.jpg`                                                                                                                                              |    0 | Corrected extraction; 64 frames, 1280×720                                                  |
| `wsl.exe -d Ubuntu -- colmap feature_extractor --database_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/database.db --image_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/frames --ImageReader.camera_model SIMPLE_RADIAL --ImageReader.single_camera 1 --SiftExtraction.use_gpu 0 --SiftExtraction.max_image_size 1280 --SiftExtraction.max_num_features 8192` |    0 | 64 images processed                                                                        |
| `wsl.exe -d Ubuntu -- colmap sequential_matcher --database_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/database.db --SiftMatching.use_gpu 0 --SequentialMatching.overlap 10`                                                                                                                                                                                                                                               |    0 | Pair matching completed                                                                    |
| `wsl.exe -d Ubuntu -- colmap mapper --database_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/database.db --image_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/frames --output_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/sparse --Mapper.ba_use_gpu 0`                                         |    0 | Process exited normally but yielded only 8 registered images                               |
| `wsl.exe -d Ubuntu -- colmap model_analyzer --path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/sparse/0`                                                                                                                                                                                                                                                                                                                        |    0 | Measured 8 images, 488 points, 0.344460 px mean reprojection error                         |
| `wsl.exe -d Ubuntu -- colmap model_converter --input_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/sparse/0 --output_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/sparse-txt --output_type TXT`                                                                                                                                                                |    6 | Failed because output directory did not exist                                              |
| `wsl.exe -d Ubuntu -- colmap model_converter --input_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/sparse/0 --output_path /mnt/c/Users/vakka/Desktop/Namma-Space/namma-space-project/.work/large-room-runbook-20261027/IMG_2008/sparse-txt --output_type TXT` (after `mkdir` of the destination)                                                                                                                             |    0 | Text model files created and camera parameters inspected                                   |
| `wsl.exe -d Ubuntu -- python3 -c 'import torch'`                                                                                                                                                                                                                                                                                                                                                                                                                                          |    1 | `ModuleNotFoundError: No module named 'torch'`                                             |
| `wsl.exe -d Ubuntu -- nvidia-smi`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |    0 | RTX 3050 Laptop GPU, 6,144 MiB; this does not supply the missing Python/gsplat stack       |

The first SQLite statistics query also failed because it queried a nonexistent `num_inliers` column. COLMAP 3.12.6 stores verified inlier count in `two_view_geometries.rows`; the corrected query reported 321 pairs and 20,877 verified inliers. No package installation, training, model export, viewer update, source-video change, or change to the existing PLY occurred.

## 7. Troubleshooting and recovery

| Symptom                                                       | Evidence to inspect                                               | Next action                                                                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| FFmpeg reports an unknown auxiliary audio stream              | FFprobe stream list and FFmpeg log                                | Select `-map 0:v:0 -an`; preserve the source video                                                                 |
| Too few COLMAP images register                                | `model_analyzer`, mapper log, and per-pass image names            | Increase sampling density in a fresh run; inspect blur/overlap; verify camera/lens settings and cross-pass matches |
| Each pass maps, but the combined model splits                 | Model directory count and cross-pass geometries                   | Add visual overlap and joint matches; use a single mapper on the connected image graph                             |
| `model_merger` cannot align models                            | Shared registered images/observations and model coordinate frames | Do not merge unrelated frames; rerun joint mapping or add valid correspondences/control                            |
| `transforms.json` omits images or points to missing files     | JSON `frames[].file_path`, image tree, and COLMAP `images.txt`    | Preserve relative pass prefixes and use the exact images root for COLMAP and Nerfstudio                            |
| Splatfacto rejects MPS or cannot load gsplat kernels          | PyTorch backend check and gsplat error                            | Stop on Mac; use a supported CUDA host or a separately validated Metal-native Gaussian stack                       |
| CUDA smoke exits before a checkpoint                          | Full log, CUDA visibility, gsplat import/build error, free VRAM   | Stop; repair only the CUDA environment on the intended training host; do not relabel Nerfacto output as a splat    |
| Existing model appears in the viewer but the new one does not | Manifest entry, asset URL, server log, browser console            | Confirm the new ID is unique, register the Gaussian PLY, and inspect its exact HTTP URL and PLY header             |

Never delete or reuse the preserved COLMAP database, model, source video, existing checkpoint, or PLY while investigating. For changed sampling or matcher settings, create a new unique run directory and retain the previous logs.

## 8. Disk, memory, and quality checks

- The source video is 410,456,027 bytes. The bounded 64-frame 1280×720 sample used 16,528,948 bytes. Full-resolution images, additional passes, database files, training checkpoints, and exports need separate space; measure them rather than extrapolating from a short sample.
- The Windows volume had 61 GiB free during this test. On the Mac, check `df -h "$REPO"` and leave room for source copies, frames, COLMAP databases, training checkpoints, and the exported PLY.
- COLMAP exhaustive matching grows quadratically with image count. Keep the initial room-wide sample manageable, measure matching time, and only then increase frame density or switch to vocabulary-tree candidate matching.
- The user's 36 GB system RAM is not verified by this session. Check `sysctl -n hw.memsize` on the Mac. Memory pressure from full-resolution training is not the same as CUDA VRAM availability.
- A prior 10-step MPS NeRF smoke test used only 20 pre-posed 320×180 images and 256 rays per batch. Its timing is not a Splatfacto throughput estimate or a room-quality result.
- Inspect reconstruction coverage before spending training time. More iterations cannot repair a disconnected camera graph, wrong intrinsics, blurred frames, or missing room views.

## 9. Executed, failed, and unverified outcomes

### Executed successfully in this session

- Located `IMG_2008.MOV`, checked its metadata, and computed its SHA-256.
- Extracted and visually inspected a bounded 64-frame sample without changing the source.
- Ran CPU COLMAP feature extraction, sequential matching, mapping, model analysis, and model text conversion.
- Verified that only 8 of 64 images registered and recorded the camera/point/reprojection statistics.
- Checked the relevant COLMAP 3.12.6 help for feature extraction, sequential/exhaustive/vocabulary-tree matching, mapping, image registration, model analysis, model merging, and conversion.
- Inspected Nerfstudio 1.1.5 converter source for `--skip-colmap`, `--skip-image-processing`, `--colmap-model-path`, and the `images/<name>` transforms mapping.
- Recorded and rechecked the source SHA-256 during/after extraction; the two available readings matched. No pre-run digest was captured, so this is not a strict pre/post hash comparison. FFmpeg treated the source as input only.

### Failed or inadequate

- The first FFmpeg invocation failed through WSL argument forwarding; the corrected invocation succeeded.
- The first COLMAP text conversion failed because its output directory was absent; creating the directory and rerunning succeeded.
- The database's first inlier query used an invalid column name; querying `two_view_geometries.rows` succeeded.
- COLMAP mapping returned exit 0 but registered only 8/64 images. This is an inadequate reconstruction, not a successful room result.
- The discovered video depicts an outdoor tabletop scene, so it is not a valid large-room capture test.

### Not run or not verified

- No live Apple Silicon/M5 Max session was available from this Windows/WSL workspace; current Mac hardware, RAM, and installed versions were not rechecked.
- No fresh Nerfstudio dataset conversion was run; `ns-process-data` is not installed in WSL.
- No multi-video joint reconstruction or cross-pass alignment was executed.
- No Splatfacto/gsplat training, checkpoint, Gaussian PLY export, manifest update, or new-model render was attempted.
- No final room coverage, quality, metric scale, or runtime is claimed.

## 10. Official references

- [COLMAP command-line interface](https://colmap.github.io/cli.html)
- [COLMAP tutorial: sparse reconstruction and capture guidance](https://colmap.github.io/tutorial.html)
- [COLMAP feature extraction and matching](https://colmap.github.io/features.html)
- [COLMAP FAQ: camera-model selection and reconstruction options](https://colmap.github.io/faq.html)
- [Nerfstudio data conventions](https://docs.nerf.studio/quickstart/data_conventions.html)
- [Nerfstudio `ns-process-data` reference](https://docs.nerf.studio/reference/cli/ns_process_data.html)
- [Nerfstudio v1.1.5 COLMAP-to-dataset converter source](https://github.com/nerfstudio-project/nerfstudio/blob/v1.1.5/nerfstudio/process_data/colmap_converter_to_nerfstudio_dataset.py)
- [Nerfstudio Splatfacto method and export documentation](https://docs.nerf.studio/nerfology/methods/splat.html)
- [gsplat documentation](https://docs.gsplat.studio/main/index.html)
- [PyTorch MPS backend notes](https://docs.pytorch.org/docs/stable/notes/mps.html)
- Repository-specific entry points: [README](../README.md), [reconstruction runner](../scripts/pipeline/reconstruct.py), [reproduction guide](./REPRODUCTION.md), [capture SOP](./capture_sop.md), and [training environment record](../config/environment-observed.txt).

## 11. Adding the remaining video passes

1. Find each actual source path; do not assume filenames or locations. Record each file's metadata and hash in its own `passes/<pass-id>/` directory.
2. Extract each pass separately and inspect its frames. Use stable pass IDs in directory names and retain the original frame filename within each directory.
3. Copy frames into the one `nerfstudio-data/images/<pass-id>/` tree. Confirm that no pass was flattened or omitted.
4. Use one fresh COLMAP database for the whole union. Match cross-pass imagery, then run one mapper. Do not train per-pass final splats.
5. Require every intended pass to appear in the same connected sparse model. Review the camera trajectory and static room coverage, not just mapper exit status.
6. Convert that one model to one Nerfstudio dataset and validate every referenced image and transform.
7. Since the Mac's documented stack supports MPS Nerfacto but not CUDA gsplat, transfer the verified combined dataset to a supported CUDA training host for Splatfacto, or stop and report that Gaussian training remains blocked.
8. Smoke-test, train one shared Gaussian model, export one PLY, register a unique model ID, and inspect the actual browser render before declaring the room model complete.

No commands in this runbook claim that these remaining passes, training stages, or viewer validation have already been performed.

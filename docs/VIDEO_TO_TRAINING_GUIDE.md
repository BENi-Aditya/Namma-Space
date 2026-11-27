# Video processing to training: step-by-step commands

This guide covers a **single video** from source inspection through extracted images, COLMAP camera poses, and model training. The supported Nerfstudio video processor extracts the sampled frames itself, then runs COLMAP and writes `transforms.json`. Do not first extract a second frame set with a separate FFmpeg command and assume the processor will reuse it.

The commands below are Bash commands for Linux, WSL, or macOS, run from the repository root. They use a new run ID and refuse to reuse existing output folders.

## What this pipeline produces

1. FFprobe reads the source video's duration, frame rate, and frame count.
2. `ns-process-data video` samples frames, performs COLMAP feature matching and mapping, and creates a Nerfstudio dataset with camera poses.
3. You validate the actual extracted/registered frame count and camera transforms.
4. `ns-train` trains the selected method from that dataset.

The target is calculated by the supported pipeline policy: request at least **1,001 frames** if the source contains them, otherwise approximately **8 frames per second** for longer clips, capped at the source frame count. A source containing fewer than 1,001 frames cannot provide that many unique frames.

More frames require more extraction time, COLMAP work, storage, and training memory. A higher frame count does not guarantee better reconstruction: use sharp frames with useful viewpoint changes and inspect registered poses before training.

## 1. Activate and check the environment

Activate the environment that has Nerfstudio, PyTorch, FFmpeg, FFprobe, and COLMAP installed. Do not install or upgrade packages just because these checks fail; first confirm you are in the intended environment.

```bash
conda activate namma-space

python --version
python -c "import torch; print('torch', torch.__version__); print('CUDA available:', torch.cuda.is_available()); print('MPS available:', hasattr(torch.backends, 'mps') and torch.backends.mps.is_available())"
ns-process-data video --help
ns-train --help
ffmpeg -version | head -n 2
ffprobe -version | head -n 1
colmap -h
```

The currently checked Windows/WSL Python installation was previously observed without PyTorch and Nerfstudio. If `ns-process-data` or `ns-train` is missing, stop and activate the actual project environment or provision a supported environment before continuing.

## 2. Select a source video and a new run ID

Set `VIDEO` to the path of the video you actually intend to process. The example uses the repository's local `IMG_2008.MOV`; replace it when working with another capture.

```bash
VIDEO="$PWD/namma-space-project/input-videos/IMG_2008.MOV"
RUN_ID="img2008-training-$(date +%Y%m%d-%H%M%S)"
WORK="$PWD/namma-space-project/.work"
DATA="$WORK/$RUN_ID"
TRAIN="$WORK/training-$RUN_ID"

test -f "$VIDEO" || { echo "Video not found: $VIDEO" >&2; exit 1; }
test ! -e "$DATA" || { echo "Dataset output already exists: $DATA" >&2; exit 1; }
test ! -e "$TRAIN" || { echo "Training output already exists: $TRAIN" >&2; exit 1; }
printf 'Video: %s\nRun ID: %s\nDataset: %s\nTraining output: %s\n' \
  "$VIDEO" "$RUN_ID" "$DATA" "$TRAIN"
```

These checks are intentional. Choose a different `RUN_ID` rather than deleting or overwriting an earlier run.

## 3. Inspect the video and calculate the frame target

Print useful video metadata:

```bash
ffprobe -v error -select_streams v:0 \
  -show_entries format=duration,size:stream=codec_name,width,height,avg_frame_rate,r_frame_rate,nb_frames,duration \
  -of json "$VIDEO"
```

Calculate the same target used by `scripts/pipeline/reconstruct.py`. This command reads FFprobe JSON and prints duration, source-frame count, and target:

```bash
FRAME_PLAN="$(
  ffprobe -v error -select_streams v:0 \
    -show_entries format=duration:stream=avg_frame_rate,r_frame_rate,nb_frames,duration \
    -of json "$VIDEO" |
  python -c '
import json, math, sys
from fractions import Fraction

metadata = json.load(sys.stdin)
streams = metadata.get("streams", [])
if not streams:
    raise SystemExit("FFprobe found no video stream")
stream = streams[0]
duration_values = (stream.get("duration"), metadata.get("format", {}).get("duration"))
duration_value = next((value for value in duration_values if value and value != "N/A"), None)
if duration_value is None:
    raise SystemExit("FFprobe did not report video duration")
duration = float(duration_value)

rate = None
for candidate in (stream.get("avg_frame_rate"), stream.get("r_frame_rate")):
    try:
        value = float(Fraction(candidate))
    except (ValueError, ZeroDivisionError, TypeError):
        continue
    if math.isfinite(value) and value > 0:
        rate = value
        break
if rate is None:
    raise SystemExit("FFprobe did not report a valid frame rate")

reported = stream.get("nb_frames")
source_frames = int(reported) if reported and reported != "N/A" else math.ceil(duration * rate)
if source_frames <= 0 or duration <= 0:
    raise SystemExit("Invalid video duration or frame count")
target = min(source_frames, max(1001, math.ceil(duration * 8)))
print(f"{duration:.3f} {source_frames} {target}")
'
)" || exit 1

read -r DURATION_SECONDS SOURCE_FRAMES TARGET_FRAMES <<< "$FRAME_PLAN"
printf 'Duration: %s seconds\nSource frames: %s\nFrames to request: %s\n' \
  "$DURATION_SECONDS" "$SOURCE_FRAMES" "$TARGET_FRAMES"
```

For example, the locally inspected `IMG_2008.MOV` is about 127.5 seconds and has 3,060 source frames, so the target is **1,021**. The target is a sampling goal, not a guarantee that COLMAP can register every sampled image.

## 4. Extract frames and build the camera-pose dataset

Create a new dataset output folder and run Nerfstudio's video processor:

```bash
mkdir -p "$WORK"
ns-process-data video \
  --data "$VIDEO" \
  --output-dir "$DATA" \
  --num-frames-target "$TARGET_FRAMES" \
  --matching-method sequential \
  --no-gpu
```

This step handles frame extraction internally. It also runs COLMAP feature extraction, sequential feature matching, sparse camera reconstruction, and Nerfstudio transform generation. The `--no-gpu` option keeps this COLMAP processing path on CPU; it does not select the later training device.

The resulting data directory should contain `transforms.json`, image files (commonly under `images/`), and COLMAP outputs such as `colmap/`. A successful command exit alone is not enough: inspect the registered image count and camera poses below.

## 5. Verify extracted images and registered poses

Count the frames included in the generated Nerfstudio transforms:

```bash
python -c "import json; from pathlib import Path; p=Path('$DATA/transforms.json'); d=json.loads(p.read_text()); print('Registered frames:', len(d.get('frames', []))); print('Image directory entries:', sum(1 for x in (Path('$DATA')/'images').rglob('*') if x.is_file()) if (Path('$DATA')/'images').exists() else 'images/ not present')"
```

Run the repository pose validator. It requires at least 20 frames, finite 4×4 camera transforms, and an existing image for every frame path:

```bash
python -c "import importlib.util; from pathlib import Path; p=Path('scripts/pipeline/reconstruct.py'); s=importlib.util.spec_from_file_location('reconstruct', p); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); print('Validated registered frames:', m.validate_poses(Path('$DATA')))"
```

Before training, inspect representative images and camera coverage. Stop and diagnose the capture or COLMAP result if only a small fraction of images registered, poses are clustered in one area, images are blurred, or the camera path is discontinuous. A low reprojection error by itself does not prove complete room coverage.

## 6. Train a model

Choose **one** training command below. The `TRAIN` output folder must be new, as checked in Step 2.

### Option A — Nerfacto

Nerfacto is a NeRF method. On an Apple Silicon environment, use MPS only if the installed PyTorch reports MPS available. The project runner's conservative MPS settings are shown here:

```bash
ns-train nerfacto \
  --data "$DATA" \
  --output-dir "$TRAIN" \
  --experiment-name "$RUN_ID" \
  --max-num-iterations 7000 \
  --machine.device-type mps \
  --vis tensorboard \
  --logging.local-writer.max-log-size 0 \
  --mixed-precision False \
  --pipeline.model.implementation torch \
  --pipeline.datamanager.train-num-rays-per-batch 2048
```

If using a different device, replace `mps` with a device supported by that environment and verify it first. Nerfacto exports a **point cloud**, not a Gaussian Splat.

### Option B — Splatfacto (Gaussian Splat)

The installed Splatfacto/gsplat stack requires CUDA. Use this only when PyTorch reports CUDA available and the installed gsplat backend works in the same environment. MPS does not make a CUDA-only gsplat backend run on Metal.

```bash
ns-train splatfacto \
  --data "$DATA" \
  --output-dir "$TRAIN" \
  --experiment-name "$RUN_ID" \
  --max-num-iterations 20000 \
  --machine.device-type cuda \
  --vis tensorboard \
  --logging.local-writer.max-log-size 0
```

If the CUDA/gsplat check fails, do not switch to `--device mps` and call the result a Splatfacto model. Use a supported CUDA machine/environment or explicitly choose Nerfacto and understand that its output is a point cloud.

## 7. Check that training produced a checkpoint

After training exits, find its configuration and checkpoints:

```bash
find "$TRAIN" -type f \( -name config.yml -o -name '*.ckpt' \) -print
```

Verify that at least one checkpoint exists before calling training successful:

```bash
find "$TRAIN" -type f -name '*.ckpt' -print -quit | grep -q . \
  && echo "Checkpoint found" \
  || { echo "No checkpoint found under $TRAIN" >&2; exit 1; }
```

Training checkpoints usually appear beneath an experiment/timestamp directory inside `"$TRAIN"`. Preserve the full path and config path for a later export. This guide ends at training; it does not export a PLY or register a model in the viewer.

## One-command supported runner

If you do not need a pause between COLMAP processing and training, the supported runner performs both stages and then exports/registers the selected method. It prints a dry run first; inspect paths, frame target, method, and device before adding `--execute`.

```bash
python scripts/pipeline/reconstruct.py "$VIDEO" "$RUN_ID" \
  --method nerfacto --device mps --iterations 7000
```

After reviewing the dry-run commands and confirming the selected environment/device:

```bash
python scripts/pipeline/reconstruct.py "$VIDEO" "$RUN_ID" \
  --method nerfacto --device mps --iterations 7000 --execute
```

For CUDA Splatfacto, use `--method splatfacto --device cuda` and an appropriate iteration count instead. Do not launch the integrated runner if either its dataset, training, or export destination already exists. The runner intentionally refuses to overwrite an existing run ID.

## Troubleshooting checkpoints

| Symptom | What to check next |
|---|---|
| `ns-process-data` or `ns-train` is not found | Confirm the intended Conda environment is active and rerun the Step 1 checks. |
| FFprobe reports no frame count | The target calculator estimates source frames from duration times frame rate; verify those metadata fields are valid. |
| Nerfstudio extracts many images but few register | Inspect sharpness, repeated/near-identical frames, motion blur, viewpoint overlap, and COLMAP logs before training. |
| Fewer than 20 registered frames | The supported validator rejects the dataset. Improve capture/sampling or diagnose COLMAP; do not lower the guard just to proceed. |
| CUDA unavailable or gsplat import/training fails | Stop before a long job; verify PyTorch CUDA and gsplat in the same environment. Do not claim MPS supports Splatfacto. |
| Training exits without a checkpoint | Preserve the complete logs/output directory and diagnose the first error; do not treat a config file alone as a trained model. |
| Output path already exists | Choose a fresh `RUN_ID`; do not delete an earlier dataset or checkpoint to reuse its name. |

## References

- Supported runner: `scripts/pipeline/reconstruct.py`
- Supported commands and safety notes: `scripts/README.md`
- Environment and pipeline overview: `docs/REPRODUCTION.md`
- Multi-video shared-COLMAP strategy and detailed diagnostics: `docs/IMG_2008_LARGE_ROOM_RECONSTRUCTION_RUNBOOK.md`

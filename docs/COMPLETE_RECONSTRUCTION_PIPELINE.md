# Complete reconstruction pipeline: capture to viewer

This is the single end-to-end reference for turning a room walkthrough (video
or stills) into a Gaussian-splat model registered in the viewer, using the
workflow actually validated on the remote GPU server across the Auditorium,
Kitchen, Large Room, and New Room runs. It supersedes ad-hoc fixed-FPS
extraction and the older local/Mac/MPS guide (`docs/VIDEO_TO_TRAINING_GUIDE.md`)
for anything run on the shared remote box.

Pipeline shape:

```
capture (video or stills)
   -> [video only, optional] stabilize/enhance (vidstab + unsharp)
   -> [video only] frame selection (OpenCV sharpness + overlap analysis)
   -> [video only] full-res frame extraction
   -> COLMAP (camera pose recovery)
   -> Splatfacto training (GPU)
   -> export to PLY
   -> transfer to local repo + register in apps/viewer/models.json
   -> verify in the viewer
```

---

## 0. Capture

Quality in = quality out. No step below can invent coverage that was never
filmed. See `docs/capture_sop.md` for the full "Spiral Scan" method. The
short version for a room of any real size:

- Three height passes: eye-level perimeter, tilted up 30-45° (ceiling), tilted
  down 30-45° (floor).
- A center-of-room 360° rotation at three heights (crouched/standing/raised)
  — this is what resolves surface orientation and avoids "needle" spike
  artifacts.
- Stop 2-3 seconds at every corner.
- 70-80% overlap between consecutive frames/shots. Under-overlap is the
  single most common cause of low COLMAP registration.
- Scale the time/shot budget to the room: a space 3x an auditorium needs
  roughly 3x the coverage, not the same handful of minutes.

Stills instead of video are a legitimate and often more reliable choice if
motion blur keeps showing up — see the "Stills vs. video" section below.

---

## 1. Environment (remote GPU server)

Shared 4080 Super via a per-container GPU broker:

```bash
ssh root@100.104.120.14
```

Persistent workspace is `/workspace`. GPU-bound work (training, export) must
go through the broker wrapper — never call CUDA tooling directly:

```bash
gpu --vram <GiB> --time <minutes> <command...>
gpu jobs            # list your jobs
gpu attach [<id>]   # re-attach to a running job's live logs
gpu logs <id>       # print a job's logs once
```

COLMAP itself (feature extraction, matching, mapping) runs on CPU (`--no-gpu`)
and does not need the broker — it can be backgrounded directly with `nohup`.

Python env already on `$PATH` in this container:

```bash
export PATH=/workspace/.local/bin:$PATH
python3 --version        # 3.10.12
python3 -c "import cv2; print(cv2.__version__)"   # 4.10.0
```

---

## 1b. Optional: stabilize/enhance the video before frame selection

If handheld shake/jitter is contributing to motion blur, run a 2-pass
`libvidstab` stabilization plus a mild unsharp pass first. This is a genuine,
verified transformation (tested on a 4K clip: output stays 3840x2160, same
frame count), not a cosmetic filter:

**`scripts/pipeline/enhance_video.sh`:**

```bash
#!/usr/bin/env bash
# Stabilize and lightly sharpen a walkthrough video before frame selection.
#
# Usage:
#   scripts/pipeline/enhance_video.sh <input.mp4> <output.mp4> [smoothing] [zoom]
#
# Two-pass libvidstab stabilization (vidstabdetect + vidstabtransform) removes
# hand-shake/jitter, which both reduces motion-blur-like softness from camera
# wobble and makes frame-to-frame ORB/SIFT matching more consistent for
# select_frames_opencv.py and COLMAP downstream. A mild unsharp pass then
# nudges edge contrast back up for feature detection.
#
# This does NOT fix blur baked into a single exposure (fast pans, slow
# shutter in low light) -- only camera-shake-induced softness and jitter.
# If a whole stretch of footage is blurred from a fast pan, no filter here
# or in select_frames_opencv.py can recover it; that needs a slower pass or
# recapture of that stretch.
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <input.mp4> <output.mp4> [smoothing=10] [zoom=3]" >&2
  exit 1
fi

INPUT="$1"
OUTPUT="$2"
SMOOTHING="${3:-10}"   # frames of temporal smoothing; higher = smoother but needs more crop
ZOOM="${4:-3}"         # percent zoom-in to crop stabilization borders; raise if black edges remain

if [ ! -f "$INPUT" ]; then
  echo "Input video not found: $INPUT" >&2
  exit 1
fi

WORKDIR="$(mktemp -d)"
TRANSFORMS="$WORKDIR/transforms.trf"
trap 'rm -rf "$WORKDIR"' EXIT

echo "[1/2] Analysing camera motion (vidstabdetect, shakiness=5 accuracy=15)..."
ffmpeg -y -i "$INPUT" \
  -vf "vidstabdetect=shakiness=5:accuracy=15:result=$TRANSFORMS" \
  -f null - 2>&1 | tail -5

echo "[2/2] Stabilizing (smoothing=$SMOOTHING zoom=$ZOOM%) + mild unsharp..."
ffmpeg -y -i "$INPUT" \
  -vf "vidstabtransform=input=$TRANSFORMS:zoom=$ZOOM:smoothing=$SMOOTHING:crop=black,unsharp=5:5:0.5:5:5:0.0" \
  -c:v libx264 -crf 17 -preset medium -an \
  "$OUTPUT"

echo "Done: $OUTPUT"
```

Run it:

```bash
bash scripts/pipeline/enhance_video.sh \
  /workspace/videos/<source>.mp4 \
  /workspace/videos/<source>_stabilized.mp4
```

Then feed `<source>_stabilized.mp4` into frame selection (step 2) instead of
the raw capture.

**Cost/benefit, honestly:** the transform pass re-encodes the whole video and
runs at roughly 0.4x realtime on 4K footage on this box's CPU (a 6-7 minute
video takes ~15-20 minutes to stabilize). It measurably helps hand-shake
jitter and makes frame-to-frame matching more consistent, but it is **not** a
fix for fast-pan motion blur or genuinely missing coverage — those still need
slower, more deliberate capture (see `docs/capture_sop.md`) or stills.

## 2. Frame selection (video only)

If you captured stills, skip to step 4 — you already have your `images/`
folder.

For video, don't use fixed-FPS extraction (keeps every Nth frame regardless
of sharpness/overlap). Instead, analyse the whole video first and keep only
frames that are sharp and show meaningful, well-matched viewpoint change from
the previously kept frame.

**`scripts/pipeline/select_frames_opencv.py`:**

```python
#!/usr/bin/env python3
"""Adaptive, quality-first frame selection for COLMAP/Splatfacto training.

Replaces fixed-FPS or ffmpeg-only frame sampling (see extract-frames.sh) with
an OpenCV pass that analyses the whole video first, then keeps only frames
that are sharp and that show meaningful visual change from the previous kept
frame (via ORB feature matching + homography inlier ratio). This avoids both
redundant near-duplicate frames and large unrecoverable coverage gaps.

Two-stage pipeline:
  1. select_frames_opencv.py <video> <selection.json>   # this script
  2. extract_selected_frames.py <video> <selection.json> <images_dir>

Then run COLMAP / ns-process-data on <images_dir> as usual.
"""
import argparse
import json
import math
import os
from concurrent.futures import ProcessPoolExecutor, as_completed

import cv2
import numpy as np


def _analyse_chunk(video_path, frame_numbers, fps):
    """Analyse one contiguous slice of frame numbers in a single process.

    Runs in a worker process: opens its own VideoCapture (cv2 captures
    aren't shareable across processes) and does the same per-frame
    sharpness/ORB computation as the original serial loop. Chunks are kept
    contiguous (not interleaved) so each worker's seeks stay local/forward,
    which is cheaper for video decoders than jumping around.
    """
    # OpenCV parallelizes its own ops (Laplacian, resize, ORB) across all
    # cores by default -- confirmed by 'serial' mode still hitting ~1150%
    # CPU on this box. cv2.setNumThreads(1) alone is NOT enough: OpenCV's
    # FFMPEG VideoCapture backend decodes with its own separate thread pool
    # (libavcodec), unaffected by setNumThreads -- confirmed live, workers
    # still showed 120-180% CPU each with only setNumThreads(1) set, driving
    # load average to 144 on a 20-core box and making sshd unresponsive for
    # 30+ minutes. Both layers must be capped so each worker genuinely uses
    # one core; ProcessPoolExecutor provides the only parallelism.
    os.environ['OPENCV_FFMPEG_CAPTURE_OPTIONS'] = 'threads;1'
    cv2.setNumThreads(1)
    cap = cv2.VideoCapture(str(video_path))
    orb = cv2.ORB_create(nfeatures=2500)
    results = []
    for frame_no in frame_numbers:
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_no)
        ok, frame = cap.read()
        if not ok:
            continue
        small = cv2.resize(frame, (960, 540))
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        kp, des = orb.detectAndCompute(gray, None)
        # cv2.KeyPoint isn't picklable, and compare() below only ever reads
        # .pt off a matched keypoint, so cross the process boundary with
        # plain (x, y) points instead of the KeyPoint objects themselves.
        points = np.float32([k.pt for k in kp]) if kp else np.zeros((0, 2), dtype=np.float32)
        results.append({
            'frame': frame_no, 'time': frame_no / fps,
            'sharpness': sharpness, 'features': len(kp),
            'kp': points, 'des': des,
        })
    cap.release()
    return results


def analyse_and_select(video_path, analysis_fps=4.0, max_gap=2.0, min_gap=0.5,
                        min_matches=20, min_inlier_ratio=0.20,
                        min_movement=5.0, max_movement=120.0,
                        hard_gap_multiplier=4.0, min_sharpness_floor=0.0,
                        workers=0):
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f'Cannot open video: {video_path}')
    fps = cap.get(cv2.CAP_PROP_FPS)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.release()
    if fps <= 0 or total <= 0:
        raise RuntimeError(f'Invalid FPS ({fps}) or frame count ({total}) reported for {video_path}')

    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    step = max(1, round(fps / analysis_fps))
    frame_numbers = list(range(0, total, step))

    num_workers = workers if workers > 0 else (os.cpu_count() or 1)
    num_workers = max(1, min(num_workers, len(frame_numbers)))
    chunk_size = max(1, math.ceil(len(frame_numbers) / num_workers))
    chunks = [frame_numbers[i:i + chunk_size] for i in range(0, len(frame_numbers), chunk_size)]

    print(f'Analysing {video_path} (fps={fps:.3f}, frames={total}, step={step}, '
          f'candidates={len(frame_numbers)}, workers={len(chunks)})...', flush=True)

    if len(chunks) == 1:
        candidates = _analyse_chunk(video_path, chunks[0], fps)
        print('Analysed:', len(candidates), flush=True)
    else:
        candidates = []
        with ProcessPoolExecutor(max_workers=len(chunks)) as executor:
            futures = [executor.submit(_analyse_chunk, video_path, chunk, fps) for chunk in chunks]
            for done, future in enumerate(as_completed(futures), start=1):
                candidates.extend(future.result())
                print(f'Analysed chunk {done}/{len(chunks)} ({len(candidates)} frames so far)', flush=True)
        candidates.sort(key=lambda c: c['frame'])

    if not candidates:
        raise RuntimeError('No frames analysed')

    sharp_values = np.array([c['sharpness'] for c in candidates])
    threshold = max(100.0, float(np.percentile(sharp_values, 10)) * 0.65, min_sharpness_floor)

    def compare(a, b):
        result = {'matches': 0, 'inlier_ratio': 0.0, 'movement': 0.0}
        if a['des'] is None or b['des'] is None:
            return result
        pairs = matcher.knnMatch(a['des'], b['des'], k=2)
        good = [p[0] for p in pairs if len(p) == 2 and p[0].distance < 0.75 * p[1].distance]
        result['matches'] = len(good)
        if len(good) < min_matches:
            return result
        pts_a = np.float32([a['kp'][m.queryIdx] for m in good])
        pts_b = np.float32([b['kp'][m.trainIdx] for m in good])
        _, mask = cv2.findHomography(pts_a, pts_b, cv2.RANSAC, 3.0)
        if mask is None:
            return result
        inliers = mask.ravel().astype(bool)
        result['inlier_ratio'] = float(np.mean(inliers))
        if np.any(inliers):
            distances = np.linalg.norm(pts_a[inliers] - pts_b[inliers], axis=1)
            result['movement'] = float(np.median(distances))
        return result

    def is_good(result):
        return (result['matches'] >= min_matches
                and result['inlier_ratio'] >= min_inlier_ratio
                and min_movement <= result['movement'] <= max_movement)

    selected = [next((c for c in candidates if c['sharpness'] >= threshold), candidates[0])]
    rejected_gaps = []
    hard_gap = max_gap * hard_gap_multiplier
    # Sharpest candidate seen since the last selection that still failed the match
    # check against it; used to force a fresh anchor if the stale one never recovers.
    pending_best = None

    print('Selecting frames...', flush=True)
    for i, candidate in enumerate(candidates):
        if candidate['time'] <= selected[-1]['time']:
            continue
        if candidate['sharpness'] < threshold:
            continue
        last = selected[-1]
        gap = candidate['time'] - last['time']
        if gap < min_gap:
            continue
        result = compare(last, candidate)
        if is_good(result):
            candidate.update(result)
            selected.append(candidate)
            pending_best = None
            continue
        if pending_best is None or candidate['sharpness'] > pending_best['sharpness']:
            pending_best = candidate
        if gap >= hard_gap:
            # The stale anchor hasn't matched anything for a long stretch: re-testing
            # every candidate in [last, candidate) against it again would just repeat
            # comparisons that already failed on their own turn (same anchor, same
            # result) at O(gap^2) cost. Force-anchor on the sharpest frame seen in
            # this stretch instead, so later candidates get a fresh, closer reference
            # rather than drifting further from an ever-more-distant "last".
            rejected_gaps.append({
                'start': round(last['time'], 3), 'end': round(pending_best['time'], 3),
                'duration': round(pending_best['time'] - last['time'], 3),
                'reason': 'No candidate matched the anchor for an extended stretch; forced re-anchor',
            })
            selected.append(pending_best)
            pending_best = None
        if (i + 1) % 300 == 0:
            print(f'Checked {i + 1}/{len(candidates)} | selected {len(selected)}', flush=True)

    last = candidates[-1]
    if last['time'] - selected[-1]['time'] >= min_gap:
        r = compare(selected[-1], last)
        if is_good(r):
            last.update(r)
            selected.append(last)
        else:
            rejected_gaps.append({
                'start': round(selected[-1]['time'], 3), 'end': round(last['time'], 3),
                'duration': round(last['time'] - selected[-1]['time'], 3),
                'reason': 'Final frame failed matching checks',
            })

    clean = [{k: v for k, v in item.items() if k not in ('kp', 'des')} for item in selected]
    gaps = [clean[i]['time'] - clean[i - 1]['time'] for i in range(1, len(clean))]

    return {
        'video': str(video_path), 'video_fps': fps, 'duration': total / fps,
        'analysis_fps': analysis_fps, 'candidate_count': len(candidates),
        'sharpness_threshold': threshold, 'selected_count': len(clean),
        'average_gap': float(np.mean(gaps)) if gaps else 0.0,
        'maximum_gap': float(max(gaps)) if gaps else 0.0,
        'rejected_gaps': rejected_gaps, 'selected': clean,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', help='Source video path')
    parser.add_argument('output', help='Where to write the selection JSON')
    parser.add_argument('--analysis-fps', type=float, default=4.0,
                         help='Sampling rate for the first analysis pass (default: 4)')
    parser.add_argument('--max-gap', type=float, default=2.0, help='Seconds; force-fill gaps larger than this')
    parser.add_argument('--min-gap', type=float, default=0.5, help='Seconds; minimum spacing between kept frames')
    parser.add_argument('--min-matches', type=int, default=20)
    parser.add_argument('--min-inlier-ratio', type=float, default=0.20)
    parser.add_argument('--min-movement', type=float, default=5.0)
    parser.add_argument('--max-movement', type=float, default=120.0)
    parser.add_argument('--hard-gap-multiplier', type=float, default=4.0,
                         help='Force a fresh anchor after max-gap * this many seconds of no match (default: 4)')
    parser.add_argument('--min-sharpness-floor', type=float, default=0.0,
                         help='Hard lower bound on Laplacian-variance sharpness, overriding the '
                              'automatic percentile-based threshold when it would be lower. Raise '
                              'this for footage with a lot of fast-pan motion blur (default: 0, i.e. '
                              'no override).')
    parser.add_argument('--workers', type=int, default=0,
                         help='Parallel worker processes for the analysis pass (default: 0, i.e. '
                              'use all available CPU cores). Set to 1 to force the old serial '
                              'behavior.')
    args = parser.parse_args()

    report = analyse_and_select(
        args.video, analysis_fps=args.analysis_fps, max_gap=args.max_gap, min_gap=args.min_gap,
        min_matches=args.min_matches, min_inlier_ratio=args.min_inlier_ratio,
        min_movement=args.min_movement, max_movement=args.max_movement,
        hard_gap_multiplier=args.hard_gap_multiplier, min_sharpness_floor=args.min_sharpness_floor,
        workers=args.workers,
    )
    with open(args.output, 'w', encoding='utf-8') as f:
        json.dump(report, f, indent=2)

    print('\nSELECTION COMPLETE')
    print('Candidates:', report['candidate_count'])
    print('Selected:', report['selected_count'])
    print('Average gap:', round(report['average_gap'], 3))
    print('Maximum gap:', round(report['maximum_gap'], 3))
    print('Unresolved gaps:', len(report['rejected_gaps']))
    print('Report:', args.output)


if __name__ == '__main__':
    main()
```

Run it:

```bash
mkdir -p /workspace/<run_name>_pipeline
python3 scripts/pipeline/select_frames_opencv.py \
  /workspace/videos/<source>.mp4 \
  /workspace/<run_name>_pipeline/selection.json
```

Default parameters (matched the project's original runs):
`--analysis-fps 4 --max-gap 2.0 --min-gap 0.5 --min-matches 20
--min-inlier-ratio 0.20 --min-movement 5.0 --max-movement 120.0`.

The analysis pass runs across all CPU cores by default (`--workers 0`, auto).
Verified to produce byte-identical selection results to the old serial path
(same `selected_count`, same exact frame numbers) — it's purely a speedup,
not a behavior change. Pass `--workers 1` to force the old serial behavior
if you ever need to debug a discrepancy.

**Oversubscription warning (already fixed, keep this in mind if you touch the
code) — two layers, not one:** OpenCV parallelizes its own operations
(Laplacian, resize, ORB) across all CPU cores by default — a single "serial"
(`--workers 1`) run measured ~1150% CPU on this box's ~20 cores. The first
parallelization attempt ran N worker processes *without* disabling that, and
oversubscribed the shared box badly enough that `sshd` itself stopped
responding to new connections for 30+ minutes on a live run. Adding
`cv2.setNumThreads(1)` alone looked like a fix but wasn't: live testing still
showed each worker at 120-180% CPU and load average at 144 on this 20-core
box. The second, overlooked source is OpenCV's FFMPEG `VideoCapture` backend,
which decodes with libavcodec's own separate thread pool — entirely
unaffected by `cv2.setNumThreads()`. Both layers have to be capped:
`os.environ['OPENCV_FFMPEG_CAPTURE_OPTIONS'] = 'threads;1'` (read by the
FFMPEG backend when it opens the stream) *and* `cv2.setNumThreads(1)`,
both set before `cv2.VideoCapture(...)` in every worker. This is already
applied in the code above — don't remove either line.

**What the numbers in the report mean:**
- `candidate_count` — frames sampled at `analysis_fps` for consideration.
- `selected_count` — frames that passed the sharpness threshold and matched
  well against the previous selection.
- `rejected_gaps` — stretches where no candidate was both sharp and
  well-matched; these become COLMAP registration failures no matter what
  happens downstream. A video with many/long rejected gaps needs
  recapture, not a different COLMAP setting.

---

## 3. Full-resolution frame extraction (video only)

The selection script works on downscaled frames for speed; this step
re-reads the chosen frame numbers from the source video at full resolution.

**`scripts/pipeline/extract_selected_frames.py`:**

```python
#!/usr/bin/env python3
"""Extract the full-resolution frames chosen by select_frames_opencv.py.

Usage:
    python scripts/pipeline/extract_selected_frames.py <video> <selection.json> <images_dir>

Writes one frame_NNNNN.jpg per selected entry (in selection order) plus a
manifest.json recording which source frame/timestamp each file came from.
"""
import argparse
import json
import os

import cv2


def extract(video_path, selection_path, output_dir, jpeg_quality=95):
    with open(selection_path, encoding='utf-8') as f:
        data = json.load(f)
    selected = data['selected']

    os.makedirs(output_dir, exist_ok=True)
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f'Cannot open video: {video_path}')

    manifest = []
    print(f'Extracting {len(selected)} full-resolution frames to {output_dir}...', flush=True)
    for i, item in enumerate(selected):
        frame_no = item['frame']
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_no)
        ok, frame = cap.read()
        if not ok:
            raise RuntimeError(f'Failed to read frame {frame_no} ({video_path} may be shorter than expected)')
        filename = f'frame_{i + 1:05d}.jpg'
        cv2.imwrite(os.path.join(output_dir, filename), frame, [cv2.IMWRITE_JPEG_QUALITY, jpeg_quality])
        manifest.append({'filename': filename, 'source_frame': frame_no, 'timestamp': item['time']})
        if (i + 1) % 100 == 0:
            print(f'Extracted {i + 1}/{len(selected)}', flush=True)
    cap.release()

    manifest_path = os.path.join(output_dir, 'manifest.json')
    with open(manifest_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)

    print('\nEXTRACTION COMPLETE')
    print('Frames written:', len(manifest))
    print('Output dir:', output_dir)
    print('Manifest:', manifest_path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', help='Source video path (same one passed to select_frames_opencv.py)')
    parser.add_argument('selection', help='selection.json produced by select_frames_opencv.py')
    parser.add_argument('output_dir', help='Directory to write frame_NNNNN.jpg + manifest.json into')
    parser.add_argument('--jpeg-quality', type=int, default=95)
    args = parser.parse_args()
    extract(args.video, args.selection, args.output_dir, jpeg_quality=args.jpeg_quality)


if __name__ == '__main__':
    main()
```

Run it:

```bash
python3 scripts/pipeline/extract_selected_frames.py \
  /workspace/videos/<source>.mp4 \
  /workspace/<run_name>_pipeline/selection.json \
  /workspace/<run_name>_pipeline/colmap_input/images
```

Output: `frame_NNNNN.jpg` files at source resolution plus `manifest.json`
mapping each one back to its source frame number and timestamp.

**If you captured stills instead**, just put them directly in
`colmap_input/images/` (any consistent naming is fine) and start at step 4.

---

## 4. COLMAP — camera pose recovery

Runs on CPU (`--no-gpu`), no broker needed. Background it with `nohup` since
it can take tens of minutes to hours:

```bash
export PATH=/workspace/.local/bin:$PATH
nohup ns-process-data images \
  --data /workspace/<run_name>_pipeline/colmap_input/images \
  --output-dir /workspace/<run_name>_pipeline/colmap_output \
  --matching-method sequential \
  --no-gpu > /workspace/<run_name>_pipeline/colmap.log 2>&1 & disown
```

Phases (each logs a 🎉 completion line): SIFT feature extraction → feature
matching → mapper + bundle adjustment → intrinsics refinement. Tail the log
or check `ps aux | grep colmap` to see which phase is active.

**`--matching-method sequential` vs `exhaustive`:**

| | sequential | exhaustive |
|---|---|---|
| Compares | each frame to its ~10 temporal neighbors | every frame to every other frame |
| Cost | fast (minutes) | slow — scales ~O(n²); can be hours for a few hundred images |
| Use when | frames are in a continuous, mostly-non-repeating path (normal case) | sequential gave low registration and you suspect the path revisits areas out of order, or you want to squeeze out every possible match |
| Reality check | — | **cannot fix missing coverage.** If a stretch of the capture has no sharp, overlapping frames, no matching strategy will register it. |

Finish line to look for in the log:

```
COLMAP found poses for all images, CONGRATS!
```

or, if incomplete:

```
Starting with N images
Colmap matched M images
COLMAP only found poses for X% of the images.
```

**Registration rate is the single most important number in this whole
pipeline.** Everything downstream (training, export, viewer quality) is
capped by it:

| Run | Registered | Result |
|---|---|---|
| Auditorium | 612/612 (100%) | Clean reconstruction |
| Large Room (3x auditorium) | 355/358 (99%) | Mostly clean, isolated spike artifacts from under-covered zones |
| New Room (3 hostel buildings, 6 min total) | 273/454 (60%) | Sparse, fragmented, dominated by needle artifacts — not usable |

Below roughly 90%, expect visible quality problems that no training
parameter or post-processing step can repair. See "Lessons learned" below.

Output directory contains: `images/`, `images_2/`, `images_4/`, `images_8/`
(downscaled copies), `colmap/sparse/0/` (camera poses + 3D points),
`sparse_pc.ply`, and `transforms.json` (the Nerfstudio-format dataset
descriptor Splatfacto training reads).

---

## 5. Splatfacto training (GPU, via broker)

```bash
gpu --vram 15 --time 240 bash -lc '
set -euo pipefail
export PATH=/workspace/.local/bin:$PATH

ns-train splatfacto \
    --data /workspace/<run_name>_pipeline/colmap_output \
    --output-dir /workspace/outputs/<run_name>_30k \
    --max-num-iterations 30000 \
    --vis tensorboard \
    --pipeline.model.num-downscales 2 \
    --pipeline.model.cull-alpha-thresh 0.005 \
    --pipeline.model.densify-grad-thresh 0.0002 \
    --pipeline.model.stop-split-at 25000 \
    colmap

CONFIG=$(find /workspace/outputs/<run_name>_30k -name config.yml -type f | sort | tail -n 1)
echo "CONFIG_PATH=$CONFIG"

ns-export gaussian-splat --load-config "$CONFIG" --output-dir /workspace/exports/<run_name>_30k
ls -lh /workspace/exports/<run_name>_30k/
'
```

`--vram 15` matches this container's actual working budget (15360 MiB); `16`
fails admission instantly. Submission goes through a shared-GPU queue — jobs
from other containers on the same card can delay yours with no visibility
into why (`gpu jobs` just shows `queued`).

Progress prints to the job's log as a live-updating table (step, % done, ETA,
rays/sec). ~30,000 iterations on ~250-450 images typically takes 15-25
minutes once the job actually starts running on the GPU.

**Regularization flags** (important — see "Lessons learned"): Nerfstudio's
*defaults* for `max_gauss_ratio` (10.0) and `cull_scale_thresh` (0.5) are
loose enough to let visible "needle" Gaussians survive, even on otherwise
well-covered scenes. For a 50k-iteration run on a larger space, tightening
these measurably improved structural connectivity (6.3% → 87.5% of Gaussians
in one connected component):

```bash
    --pipeline.model.max-gauss-ratio 4.0 \
    --pipeline.model.cull-scale-thresh 0.2 \
    --pipeline.model.cull-alpha-thresh 0.01 \
    --pipeline.model.cull-screen-size 0.12 \
```

This is a genuine, free improvement to apply by default. It does **not**
fix artifacts caused by low registration/coverage — those need better
capture, not tighter regularization (see below).

---

## 6. Export

Folded into the training command above via `ns-export gaussian-splat`, but
standalone if needed:

```bash
export PATH=/workspace/.local/bin:$PATH
gpu --vram 15 --time 30 bash -lc "
ns-export gaussian-splat --load-config '<path/to/config.yml>' --output-dir /workspace/exports/<run_name>
"
```

Must run through the `gpu` broker — running it as a plain SSH command fails
with `RuntimeError: Found no NVIDIA driver on your system` (no CUDA access
outside the broker).

Export reports Gaussians dropped for being NaN/Inf or low-opacity, and the
final kept count, e.g.:

```
39 NaN/Inf elements in scale_0
-39 Gaussians have NaN/Inf and 60489 have low opacity, only export 1399220/1459748
```

---

## 7. Transfer to the local viewer repo

```powershell
scp root@100.104.120.14:/workspace/exports/<run_name>/splat.ply `
  namma-space-project\output-models\models\<model_id>\splat.ply
```

Register it in `apps/viewer/models.json` (minimal shape, let the viewer
auto-fit the camera):

```python
import json
path = 'apps/viewer/models.json'
with open(path, 'r', encoding='utf-8') as f:
    data = json.load(f)

entry = {
    'id': '<model_id>',
    'name': '<Display Name>',
    'method': 'splatfacto',
    'step': '30,000 iterations',
    'timestamp': '<YYYY-MM-DD>',
    'splat': 'models/<model_id>/splat.ply',
    'defaultAsset': 'gaussian',
    'units': 'uncalibrated reconstruction units',
    'splatCount': <count from export log>,
    'cameraUp': [0, 0, 1],
}
data['models'] = [m for m in data['models'] if m['id'] != '<model_id>']
data['models'].append(entry)

with open(path, 'w', encoding='utf-8') as f:
    json.dump(data, f, indent=2)
```

(`models.json` can be too large for some editors' direct-edit tools; the
inline-Python read/modify/write above is the reliable fallback.)

---

## 8. Verify in the viewer

```
preview_start name="namma-viewer"   # launches scripts/serve_viewer.py on :8080
```

**Known bug:** opening `viewer.html?model=<id>` as a URL sets the dropdown's
displayed value but does **not** trigger the actual load (canvas stays 0×0,
nothing renders). Select the model from the dropdown UI instead — that fires
the real load handler. Not yet fixed in `apps/viewer/viewer.html`.

After selecting, click **Reset view** to auto-fit the camera to the loaded
splat's bounding box (new models without a saved `viewState` start at a
generic/zoomed-out default).

---

## Lessons learned (read before chasing artifacts)

1. **Registration rate is the ceiling.** A model trained on 60%-registered
   COLMAP output will look fragmented and spiky no matter what training
   flags or post-processing you throw at it. Fix capture coverage first.
2. **"Needle" / spike artifacts are a multi-view coverage problem, not a
   training or representation problem.** Tested independently: (a) post-hoc
   connectivity/distance-based cleaning, (b) moderate training
   regularization, (c) aggressive training regularization, (d) a
   needle-vs-disk shape post-processing filter at three strengths, and (e)
   switching to 2D Gaussian Splatting (flat surfels) entirely — all five
   left the artifact essentially unchanged. A flat surfel viewed edge-on
   (from too few angles) looks exactly like a needle; only more angles of
   view fix that.
3. **Tightened regularization is still worth applying by default** (see step
   5) — it measurably improves connectivity with no observed downside — but
   it is not a substitute for coverage.
4. **Mesh/perforated objects (e.g. mesh-back chairs) are a separate, harder
   case.** What's visible through the holes changes with viewing angle, so
   feature matching can't lock onto a consistent appearance there. Expect
   rough results on such objects regardless of coverage; don't spend capture
   effort chasing them.
5. **Stills vs. video:** if motion blur keeps causing selection gaps, switch
   to still photos. The frame-selection script already filters for
   sharpness as hard as it can — if an entire time window of video is
   blurry, no code can retroactively sharpen it. A still, by construction,
   has no motion-during-exposure blur. See `docs/capture_sop.md` for the
   still-photo capture pattern (same Spiral Scan logic: one photo, one small
   step/turn, repeat).

---

## References

- `docs/capture_sop.md` — full Spiral Scan capture method.
- `docs/fresh_instructions.md` — the original Auditorium-retrain runbook this
  guide generalizes from.
- `docs/GPU_STACKER_RUNBOOK.md` — general remote-box sync-back conventions.
- `scripts/pipeline/select_frames_opencv.py`, `extract_selected_frames.py` —
  the scripts embedded above.

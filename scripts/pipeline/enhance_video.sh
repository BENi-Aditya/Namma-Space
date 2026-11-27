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

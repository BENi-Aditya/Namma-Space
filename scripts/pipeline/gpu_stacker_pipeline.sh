#!/usr/bin/env bash
# GPU-Stacker Automated Pipeline: Video -> COLMAP -> Splatfacto -> splat.ply
set -euo pipefail

if [ "$#" -lt 2 ]; then
    echo "Usage: ./gpu_stacker_pipeline.sh <video_path> <room_name> [iterations]"
    echo "Example: ./gpu_stacker_pipeline.sh data/raw-videos/room.mp4 my_room 15000"
    exit 1
fi

VIDEO_PATH="$1"
ROOM_NAME="$2"
ITERATIONS="${3:-15000}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

PROCESSED_DIR="data/processed/$ROOM_NAME"
OUTPUT_DIR="outputs/$ROOM_NAME"
EXPORT_DIR="exports/models/$ROOM_NAME"

mkdir -p "$PROCESSED_DIR" "$EXPORT_DIR"

echo "=========================================================="
echo "Starting GPU-Stacker Pipeline for room: $ROOM_NAME"
echo "Video: $VIDEO_PATH"
echo "Iterations: $ITERATIONS"
echo "=========================================================="

echo "[1/3] Running COLMAP pose estimation on GPU..."
gpu --vram 8 --time 60 ns-process-data video \
    --data "$VIDEO_PATH" \
    --output-dir "$PROCESSED_DIR" \
    --num-frames-target 500 \
    --matching-method sequential

echo "[2/3] Training Splatfacto (Gaussian Splatting) on RTX 4080 SUPER..."
gpu --vram 12 --time 120 ns-train splatfacto \
    --data "$PROCESSED_DIR" \
    --output-dir "$OUTPUT_DIR" \
    --max-num-iterations "$ITERATIONS" \
    --pipeline.model.cull-alpha-thresh 0.005 \
    --pipeline.model.continue-cull-post-densification False \
    --viewer.quit-on-train-completion True

CONFIG_PATH=$(find "$OUTPUT_DIR" -name "config.yml" | head -n 1)
if [ -z "$CONFIG_PATH" ]; then
    echo "Error: config.yml not found under $OUTPUT_DIR"
    exit 1
fi

echo "[3/3] Exporting Gaussian Splat PLY..."
gpu --vram 8 ns-export gaussian-splat \
    --load-config "$CONFIG_PATH" \
    --output-dir "$EXPORT_DIR"

echo "=========================================================="
echo "Pipeline complete!"
echo "Exported model: $EXPORT_DIR/splat.ply"
echo "Download to your laptop with:"
echo "scp -P <PORT> root@<HOST>:$ROOT_DIR/$EXPORT_DIR/splat.ply namma-space-project/output-models/models/$ROOM_NAME/splat.ply"
echo "=========================================================="

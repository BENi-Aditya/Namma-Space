#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p work/maps
if [ "$#" -eq 0 ]; then set -- 3594 3597 3598; fi
for id in "$@"; do
  [[ "$id" =~ ^[0-9]+$ ]] || { echo "Supply numeric IMG ids"; exit 1; }
  src="$PWD/IMG_$id.MOV"
  test -s "$src"
  (
    mkdir -p work/maps/"$id"; cd work/maps/"$id"
    mkdir -p images sparse
    run() {
      local step="$1"; shift
      if [[ ! -f "$step.done" ]]; then
        echo "$(date) $id $step"
        "$@" >"$step.log" 2>&1
        touch "$step.done"
      fi
    }
    run frames ffmpeg -nostdin -loglevel error -y -hwaccel videotoolbox -i "$src" -vf fps=1,scale=1280:720 -q:v 2 images/%05d.jpg
    run features colmap feature_extractor --database_path db.db --image_path images --ImageReader.single_camera 1 --ImageReader.camera_model SIMPLE_RADIAL --FeatureExtraction.use_gpu 0 --FeatureExtraction.num_threads 5 --SiftExtraction.max_num_features 2500
    run match colmap sequential_matcher --database_path db.db --FeatureMatching.use_gpu 0 --FeatureMatching.num_threads 5 --SequentialMatching.overlap 6 --SequentialMatching.quadratic_overlap 0
    run map colmap mapper --database_path db.db --image_path images --output_path sparse --Mapper.num_threads 5 --Mapper.ba_global_max_num_iterations 20 --Mapper.ba_global_max_refinements 2 --Mapper.ba_global_frames_ratio 1.25 --Mapper.min_model_size 12
    for d in sparse/*; do
      [[ -s "$d/images.bin" ]] || continue
      colmap model_analyzer --path "$d" > "$d/stats.txt" 2>&1
      colmap model_converter --input_path "$d" --output_path "$d/points.ply" --output_type PLY
    done
    test -n "$(find sparse -name points.ply -print -quit)" || echo "No model for $id"
  )
done

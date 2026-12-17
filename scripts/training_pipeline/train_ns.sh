#!/bin/bash
# train_ns.sh <data> <out> <export> [steps]: Nerfstudio Splatfacto with the settings that scored 23.5 on IMG_3295
set -euo pipefail; ulimit -c 0; export PATH=/workspace/.local/bin:$PATH PYTHONUNBUFFERED=1 PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True; unset PYTHONPATH
M=$(mktemp)
ns-train splatfacto --data $1 --output-dir $2 --max-num-iterations ${4:-50000} --vis tensorboard --logging.local-writer.enable False --steps-per-eval-image 5000 --steps-per-eval-all-images 10000 \
  --pipeline.datamanager.cache-images cpu --pipeline.datamanager.cache-images-type uint8 --pipeline.model.num-downscales 2 --pipeline.model.cull-alpha-thresh 0.005 \
  --pipeline.model.densify-grad-thresh 0.0008 --pipeline.model.stop-split-at 25000 colmap --downscale-factor 1
C=$(find $2 -name config.yml -newer $M | sort | tail -1)
ns-export gaussian-splat --load-config $C --output-dir $3
ns-eval --load-config $C --output-path $3/eval.json --render-output-path $3/renders

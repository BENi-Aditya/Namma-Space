#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
py=$HOME/miniforge3/envs/namma-space/bin/python
for id in 3598 3597 3594; do
 d=work/finals/$id
 until [ -s "$d/images/manifest.json" ];do sleep 15;done
 (
 cd "$d"
 mkdir -p sparse
 run(){
  step=$1;shift
  if [ ! -f "$step.ok" ];then
   echo "$(date) $id $step"
   "$@" >"$step.log" 2>&1
   touch "$step.ok"
  fi
 }
 run features colmap feature_extractor --image_path images --database_path db.db --ImageReader.single_camera 1 --ImageReader.camera_model RADIAL --FeatureExtraction.use_gpu 0 --FeatureExtraction.num_threads 5 --SiftExtraction.max_num_features 4096
 run match colmap sequential_matcher --database_path db.db --FeatureMatching.use_gpu 0 --FeatureMatching.num_threads 5 --SequentialMatching.overlap 10 --SequentialMatching.quadratic_overlap 1
 run map colmap mapper --image_path images --database_path db.db --output_path sparse --Mapper.num_threads 5 --Mapper.ba_global_function_tolerance 0.000001 --Mapper.min_model_size 12
 )
 python3 - "$d" <<'PY'
from inspect_models import registered
from pathlib import Path
import sys,json
d=Path(sys.argv[1])
models=sorted([(len(list(registered(p))),int(p.name)) for p in (d/'sparse').iterdir() if (p/'images.bin').exists()],reverse=True)
total=len(list((d/'images').glob('*.jpg')))
print('registered cameras per component',models,'of',total)
(d/'coverage.json').write_text(json.dumps(dict(total=total,components=models)))
(d/'jobs.txt').write_text(''.join(str(i)+'\n' for n,i in models if n>=20))
PY
done

#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="$PWD/work/finals/bin:$PATH"
export OPENCV_FOR_THREADS_NUM=2
for id in 3598 3597 3594; do
  d=work/finals/$id
  mkdir -p "$d"
  if [ ! -s "$d/images/manifest.json" ];then
    echo "$(date) $id selecting HLG frames"
    python3 -u ../finals-checkout-hAVqt3/scripts/training_pipeline/pick_frames.py "IMG_$id.MOV" "$d/temp-$$" 0.5 hlg
    python3 - "$d/temp-$$" <<'PY'
import sys,json,pathlib
d=pathlib.Path(sys.argv[1])
items=json.loads((d/'manifest.json').read_text())['frames']
assert len(items)>800 and all((d/x['file']).stat().st_size>0 for x in items)
PY
    mv "$d/temp-$$" "$d/images"
  fi
done

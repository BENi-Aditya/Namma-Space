#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
out=../apps/viewer/viewer-assets
"${ESBUILD:-esbuild}" src/powai/PowaiViewer.jsx --bundle --jsx=automatic --alias:three=../apps/viewer/lib/three.module.js --minify --outfile="$out/powai.js"
"${ESBUILD:-esbuild}" src/powai/studio.js --bundle --alias:three=../apps/viewer/lib/three.module.js --minify --outfile="$out/powai-studio.js"
python3 scripts/powai-package.py
python3 ../Juspay-AR/Architectural-Reconstruction/V4/portable.py

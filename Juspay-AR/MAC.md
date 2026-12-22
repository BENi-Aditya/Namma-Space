# Juspay local training on Apple Silicon

The localhost viewer at http://127.0.0.1:8796/ lists saved checkpoints. The local server serves the bundled finals viewer with a separate in-memory manifest. The competition models and backend remain untouched. If the server stops, run `python3 serve_local.py` here.

Run `python3 status.py` to read progress. The glass, gate, lift and art entries come from earlier solved subsets. Numeric entries are trained from the new HDR jobs. Expect a separate coordinate system for each connected camera component.

## Mac pipeline

The active stages are below. Run only after confirming an earlier run has stopped, from Juspay-AR. For a restart invoke each separately and inspect its log. Each stage consumes the previous stage’s saved results.

1. `caffeinate -i bash finals.sh` runs the finals pick_frames.py on each original using the local FFmpeg with zscale. It checks the selected files before publishing the image directory. The auxiliary selection experiment in work/production is separate.
2. `caffeinate -i bash mac_pipeline.sh` uses COLMAP CPU SIFT and sequential matching, followed by incremental mapping. Check coverage.json for registered images in each fragment. Stage markers allow completed stages to be skipped.
3. `caffeinate -i bash fit_all.sh` trains the largest eligible component of each clip first, then remaining ones with at least 20 registered images. Uses the native ARM64 Gaussian rasterizer from output/C6206/upstream/scripts/pipeline/cpu_splat and the namma-space Python environment. No shared GPU or network service is required. This differs from the remote ALIKED, LightGlue and CUDA gsplat implementation. Only the code is reused. Initialization, images and geometry are from Juspay. Every eighth view is held out from the photometric optimizer but contributes to the initial COLMAP geometry. The score is a section diagnostic.
4. Check work/finals/sections for comparison.jpg, room.json, stats.json and splat.ply. A PLY checkpoint is not proof of a continuous map. Inspect the path and image comparisons, verify joins, set scale, then author boundaries and navigation. Do not assume the room axes, distances or gate position are aligned.

The local preview server is read-only. Training restarts the interrupted component from its seed geometry. Existing exported checkpoints are replaced as new steps finish. A missing input can leave the next stage waiting. Inspect pick.log, solve.log and fit-all.log in work/finals before restarting.

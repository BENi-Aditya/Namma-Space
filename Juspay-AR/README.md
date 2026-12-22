# Juspay indoor navigation pilot

Open `work/Juspay-Replay.html` directly in a browser. The four independent clouds are local test areas with arbitrary origins and units. Do not use them for walking directions. All capture-derived assets stay in the ignored work directory.

## Reproduce the pilot

Run from this directory with COLMAP 4.1, ffmpeg, Python with NumPy, SciPy and OpenCV, and the three original IMG files.

1. The existing pilot reconstructions are in work/pilot, work/corridor, work/hallway2 and work/gate. To regenerate only in an empty work directory with the original work/testclip.sh, run that script from work with arguments `pilot 3594 30`, `corridor 3597 348`, `hallway2 3598 30`, and `gate 3598 155`. Verify model indices after any rerun because COLMAP can change the fragment order.
2. Run `python3 landmarks.py` then `python3 preview.py`. The Python matcher mirrors the Terra locate.mjs thresholds. The binary stores repeated blocks of a little-endian uint32 count, float32 XYZ triples and 32-byte ORB descriptors. Every fourth registered image is held out of descriptor export, but contributes to the underlying reconstruction. The preview replays stored results.
3. Run `python3 check_unseen.py` for an exploratory scan of previously extracted 6-second samples. Intrinsics are approximate. Neither the absence nor presence of a match implies a verified ground truth for those samples.

## Full footage

Run `bash reconstruct.sh` only when no other run is active. It resumes completed stages using work/maps/ID/*.done. Use `bash reconstruct.sh 1234` to process a new IMG_1234.MOV separately. Preserve original filenames and avoid replacing footage in place. Monitor work/reconstruct.log and the per-stage logs. A PLY here is a sparse point cloud, not a Gaussian splat.

Inspect individual fragments and use e.g. `python3 landmarks.py maps/3594/sparse/0` to export a specific model. Custom replay tests write custom-replay.json. Before enabling visitor guidance, align and scale the fragments using confirmed shared geometry and measured distances, verify walkable paths and compare against a new continuous walk. Never substitute the auditorium asset or use independent local coordinates as one route.

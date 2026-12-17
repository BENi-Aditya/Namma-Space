# Video to 3D model: the full training pipeline

One command runs everything (download, frames, cameras, training, scoring, library):

    python scripts/video_to_model.py "GOOGLE_DRIVE_LINK" "Model name"

The files here are copies of what runs on the GPU server in `/workspace/video_to_model`. Order:

| Step | File | What it does |
|---|---|---|
| 1. Frames (OpenCV + ffmpeg) | `pipeline.py` `frames()`, or `pick_frames.py` on the laptop | ffmpeg decodes the video; OpenCV scores sharpness (variance of the Laplacian) and keeps the sharpest frame of each short window; ffmpeg converts iPhone HDR to normal colour at 1600x900 |
| 1b. Sony S-Log | `grade.py` | S-Log2 / S-Gamut to normal colour |
| 2. Match photos (GPU) | `solve.py match` | ALIKED features, NetVLAD to find similar photos, LightGlue to match them |
| 3. Solve cameras (COLMAP) | `quick.py`, which runs `solve.py map` with faster stopping rules | pycolmap incremental mapping; drops photos that sit off the walked path |
| 4. Prepare | `level.py`, `scene.py` | removes lens distortion, makes the floor level, packs cameras and points |
| 5. Train (GPU) | `gstrain.py` | Gaussian splatting with gsplat. Flags used: `--visible --noise 0 --clear .015` |
| 5b. Fallback trainer | `train_ns.sh` | Nerfstudio Splatfacto, used only if step 5 fails |
| 6. Finish | `pipeline.py` `finish()` | removes stray splats, scores on photos it never saw, sets the starting view |
| 7. Walkable area | `walkable_area.py`, `set_walkable_area.py` | keeps visitors where the phone really went |

Experimental: `depth_estimate.py` and `gstrain_with_depth.py` add estimated depth to the training.

`pick_frames.py` usage: `python pick_frames.py VIDEO OUT_FOLDER SECONDS_PER_FRAME hlg|sony` (0.5 to 0.7 seconds is typical).

## Looking at the result before training

A high share of solved cameras is not enough: rooms that look alike (two white corridors, rows of identical seats)
can be merged by mistake. Plot the camera path from above and check that it matches the real building.
The reception and the auditorium needed this check by hand; it is not automatic.
GPU work must go through the `gpu` command on the server.

# Namma Space: the complete workflow, end to end

This document explains the whole system in one place: how a phone video becomes a 3D model, how the
model is cleaned up and made walkable (**Automate**), how people explore it, and how it reaches
GitHub, Vercel and the public. It also records every change made on top of
[`fresh_instructions.md`](fresh_instructions.md), the lessons learned, and what is still open.

If you read only one thing, read sections 1 to 4. The rest is reference.

Last updated: 15 December 2026.

---

## 1. What Namma Space is

A web viewer for **3D Gaussian Splat** models of real places (an auditorium, a lab, a lobby), with:

- **Explore**: look around, walk through the space, search places, get walking directions on a floor plan.
- **Model Editor**: the same viewer plus every tool for editing: places (POIs), boundaries, cleanup,
  and **Automate** (builds the floor plan, walkable area, obstacles and routes by itself).
- **Create from video**: upload a video, a remote GPU trains it, and the finished model appears in the library.

## 2. The big picture

```
 phone video ──► Create-from-video page ──► your laptop ──► college GPU server (SSH)
                 (admin.html, passcode)     (Python server)   COLMAP + Splatfacto training
                                                  ▲                      │
                                                  └──── splat.ply ◄──────┘  (downloaded, registered)
                                                  │
                          Model library (models.json) ──► Viewer ──► Model Editor ──► Automate
                                                  │
        git push ──► GitHub (checks the build) ──► Vercel (the public site, no laptop needed)
```

### Where each part runs

| Part | Runs on | Notes |
|---|---|---|
| Viewer, library, editor pages | Your laptop (`127.0.0.1:8080`) and on Vercel | Same code. Vercel is static files only. |
| Upload API, job queue, Automate (Python) | Your laptop | Needs the laptop on. |
| Video-to-model training | College GPU server `root@100.104.120.14` | Reached only by SSH over Tailscale. Never exposed to the internet. |
| Public access to the laptop | Tailscale Funnel `https://bhargav.tailb39b80.ts.net` | Passcode protected; points at port 8090. |
| Public site | Vercel, `https://namma-space-omega.vercel.app` (also served at `https://tesseract.openbuilder.in`) | Built from the `main` branch. |
| Code and checks | GitHub `BENi-Aditya/Namma-Space` | GitHub Actions verifies every push to `main`. |

### The two listeners on the laptop

`start-viewer.ps1 --public-port 8090` starts two servers:

| Port | Who it is for | Rules |
|---|---|---|
| `8080` | You, on this laptop only | Full access, no passcode. Never expose it. |
| `8090` | The public (through the Funnel) | Default-deny. Visitors can view; anything that changes something needs the passcode. |

## 3. Quick start

Start everything (keep this window open and the laptop awake):

```powershell
& "C:\Users\vakka\Desktop\Namma-Space\start-viewer.ps1" --public-port 8090
```

Then:

| I want to | Open |
|---|---|
| Use everything on this laptop | http://127.0.0.1:8080 |
| Use it from anywhere (passcode) | https://bhargav.tailb39b80.ts.net/login |
| Show the public site | https://namma-space-omega.vercel.app |
| See the passcode (not printed anywhere else) | `(Get-Content "C:\Users\vakka\Desktop\Namma-Space\namma-space-project\.work\public.json" -Raw \| ConvertFrom-Json).password` |

## 4. Workflow A: video to model, through the website

This is the normal path for anyone with the passcode.

1. **Open "Create from video"** (from the library; on Vercel it sends you to the laptop's address and its passcode sign-in).
2. **Name the model, pick a quality, choose a video** (MP4 or MOV, up to **3 GB**, at least 5 seconds), press **Upload & reconstruct**.
3. The page sends the video to the laptop **in small pieces** that resume after a dropped connection, and checks it with `ffprobe`.
   Duplicates (same SHA-256 while running) are detected, not run twice.
4. The laptop sends the video to the college GPU server **in 2 MB pieces, 8 at a time**, retrying each piece. Only the missing end is re-sent after a drop.
5. A detached **runner** on the server does the work (it survives the laptop going offline):
   `Uploaded → Sending to GPU server → Queued → Processing frames → Estimating cameras → Waiting for GPU → Training Gaussian splats → Exporting → Validating output → Downloading result → Adding to library → Completed`.
6. When it finishes, the laptop downloads `splat.ply`, adds it to the library (`hosted: "backend"`) and it shows on the library page by itself.

Every status on the page is real; nothing is simulated. Failed jobs keep their files and can be **Retried** (a retry reuses an already-uploaded video and reconnects to a job that is still running) or **Cancelled**.

### Quality presets

| Preset | Training steps | GPU time limit | Frame handling |
|---|---|---|---|
| Preview | 1,000 | 30 min | evenly spaced frames (target 300) |
| Balanced (default) | 7,000 | 90 min | evenly spaced frames (target 300) |
| Best | 50,000 | 240 min | OpenCV **sharp-frame selection** and the tuned Splatfacto settings (see section 5) |

Preview and Balanced ask `ns-process-data` for 300 evenly spaced frames (`num_frames_target` in `scripts/pipeline/reconstruct.py`).

### How a job runs on the server (`scripts/gpu/runner.py`)

1. `reconstruct.py --stage prepare`: extract frames, solve cameras with **COLMAP on the CPU**.
2. `gpu --vram <GB> --time <minutes> bash -lc "reconstruct.py --stage train"`: train and export on the GPU. The server shares one 4080 Super, so every GPU job goes through the `gpu` broker (never call CUDA tools directly). Jobs wait in line if the card is busy.
3. The runner writes `state.json` and `log.txt` in `/workspace/namma-recon/jobs/<job>/`. The laptop polls them over SSH.

### Handling bad uploads

Refused with a clear message: non-video files, clips under 5 s, no passcode, unsupported extensions, over 3 GB, not enough disk space. A video whose length cannot be read is accepted.

## 5. Workflow B: the careful route over SSH (for hard videos)

Used for the hackathon video `C6206.MP4` (4K, 8 min 41 s, 6.4 GB, **shaky handheld camera**). The website's automatic route can fail on such footage, so this route is done by hand, directly on the college server.
It follows [`fresh_instructions.md`](fresh_instructions.md) and adds what that document did not cover.

### The recipe from `fresh_instructions.md`

1. **Select frames** with `select_frames_opencv.py` (OpenCV: sharpness, ORB feature matches, overlap checks).
2. **Extract** the chosen frames at full resolution with `extract_selected_frames.py`.
3. **COLMAP** with `ns-process-data images --matching-method sequential --no-gpu`.
4. **Train** Splatfacto through the `gpu` broker with the tuned settings:
   `--pipeline.model.num-downscales 2 --cull-alpha-thresh 0.005 --densify-grad-thresh 0.0002 --stop-split-at <5/6 of steps>`, using the `colmap` data parser.
5. **Export** with `ns-export gaussian-splat` and validate the PLY.

### What we changed or added for shaky video

| Problem found | What we did |
|---|---|
| The full video is **6.4 GB**, over the 3 GB limit, and the laptop's connection to the GPU server (a phone hotspot) only moves about **0.3 to 0.6 MB/s**: 5+ hours | Choose the frames **on the laptop** from the 4K original and upload only those (about 0.5 GB). Quality is the same, the wait is minutes not hours. |
| `select_frames_opencv.py` kept only **145 of 2,172** candidates (51 unresolved gaps, one 29 s long) because it loses track of the previous frame on shaky footage | New script `scripts/pipeline/select_sharpest_windows.py`: split the video into 0.7 s windows and keep the **sharpest frame of each** (724 frames). Coverage is even and blurred frames are the ones dropped. Frames are saved at 2560 px wide. |
| COLMAP **sequential** matching solved only **19%** of the cameras | Keep the sharper of each consecutive pair (362 frames) and use **exhaustive** matching (every frame against every other). Solved **50.8%**. The same fix took an earlier large room from 19% to 99%. |
| GPU job stuck in the queue asking for 15 GB when 14.78 GB was free | Request 14 GB (the value in `gpu.json`), for every preset. |
| Step count | **50,000** steps (instead of 30,000), `--stop-split-at 41000`. |

Result for C6206: 724 frames picked, 362 used, 184 registered (50.8%), 706,741 splats, 175 MB, training took 25 minutes.

### The commands

Run on the college server (`ssh root@100.104.120.14`). Frames are in `/workspace/namma_pipeline_c6206/images`.

```bash
cd /workspace/namma_pipeline_c6206
export PATH=/workspace/.local/bin:$PATH
# keep the sharper frame of each pair, then COLMAP with exhaustive matching
ns-process-data images --data images_half --output-dir colmap_exhaustive \
  --matching-method exhaustive --no-gpu
# train and export through the GPU broker
gpu --vram 14 --time 240 bash -lc '
export PATH=/workspace/.local/bin:$PATH
ns-train splatfacto --data /workspace/namma_pipeline_c6206/colmap_exhaustive \
  --output-dir /workspace/outputs/c6206_50k --max-num-iterations 50000 --vis tensorboard \
  --pipeline.model.num-downscales 2 --pipeline.model.cull-alpha-thresh 0.005 \
  --pipeline.model.densify-grad-thresh 0.0002 --pipeline.model.stop-split-at 41000 colmap
CONFIG=$(find /workspace/outputs/c6206_50k -name config.yml | sort | tail -n 1)
ns-export gaussian-splat --load-config "$CONFIG" --output-dir /workspace/exports/c6206_50k'
```

The whole script (including keeping the sharper frame of each pair) is `/workspace/namma_pipeline_c6206/train_c6206_v2.sh`; it was started detached (`setsid nohup ... &`) so it keeps going if the laptop disconnects.

**Watch it live:**

```powershell
ssh root@100.104.120.14 "tail -f /workspace/namma_pipeline_c6206/run2.log"
ssh root@100.104.120.14 "gpu jobs"
```

**Pick frames on the laptop** (4K video must be on the laptop):

```powershell
python scripts\pipeline\select_sharpest_windows.py C:\path\video.MP4 C:\path\frames --window 0.7 --width 2560
```

### Bringing the model home and into the library

1. Copy `/workspace/exports/<name>/splat.ply` to the laptop. The project's resumable copier is `remote_gpu.copy` (2 MB pieces, retried); plain `scp` also works.
2. Register it so it appears in the library and the viewer:

```powershell
cd C:\Users\vakka\Desktop\Namma-Space\scripts
python -c "import admin_server as a,os;p=r'PATH\to\splat.ply';a.add_model('Model name',open(p,'rb'),os.path.getsize(p),hosted='backend')"
```

   `add_model` stores it under `apps/viewer/models/<id>/splat.ply`, adds the `models.json` entry (Z-up models get `cameraUp: [0,0,1]`) and returns the new id.
3. Open `http://127.0.0.1:8080/viewer.html?model=<id>`, then run **Automate** (section 7).

### How to judge a reconstruction

Read the COLMAP line **"COLMAP found poses for NN% of the images"** before training.

| NN% | Meaning |
|---|---|
| above ~85% | Good. Train. |
| 50 to 85% | Usable but incomplete; expect holes and floaters. |
| under ~50% | Most frames were dropped. Fix the input (more frames, exhaustive or vocab-tree matching, steadier footage) before training. |

The scripts do **not** stop on a low percentage; they train anyway. Check the log.

## 6. The Model Library and the viewer

- `apps/viewer/models.json` lists every model (id, name, `splat` path, units, `cameraUp`, saved camera view, `hosted`).
- Entries with `"hosted": "backend"` live only on the laptop. They show on the public sites only while the laptop is on (the library reads `backend.json`, which holds the Funnel address). They are **left out of the Vercel build** by design.
- **Explore** (`viewer.html?model=<id>`) is view only: walkthrough, inspection, reset, info, fullscreen, places list, floor plan and directions.
- **Model Editor** (`viewer.html?edit=1&model=<id>`) adds everything for editing, plus the **Automate** button.
- The viewer is `new-webviewer/` (React 19 + TypeScript + Vite, PlayCanvas). `npm run build` there writes into `apps/viewer/` (committed, so Python alone can serve it).

## 7. Automate: what it does, step by step

Automate reads the trained model's splats (position, opacity, size) and builds a walkable map **without any labels**. (Places/POIs are never created automatically; people add those.)

Stages, with the real figures from the Hackathon Space model:

| # | Stage | What it produces | Hackathon Space |
|---|---|---|---|
| 1 | Preparing model | Reads the splats | 706,741 splats |
| 2 | Analyzing reconstruction | Finds the floor and its height. If the floor rises in steps (an auditorium), it follows them | stepped floor, rising 1.1 m |
| 3 | Finding outer blobs | Fog, spikes and blobs outside the building. Once approved they are hidden **in the overview only**; the model file is never changed | added later |
| 4 | Generating floor plan | The footprint of the space | 14 × 23 m |
| 5 | Detecting walkable areas | Where a person can stand | 152 m² |
| 6 | Generating collision geometry | **Obstacles**: seats, tables and anything solid. Gaps between rows stay walkable | 126 obstacles |
| 7 | Finding rooms and doorways | Rooms and the openings between them | 4 rooms, 12 doorways |
| 8 | Generating navigation graph | Route points and connections for directions | 151 nodes, 615 links |
| 9 | Validating results | Checks the above and lists issues | 1 flagged |

How to use it:

1. Open the **Model Editor** for the model and press **Automate**.
2. Review the result (each part can be regenerated with different settings), then **Accept all** and **Save**.
3. A saved result becomes a numbered **version** under `apps/viewer/spatial/<model>/`. The viewer uses it immediately: you cannot walk through obstacles, and directions follow the routes.
4. Old versions are kept. You can switch back to the **built-in setup** or any earlier version (**rollback**).

### Eraser brush (removing blobs by hand)

1. In the **Model Editor**, press **Eraser brush** (top right, also on the Automate page), then **Erase by hand**.
2. Left-drag over a blob to erase it. Right-drag turns the view, the wheel zooms, `Ctrl+Z` undoes a stroke.
3. The brush erases everything under it, at every depth, so turn the view until no wall or furniture is behind the blob. Where that is not possible, tick **Keep small splats**: only large, blurry ones are erased, and walls and furniture stay.
4. **Save as new model** adds the result to the library with the same start view and walkable area. The original stays. (Run Automate on the copy for its own blob removal.)

### Two ways Automate runs

| Where | How | Where the result is saved |
|---|---|---|
| Laptop (`127.0.0.1:8080`, or the passcode address) | The Python in `scripts/automation/` runs on the laptop server | `apps/viewer/spatial/<model>/` on disk, visible to everyone using that server |
| Published site (Vercel), no server | The **same Python runs inside the visitor's browser** (Pyodide, `automation-worker.js`). The first run downloads the whole model. | **Only in that visitor's browser** (`localStorage`). It never changes the shared models |

To make a result official for everyone, run Automate on the laptop and then publish (section 8).

### Related viewer features that use the result

- **Floor plan**: opens from the viewer; shows the walkable area, obstacles and places.
- **Directions**: pick a place from the dropdown or the plan; the viewer draws the route (Google-Maps style) from your position. Routes avoid obstacles and respect stepped floors.
- **Places (POIs)**: added and edited in the Model Editor. On the published site, edits are saved only in the visitor's own browser; on the laptop they are saved to `apps/viewer/pois/<model>.json`.
- **Clean up floating splats** (button in the Model Editor toolbar): finds and removes stray splats (floaters) so the cleaned model can be exported. Check the result before replacing the original.

## 8. Publishing: GitHub, Vercel, the public

1. **Save** your work in the viewer (Save Position and Lock for the camera, Save for Automate).
2. **Commit and push** to `main`. The repo's pre-commit hook snapshots every model file into `deployment/assets` as compressed chunks (models are too large for plain Git). Details are in [`PUBLISHING.md`](PUBLISHING.md).
3. **GitHub Actions** (`.github/workflows/deploy-viewer.yml`) restores the model files, runs the project checks, the legacy and viewer tests, and builds the public bundle.
4. **Vercel** runs `python3 scripts/build_public.py` (see `vercel.json`) and publishes `output/public`.
5. Check that the live site is the new version: `https://namma-space-omega.vercel.app/deployment.json` shows the commit.

Notes:

- To make a **laptop-hosted** model (like Hackathon Space) permanent on Vercel, remove `"hosted": "backend"` from its `models.json` entry and commit; the hook then snapshots the 175 MB file. Without this it is only visible while the laptop is on.
- The custom domain `tesseract.openbuilder.in` shows the same site. For its library to list laptop-hosted models, its address must be allowed in `public.json` (`"site"`, already set).

## 9. Security rules (do not break these)

- The GPU server is reached **only by SSH key** over Tailscale. SSH and the GPU are never exposed publicly.
- Only port **8090** is public. It is default-deny: visitors get the viewer and published files; uploads, the GPU, editing and the Python APIs need the passcode (HMAC session cookie, rate limited).
- The passcode lives in `namma-space-project/.work/public.json` (never committed). Change it by editing that file and restarting. It was shared in a chat once, so **change it after the demo**.
- Cross-site access (CORS) is allowed only for `*.vercel.app` and the `site` named in `public.json`, and only for `/models.json`. No wildcard.
- No keys, passcodes, server addresses or tokens are committed (checked before every push).

## 10. Configuration files (all outside Git)

| File | Holds |
|---|---|
| `namma-space-project/.work/gpu.json` | `{"host": "root@100.104.120.14", "dir": "/workspace/namma-recon", "vram": 14}` |
| `namma-space-project/.work/public.json` | `password` (auto-generated on first use) and `site` (the extra allowed website) |
| `apps/viewer/backend.json` | `{"url": "https://bhargav.tailb39b80.ts.net"}` (public, committed): where the published site sends sign-in and uploads |

## 11. Troubleshooting (all of these happened)

| Symptom | Cause | Fix |
|---|---|---|
| "Cannot reach the GPU server" while it is reachable from a terminal | **Windows OpenSSH hangs if a program starts it without its own standard input**; the server now starts SSH with input disabled | Fixed in `scripts/remote_gpu.py`. Restart the server after updating. |
| "Cannot reach the GPU server ... Connection timed out" for a while | Hotspot or Tailscale link dropped | Transfers retry and resume by themselves; press **Retry** if it still failed. |
| Upload very slow | The laptop reaches the server through a relay (about 0.3 to 0.6 MB/s on a hotspot) | Use Wi-Fi or ethernet. For huge videos, select frames on the laptop and upload only those. |
| "COLMAP only found poses for NN% of the images" | Shaky footage or too little overlap | Use `select_sharpest_windows.py`, exhaustive matching, steadier video (section 5). |
| GPU job "queued", never starts | It asked for more GPU memory than is free | Request 14 GB; check `gpu jobs`. |
| Library says "Uploading is offline right now" | The site is not allowed to read the laptop (CORS) or the laptop is off | Add the site to `public.json`; check the server is running. |
| Page unstyled and stuck on "Connecting…" inside the Claude browser pane | The pane blocks other sites' scripts | Use a normal browser. |
| Job failed with an old status after a server restart | Retry made a new folder and re-sent the video | Fixed: a retry reuses the uploaded video. |
| Linux build failed | A committed symlink `apps/viewer/models` | Removed from Git; the local folder is untouched and ignored. |
| CI failed on "test_upload_validates_video_and_queues" | A length check refused videos with unknown length | Fixed: only a known short length is refused. |

## 12. Tests and checks

```powershell
python scripts\check_project.py                       # manifest, assets, syntax
python -m unittest discover -s test -p "test_*.py"    # legacy suite (what CI runs)
python -m unittest discover -s scripts\tests          # POIs, Automate, the public gate
cd new-webviewer; npm ci; npm test; npm run build     # viewer source (104 tests)
```

## 13. Differences from `fresh_instructions.md`, in one list

1. Frames can be selected **on the laptop** and only those uploaded (the instructions ran everything on the server).
2. New frame selector `select_sharpest_windows.py` for shaky video; `select_frames_opencv.py` prints progress every 50 items.
3. COLMAP **exhaustive** matching when sequential solves too few cameras.
4. **50,000** steps with `--stop-split-at` at 5/6 of the steps (the instructions used 30,000 and 25,000).
5. GPU memory request is the configured 14 GB, not 15.
6. The **Best** preset of the website runs the same recipe automatically (selection, tuned settings, 50,000 steps).
7. Resumable, parallel SSH transfers and a fix for the Windows SSH hang.
8. Registration is automatic (website) or one command (`add_model`), instead of editing `models.json` by hand.
9. Automate, POIs, directions, Explore and Model Editor modes, the passcode-protected public access, and the Vercel in-browser Automate did not exist in the instructions.

## 14. Known limitations and open items

- **Hackathon Space quality**: only 50.8% of cameras solved, so there are floaters in the foreground. Run **Clean up floating splats**, or re-shoot more steadily or add more frames for a better solve.
- **Hackathon Space is laptop-hosted**: it is not on Vercel until `hosted` is removed and the result is pushed.
- **Automate on that model** reported 4 rooms for what is one hall and 1 validation issue: review the room boundaries before submitting.
- **The automatic "Best" preset** still uses sequential matching; on very shaky video it can give a low pose percentage (use section 5).
- **Not committed yet** (at the time of writing): the SSH and transfer fixes, the "Best" preset, `select_sharpest_windows.py`, the Hackathon Space model entry and its saved Automate version, and this document. Commit and push them to make them permanent.
- The college GPU is shared; a busy card means waiting.
- Large uploads depend on the laptop's connection and the laptop staying on.

## 15. Where to find things

| Path | What |
|---|---|
| `apps/viewer/` | The static app: pages, `models.json`, `models/`, `pois/`, `spatial/`, built viewer |
| `new-webviewer/` | Viewer source (TypeScript) |
| `scripts/admin_server.py`, `serve_viewer.py`, `public_gate.py` | Laptop server, launcher, public listener |
| `scripts/remote_gpu.py`, `scripts/gpu/runner.py` | Laptop-side and server-side GPU job control |
| `scripts/pipeline/` | Reconstruction tools: `reconstruct.py`, frame selectors, export |
| `scripts/automation/` | Automate (analysis, pipeline, versions) |
| `scripts/package_viewer.py`, `build_public.py`, `release_assets.py` | Public bundle and model snapshots |
| `docs/fresh_instructions.md` | The original server recipe |
| `docs/PUBLISHING.md`, `GPU_STACKER_RUNBOOK.md`, `COMPLETE_RECONSTRUCTION_PIPELINE.md` | Related guides |

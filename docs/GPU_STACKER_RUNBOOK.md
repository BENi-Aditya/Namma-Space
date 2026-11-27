# GPU-Stacker Training & Workflow Runbook

This guide details how to use your remote **GPU-Stacker container (NVIDIA RTX 4080 SUPER 16GB)** alongside your **Windows laptop** for Namma Space 3D reconstruction and viewing.

---

## 1. Architecture: Laptop vs. GPU Server

```
┌───────────────────────────────────────┐          ┌───────────────────────────────────────────────┐
│       Windows Laptop (Local)          │          │        GPU-Stacker Container (Remote)         │
│                                       │          │       RTX 4080 SUPER (16 GB VRAM)             │
├───────────────────────────────────────┤          ├───────────────────────────────────────────────┤
│ • Video Capture                       │  scp/rsync • /workspace (Persistent storage)             │
│ • Local Web Viewer (start-viewer.bat) │ ────────>│ • COLMAP / HLOC feature matching              │
│ • Admin Studio (start-admin.bat)      │ <────────│ • Splatfacto 3DGS training (gpu --vram 12)    │
│ • Static Site Packaging               │ splat.ply│ • ns-export gaussian-splat                    │
└───────────────────────────────────────┘          └───────────────────────────────────────────────┘
```

---

## 2. One-Time Setup in your GPU-Stacker Container

1. **SSH into your container:**
   ```bash
   ssh -p <YOUR_PORT> root@<HOST>
   ```

2. **Navigate to persistent storage:**
   ```bash
   cd /workspace
   ```

3. **Install PyTorch with CUDA 12.4 & Nerfstudio dependencies (persists automatically in `/workspace/.local`):**
   ```bash
   pip install --upgrade pip
   pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124
   pip install ninja
   pip install gsplat
   pip install nerfstudio
   ```

4. **Verify GPU availability:**
   ```bash
   gpu python3 -c 'import torch; print("CUDA available:", torch.cuda.is_available(), torch.cuda.get_device_name(0))'
   ```

5. **Clone or pull this repository in `/workspace`:**
   ```bash
   cd /workspace
   git clone https://github.com/BENi-Aditya/Namma-Space.git
   cd Namma-Space
   ```

---

## 3. Reconstruction & Training on GPU-Stacker

### Step 1: Upload your video from your laptop to the GPU server
From your Windows PowerShell terminal:
```powershell
scp -P <YOUR_PORT> path\to\your_video.mp4 root@<HOST>:/workspace/Namma-Space/data/raw-videos/my_room.mp4
```

### Step 2: Run COLMAP Pose Estimation (GPU Accelerated)
Inside your GPU-Stacker SSH session:
```bash
cd /workspace/Namma-Space
mkdir -p data/processed/my_room

gpu --vram 8 --time 60 ns-process-data video \
    --data data/raw-videos/my_room.mp4 \
    --output-dir data/processed/my_room \
    --num-frames-target 500 \
    --matching-method sequential
```
*(Notice: because this runs inside `gpu ...`, COLMAP uses the RTX 4080 SUPER's CUDA cores to extract SIFT features at high speed).*

### Step 3: Train Splatfacto (3D Gaussian Splatting)
```bash
gpu --vram 12 --time 120 ns-train splatfacto \
    --data data/processed/my_room \
    --output-dir outputs/my_room \
    --max-num-iterations 15000 \
    --pipeline.model.cull-alpha-thresh 0.005 \
    --pipeline.model.continue-cull-post-densification False \
    --viewer.quit-on-train-completion True
```
> Tip: Check progress or re-attach if disconnected using `gpu jobs` or `gpu attach`.

### Step 4: Export Gaussian Splat PLY
Find the generated `config.yml`:
```bash
CONFIG_PATH=$(find outputs/my_room -name "config.yml" | head -n 1)
mkdir -p exports/models/my_room

gpu --vram 8 ns-export gaussian-splat \
    --load-config "$CONFIG_PATH" \
    --output-dir exports/models/my_room
```
This produces `exports/models/my_room/splat.ply`.

---

## 4. Sync Model Back to Windows Laptop & Explore

1. **Download the exported model to your laptop:**
   In your Windows terminal:
   ```powershell
   scp -P <YOUR_PORT> root@<HOST>:/workspace/Namma-Space/exports/models/my_room/splat.ply namma-space-project\output-models\models\my_room\splat.ply
   ```

2. **Register the room in `apps/viewer/models.json`:**
   Add your model entry to `apps/viewer/models.json` (or use the web studio at `start-admin.bat` to import/rename):
   ```json
   {
     "id": "my_room",
     "name": "My Room",
     "method": "splatfacto",
     "splat": "models/my_room/splat.ply",
     "defaultAsset": "gaussian"
   }
   ```

3. **Launch the viewer on your laptop:**
   ```powershell
   .\start-viewer.bat
   ```
   Open `http://127.0.0.1:8080/` in Chrome or Edge to explore your room in 3D!

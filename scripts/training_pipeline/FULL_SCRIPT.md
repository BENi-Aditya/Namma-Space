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


## pick_frames.py

```python
"""pick2.py <video> <out_dir> <window_s> <sony|hlg>: sharpest frame per window, one fixed colour conversion, 1600x900."""
import sys, os, json, subprocess, numpy as np, cv2
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import grade as G
video, out, win, kind = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4]
os.makedirs(out)
r = subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=avg_frame_rate','-of','csv=p=0',video],capture_output=True,text=True).stdout.strip().strip(',')
a, b = r.split('/'); fps = float(a) / float(b)
W, H = 960, 540
p = subprocess.Popen(['ffmpeg','-v','error','-i',video,'-map','0:v:0','-fps_mode','passthrough','-vf',f'scale={W}:{H},format=gray','-f','rawvideo','-'],stdout=subprocess.PIPE,stdin=subprocess.DEVNULL)
sc = []
while True:
    d = p.stdout.read(W*H)
    if len(d) < W*H: break
    sc.append(float(cv2.Laplacian(cv2.GaussianBlur(np.frombuffer(d,np.uint8).reshape(H,W),(3,3),0),cv2.CV_32F).var()))
p.wait(); n = len(sc); w = max(1, round(win*fps)); print(video, n, 'frames', round(fps,3), 'fps, window', w, flush=True)
keep = [i + int(np.argmax(sc[i:i+w])) for i in range(0, n, w)]
keep = sorted(set(keep)); ks = set(keep)
vf = 'scale=1600:900:flags=lanczos,format=bgr24' if kind == 'sony' else 'zscale=w=1600:h=900:f=lanczos:t=linear:npl=230,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.5:desat=0:peak=5,zscale=t=bt709:m=bt709:r=pc,format=yuv444p,eq=saturation=0.8,format=bgr24'
man = []
CH = 60
for c in range(0, len(keep), CH):
    part = keep[c:c+CH]; t0 = max(0, part[0]/fps - 2.0); base = None
    f0 = part[0]; expr = '+'.join(f'eq(n,{k-f0})' for k in part)
    # trim by frame time, half a frame early, then count from the first kept frame
    q = subprocess.Popen(['ffmpeg','-v','error','-ss',f'{max(0,(f0-0.5)/fps):.6f}','-i',video,'-map','0:v:0','-fps_mode','passthrough','-vf',f"select='{expr}',{vf}",'-frames:v',str(len(part)),'-f','rawvideo','-'],stdout=subprocess.PIPE,stdin=subprocess.DEVNULL)
    for k in part:
        d = q.stdout.read(1600*900*3)
        if len(d) < 1600*900*3: print('short read at', k, flush=True); break
        im = np.frombuffer(d,np.uint8).reshape(900,1600,3)
        if kind == 'sony': im = G.grade(im, 1.7)
        s = float(cv2.Laplacian(cv2.cvtColor(cv2.resize(im,(W,H)),cv2.COLOR_BGR2GRAY),cv2.CV_32F).var())
        name = f'frame_{len(man)+1:05d}.jpg'
        cv2.imwrite(os.path.join(out,name), im, [cv2.IMWRITE_JPEG_QUALITY,95])
        man.append({'file':name,'source_frame':k,'time':round(k/fps,3),'sharpness':round(sc[k],1)})
    q.stdout.close(); q.kill(); q.wait()
    if c % 300 == 0: print(len(man), '/', len(keep), flush=True)
json.dump({'video':os.path.basename(video),'window_seconds':win,'frames':man}, open(os.path.join(out,'manifest.json'),'w'), indent=1)
print('DONE', len(man), flush=True)
```

## grade.py

```python
"""Convert Sony S-Log2/S-Gamut JPEGs to Rec.709 with ONE fixed transform for every frame (no per-frame auto levels).
Usage: grade.py <in_dir> <out_dir> [gain]"""
import os, sys, shutil
from concurrent.futures import ThreadPoolExecutor
import cv2, numpy as np

def rgb2xyz(prim, white=(0.3127, 0.3290)):
    M = np.array([[x / y, 1, (1 - x - y) / y] for x, y in prim]).T
    W = np.array([white[0] / white[1], 1, (1 - white[0] - white[1]) / white[1]])
    return M * np.linalg.solve(M, W)
M = np.linalg.inv(rgb2xyz([(.64, .33), (.30, .60), (.15, .06)])) @ rgb2xyz([(.73, .28), (.14, .855), (.10, -.05)])

def delog(code8):
    x = (code8 * 1023 / 255 - 64) / 876
    hi = 219 * (10 ** ((x - 0.616596 - 0.03) / 0.432699) - 0.037584) / 155
    lo = (x - 0.030001222851889303) / 3.53881278538813
    return np.where(x >= 0.030001222851889303, hi, lo) * 0.9
LUT = delog(np.arange(256, dtype=np.float64)).astype(np.float32)

KNEE = 0.6
def tone(x, gain):
    """Linear below the knee, soft roll-off above it (keeps windows and lamps), then sRGB gamma."""
    x = np.maximum(x * gain, 0)
    x = np.where(x > KNEE, KNEE + (1 - KNEE) * (1 - np.exp(-(x - KNEE) / (1 - KNEE))), x)
    return np.where(x <= .0031308, 12.92 * x, 1.055 * np.power(np.maximum(x, 1e-9), 1 / 2.4) - .055)

def grade(bgr, gain):
    lin = LUT[bgr][..., ::-1] @ M.T.astype(np.float32)
    return (tone(lin, gain)[..., ::-1] * 255 + .5).clip(0, 255).astype(np.uint8)

def main(src, dst, gain=1.4):
    os.makedirs(dst)
    names = sorted(f for f in os.listdir(src) if f.endswith('.jpg'))
    def one(n):
        img = cv2.imread(os.path.join(src, n))
        if img is None or not cv2.imwrite(os.path.join(dst, n), grade(img, gain), [cv2.IMWRITE_JPEG_QUALITY, 95]):
            raise RuntimeError(n)
    with ThreadPoolExecutor(4) as ex: list(ex.map(one, names))
    shutil.copy(os.path.join(src, 'manifest.json'), dst)
    print(len(names), 'frames graded')
if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], *(float(a) for a in sys.argv[3:4]))
```

## pipeline.py

```python
"""Video -> 3D model, start to finish, on the GPU server. No laptop or internet needed once the video is here.
  pipeline.py <job id>      (the job's settings are in jobs/<job id>/job.json)
Stages: download, frames, match, solve, train, finish. Each finished stage is remembered, so running it again continues."""
import json, os, re, shutil, subprocess, sys, time
from pathlib import Path
import cv2, numpy as np
HERE = Path(__file__).resolve().parent; sys.path.insert(0, str(HERE)); import grade as G
JOB = sys.argv[1]; B = HERE / 'jobs' / JOB; C = json.loads((B / 'job.json').read_text())
ENV = {**os.environ, 'JOBS': str(HERE / 'jobs'), 'PATH': '/workspace/.local/bin:' + os.environ['PATH'], 'PYTHONUNBUFFERED': '1'}
SOLVE_ENV = {**ENV, 'PYTHONPATH': f'{HERE}/pylib:/workspace/Hierarchical-Localization'}

def state(stage, **kw):
    (B / 'state.json').write_text(json.dumps({'stage': stage, 'time': time.strftime('%Y-%m-%d %H:%M:%S'), **kw})); print('#####', time.strftime('%H:%M:%S'), stage, kw or '', flush=True)
def run(cmd, env=ENV): print('$', ' '.join(map(str, cmd))[:300], flush=True); subprocess.run(list(map(str, cmd)), check=True, env=env, stdin=subprocess.DEVNULL)
def gpu(minutes, *cmd, env=ENV, tries=12):
    """Through the shared-GPU broker. If the card is unavailable, wait ten minutes and try again."""
    for n in range(tries):
        try: return run(['gpu', '--vram', 14, '--time', minutes, *cmd], env)
        except subprocess.CalledProcessError:
            if n == tries - 1: raise
            print(f'GPU job failed (attempt {n + 1}); trying again in a minute', flush=True); time.sleep(60)

def download():
    src = C['source']; V = B / 'video'; V.mkdir(exist_ok=True)
    if src.startswith('/'): return src
    m = re.search(r'/d/([\w-]{20,})|[?&]id=([\w-]{20,})', src)
    if not m: raise SystemExit('Give a Google Drive file link, or a path on the server')
    for n in range(20):  # --continue picks up a partial download
        if subprocess.run(['python3', '-m', 'gdown', '--continue', m.group(1) or m.group(2)], cwd=V, env=ENV).returncode == 0: break
        time.sleep(30)
    files = [p for p in V.iterdir() if p.suffix != '.part' and not p.name.endswith('.part')]
    if len(files) != 1: raise SystemExit('Download failed. Is the Drive file shared with "Anyone with the link"?')
    return str(files[0])

def frames(video):
    q = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', video], capture_output=True, text=True, check=True).stdout)
    v = next(s for s in q['streams'] if s['codec_type'] == 'video'); a, b = map(float, v['avg_frame_rate'].split('/')); fps = a / b; dur = float(q['format']['duration'])
    w, h = v['width'], v['height']
    if any(abs(int(d.get('rotation', 0))) % 180 == 90 for d in v.get('side_data_list', [])) or v.get('tags', {}).get('rotate') in ('90', '270'): w, h = h, w
    trc = v.get('color_transfer', ''); kind = C.get('color', 'auto')
    if kind == 'auto': kind = {'arib-std-b67': 'hlg', 'smpte2084': 'pq'}.get(trc) or ('slog2' if re.match(r'C\d{3,}', Path(video).name, re.I) else 'sdr')
    win = min(0.6, max(0.25, dur / C.get('frames', 1300))); n_est = dur / win; long = C.get('size') or (1920 if n_est <= 1000 else 1600)
    s = min(1, long / max(w, h)); W, H = round(w * s / 2) * 2, round(h * s / 2) * 2; gw, gh = round(w * 960 / max(w, h) / 2) * 2, round(h * 960 / max(w, h) / 2) * 2
    info = dict(video=Path(video).name, seconds=round(dur), fps=round(fps, 2), source=f'{w}x{h}', transfer=trc, color=kind, window=round(win, 3), size=f'{W}x{H}'); state('frames', **info)
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', video, '-map', '0:v:0', '-vsync', '0', '-vf', f'scale={gw}:{gh},format=gray', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL); sc = []
    while len(d := p.stdout.read(gw * gh)) == gw * gh: sc.append(float(cv2.Laplacian(cv2.GaussianBlur(np.frombuffer(d, np.uint8).reshape(gh, gw), (3, 3), 0), cv2.CV_32F).var()))
    if p.wait() or len(sc) < 0.9 * dur * fps: raise RuntimeError(f'the video did not decode fully: {len(sc)} frames')
    step = max(1, round(win * fps)); keep = [i + int(np.argmax(sc[i:i + step])) for i in range(0, len(sc), step)]
    hdr = f'zscale=w={W}:h={H}:f=lanczos:t=linear:npl=230,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.5:desat=0:peak=5,zscale=t=bt709:m=bt709:r=pc,format=yuv444p,eq=saturation=0.8,format=bgr24'
    vf = hdr if kind in ('hlg', 'pq') else f'scale={W}:{H}:flags=lanczos,format=bgr24'
    groups = ['(' + '+'.join(f'eq(n,{k})' for k in keep[i:i + 25]) + ')' for i in range(0, len(keep), 25)]; blocks = ['(' + '+'.join(groups[i:i + 25]) + ')' for i in range(0, len(groups), 25)]
    out = B / 'images'; shutil.rmtree(out, ignore_errors=True); out.mkdir()
    (B / 'filter.txt').write_text(f"[0:v:0]select='{'+'.join(blocks)}',{vf}[o]")
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', video, '-filter_complex_script', str(B / 'filter.txt'), '-map', '[o]', '-vsync', '0', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL); n = 0
    while len(d := p.stdout.read(W * H * 3)) == W * H * 3:
        im = np.frombuffer(d, np.uint8).reshape(H, W, 3); im = G.grade(im, 1.7) if kind == 'slog2' else im; n += 1
        cv2.imwrite(str(out / f'frame_{n:05d}.jpg'), im, [cv2.IMWRITE_JPEG_QUALITY, 95])
    if p.wait() or n != len(keep): raise RuntimeError(f'wrote {n} of {len(keep)} frames')
    pick = [cv2.resize(cv2.imread(str(out / f'frame_{i:05d}.jpg')), None, fx=480 / W, fy=480 / W) for i in np.linspace(1, n, 12).astype(int)]
    cv2.imwrite(str(B / 'frames_check.jpg'), np.vstack([np.hstack(pick[i:i + 4]) for i in range(0, 12, 4)])); (B / 'frames.json').write_text(json.dumps({**info, 'frames': n}))

def finish(ex):
    """Drop stray giant and far-away splats, and work out a start view from the first camera."""
    f = ex / 'splat.ply'; b = f.open('rb').read(8000); head = b[:b.index(b'end_header\n') + 11]; t = head.decode().split('\n'); pr = [l.split()[-1] for l in t if l.startswith('property')]
    n = int(next(l for l in t if l.startswith('element vertex')).split()[-1]); a = np.fromfile(f, '<f4', offset=len(head)).reshape(n, len(pr)); ix = {k: j for j, k in enumerate(pr)}
    x = a[:, [ix['x'], ix['y'], ix['z']]]; s = np.exp(a[:, [ix['scale_0'], ix['scale_1'], ix['scale_2']]]).max(1); lo, hi = np.percentile(x, [1, 99], axis=0); m = (hi - lo) * .75
    ok = np.isfinite(a).all(1) & ~((x < lo - m) | (x > hi + m)).any(1) & (s <= (hi - lo).max() * .25)
    with (B / 'model.ply').open('wb') as o: o.write(head.replace(f'element vertex {n}'.encode(), f'element vertex {ok.sum()}'.encode())); a[ok].tofile(o)
    r = json.loads((ex / 'eval.json').read_text())['results']
    if ex.name == 'export_a': c = np.linalg.inv(np.load(B / 'laptop' / 'scene.npz')['w2c'][0])[:3]; c[:, 1:3] *= -1; R, pos = c[:, :3], c[:, 3]
    else:
        T = json.loads(next((B / 'train').rglob('dataparser_transforms.json')).read_text())
        code = f"import pycolmap,json,numpy as np;r=pycolmap.Reconstruction('{B}/data/colmap/sparse/0');i=min((q for q in r.images.values() if q.has_pose),key=lambda q:q.name);c=i.cam_from_world().inverse();print(json.dumps(np.hstack([c.rotation.matrix(),np.array(c.translation)[:,None]]).tolist()))"
        c = np.array(json.loads(subprocess.run(['python3', '-c', code], env=SOLVE_ENV, capture_output=True, text=True, check=True).stdout)); c[:, 1:3] *= -1
        P = np.array(T['transform']); R = P[:, :3] @ c[:, :3]; pos = (P[:, :3] @ c[:, 3] + P[:, 3]) * T['scale']
    K = np.array([[R[0,0]-R[1,1]-R[2,2],0,0,0],[R[0,1]+R[1,0],R[1,1]-R[0,0]-R[2,2],0,0],[R[0,2]+R[2,0],R[1,2]+R[2,1],R[2,2]-R[0,0]-R[1,1],0],[R[2,1]-R[1,2],R[0,2]-R[2,0],R[1,0]-R[0,1],np.trace(R)]]) / 3
    view = {'position': pos.round(5).tolist(), 'quaternion': np.linalg.eigh(K)[1][:, -1].round(6).tolist(), 'target': (pos - R[:, 2] * .3).round(5).tolist(), 'fov': 50, 'near': .01, 'far': 1000, 'zoom': 1}
    im = sorted((ex / 'renders').rglob('*.*g')); pick = [cv2.imread(str(im[i])) for i in np.linspace(0, len(im) - 1, 12).astype(int)]; pick = [cv2.resize(p, (960, round(p.shape[0] * 960 / p.shape[1]))) for p in pick]
    cv2.imwrite(str(B / 'result_check.jpg'), np.vstack([np.hstack(pick[i:i + 2]) for i in range(0, 12, 2)]), [1, 85])
    sha = subprocess.run(['sha256sum', str(B / 'model.ply')], capture_output=True, text=True, check=True).stdout.split()[0]
    return dict(name=C['name'], psnr=round(r['psnr'], 2), ssim=round(r['ssim'], 3), lpips=round(r['lpips'], 3), trainers=json.loads((B / 'best.json').read_text()), splats=int(ok.sum()), bytes=(B / 'model.ply').stat().st_size, sha256=sha, camera=view, solve=json.loads((B / 'solve.json').read_text()), frames=json.loads((B / 'frames.json').read_text()))

def main():
    done = lambda s: (B / f'.{s}').exists()
    def stage(s, fn):
        if done(s): return
        state(s); fn(); (B / f'.{s}').write_text('ok')
    def dl(): (B / 'video.txt').write_text(download())
    stage('download', dl); video = (B / 'video.txt').read_text()
    stage('frames', lambda: frames(video))
    stage('match', lambda: gpu(180, 'bash', '-lc', f"export JOBS='{ENV['JOBS']}' PYTHONPATH='{SOLVE_ENV['PYTHONPATH']}'; cd '{HERE}' && python3 solve.py match {JOB}"))
    def solve():
        run(["python3", HERE / "quick.py", ENV["JOBS"], JOB], SOLVE_ENV); p = json.loads((B / 'solve.json').read_text())['registered']
        if p < 50: raise RuntimeError(f'only {p}% of the cameras could be placed; the video needs reshooting more slowly')
    stage('solve', solve); ex = B / 'export'
    U = B / 'laptop'
    def prep():  # distortion-free photos, levelled cameras
        shutil.rmtree(U, ignore_errors=True); W = json.loads((B / 'frames.json').read_text())['size'].split('x')
        run(['python3', '-c', f"import pycolmap as p;o=p.UndistortCameraOptions();o.max_image_size={max(map(int, W))};p.undistort_images('{U}','{B}/data/colmap/sparse/0','{B}/images',undistort_options=o,jpeg_quality=95,num_threads=12)"], SOLVE_ENV)
        run(['python3', HERE / 'level.py', U], SOLVE_ENV); run(['python3', HERE / 'scene.py', U], SOLVE_ENV)
    stage('prepare', prep)
    def train():  # two trainers; the higher score on unseen photos wins. One failing does not stop the other.
        flags = (HERE / 'best.txt').read_text().split() if (HERE / 'best.txt').exists() else []; got = {}; steps = C.get('steps', 50000)
        for tag, cmd in {'a': f"export PATH=/workspace/.local/bin:$PATH PYTHONUNBUFFERED=1; python3 {HERE}/gstrain.py {U} {B}/export_a --steps {steps} --cap 3000000 {' '.join(flags)}", 'b': f'bash {HERE}/train_ns.sh {B}/data {B}/train {B}/export_b {steps}'}.items():
            e = B / f'export_{tag}' / 'eval.json'
            try:
                if not e.exists(): gpu(240, 'bash', '-lc', cmd, tries=6)
                got[tag] = json.loads(e.read_text())['results']['psnr']; print('#####', tag, got[tag], flush=True)
            except Exception as x: print('trainer', tag, 'failed', repr(x)[:300], flush=True)
            if got.get("a", 0) > 5: break  # the second trainer is only a fallback; it has always scored lower
        if not got: raise RuntimeError('both trainers failed')
        best = max(got, key=got.get); (B / 'best.json').write_text(json.dumps({'best': best, 'scores': got}))
    stage('train', train); ex = B / f"export_{json.loads((B / 'best.json').read_text())['best']}"
    if not (B / 'result.json').exists(): state('finish'); r = finish(ex); (B / 'result.json').write_text(json.dumps(r, indent=1))
    state('DONE', psnr=json.loads((B / 'result.json').read_text())['psnr'])
if __name__ == '__main__':
    try: main()
    except BaseException as e: state('FAILED', error=repr(e)[:400]); raise
```

## solve.py

```python
"""solve.py match|map <scene>.  Learned features + two solvers; keeps the more consistent camera track."""
import sys, os, json, shutil, time
from pathlib import Path
import numpy as np
stage, scene = sys.argv[1:3]
B = Path(os.environ['JOBS']) / scene; IMG = B / 'images'; H = B / 'hloc'; H.mkdir(parents=True, exist_ok=True)
names = sorted(p.name for p in IMG.glob('*.jpg')); pairs = H / 'pairs.txt'
def log(*a): print(time.strftime('%H:%M:%S'), scene, *a, flush=True)

if stage == 'match':
    import copy
    from hloc import extract_features as ef, match_features as mf, pairs_from_retrieval as pr
    c = copy.deepcopy(ef.confs['aliked-n16']); c['preprocessing']['resize_max'] = 1600; c['model'].update(max_num_keypoints=4096, detection_threshold=0.05)
    feats = ef.main(c, IMG, H); glob = ef.main(ef.confs['netvlad'], IMG, H)
    pr.main(glob, H / 'retr.txt', 30)
    P = set()
    for i in range(len(names)):
        for d in (*range(1, 11), 12, 16, 24, 32):
            if i + d < len(names): P.add((names[i], names[i + d]))
    for l in open(H / 'retr.txt'):
        a, b = sorted(l.split()); P.add((a, b))
    pairs.write_text('\n'.join(' '.join(p) for p in sorted(P))); log(len(names), 'frames', len(P), 'pairs')
    m = mf.main(mf.confs['aliked+lightglue'], pairs, c['output'], H)
    (H / 'paths.json').write_text(json.dumps([str(feats), str(m)])); log('MATCHED'); sys.exit()

import pycolmap
from hloc import reconstruction as R
feats, matches = map(Path, json.loads((H / 'paths.json').read_text()))
db = H / 'database.db'
if not (H / 'db.ok').exists():
    db.unlink(missing_ok=True)
    R.create_empty_db(db); R.import_images(IMG, db, pycolmap.CameraMode.SINGLE, names, {'camera_model': 'RADIAL'})
    ids = R.get_image_ids(db)
    with pycolmap.Database.open(db) as d:
        R.import_features(ids, d, feats); R.import_matches(ids, d, pairs, matches, None, False)
    R.estimation_and_geometric_verification(db, pairs, False); (H / 'db.ok').write_text('ok'); log('matches verified')

def track(rec):
    c = {}
    for im in rec.images.values():
        if im.has_pose: c[names.index(im.name)] = np.asarray(im.projection_center())
    return c
def judge(rec):
    """Registered share, and share of neighbouring frames whose step is implausibly long."""
    c = track(rec); k = sorted(c); st = np.array([np.linalg.norm(c[a] - c[b]) / (b - a) for a, b in zip(k, k[1:]) if b - a <= 3])
    med = np.median(st[st > 0]) if len(st) else 1; jumps = float((st > 8 * med).mean()) if len(st) else 1
    reg = len(c) / len(names)
    return dict(registered=round(100 * reg, 1), jumps_pct=round(100 * jumps, 2), reproj=round(rec.compute_mean_reprojection_error(), 3), points=rec.num_points3D(), track_len=round(rec.compute_mean_track_length(), 2), score=round(reg - 3 * jumps, 4), cam=[round(float(x), 4) for x in list(rec.cameras.values())[0].params])
cands = {}
def run(tag, fn, dbp):
    out = H / tag
    if out.exists(): shutil.rmtree(out)
    out.mkdir(); t = time.time()
    try:
        recs = fn(dbp, out)
        if not recs: raise RuntimeError('no model')
        rec = max(recs.values(), key=lambda r: r.num_reg_images()); q = judge(rec); q['submodels'] = [r.num_reg_images() for r in recs.values()][:10]
        cands[tag] = (q['score'], rec); log(tag, f'{(time.time()-t)/60:.0f} min', json.dumps(q)); (H / f'{tag}.json').write_text(json.dumps(q)); return rec
    except Exception as e: log(tag, 'FAILED', repr(e)[:400])
def inc(dbp, out):
    o = pycolmap.IncrementalPipelineOptions(); o.ba_global_frames_ratio = 1.2; o.ba_global_points_ratio = 1.2; o.max_num_models = 10; o.max_runtime_seconds = 3 * 3600; o.mapper.abs_pose_min_num_inliers = 40
    return pycolmap.incremental_mapping(dbp, IMG, out, options=o)
first = run('incremental', inc, db)
if first is not None:   # second solver starts from the focal length the first one measured
    db2 = H / 'database_global.db'; shutil.copy(db, db2)
    with pycolmap.Database.open(db2) as d:
        cam = d.read_all_cameras()[0]; cam.params = list(first.cameras.values())[0].params; cam.has_prior_focal_length = True; d.update_camera(cam)
    run('global', lambda dbp, out: pycolmap.global_mapping(dbp, IMG, out, options=pycolmap.GlobalPipelineOptions()), db2)
if not cands: log('NO SOLVE'); sys.exit(4)
tag = max(cands, key=lambda t: cands[t][0]); rec = cands[tag][1]
# drop frames that are badly supported or sit off the path of their neighbours
c = track(rec); k = sorted(c); st = [np.linalg.norm(c[a] - c[b]) / (b - a) for a, b in zip(k, k[1:]) if b - a <= 3]; med = np.median(st); bad = set()
byname = {im.name: im for im in rec.images.values()}
for j, i in enumerate(k):
    nb = [n for n in k[max(0, j-3):j] + k[j+1:j+4] if abs(n - i) <= 6]
    if not nb or np.linalg.norm(c[i] - np.median([c[n] for n in nb], 0)) > 10 * med * max(1, np.median([abs(n - i) for n in nb])): bad.add(i)
    if byname[names[i]].num_points3D < 40: bad.add(i)
for i in bad: rec.deregister_frame(byname[names[i]].frame_id)
q = judge(rec); q.update(solver=tag, dropped=len(bad), kept=rec.num_reg_images()); log('CHOSEN', json.dumps(q)); (B / 'solve.json').write_text(json.dumps(q))
D = B / 'data'
if D.exists(): shutil.rmtree(D)
(D / 'colmap/sparse/0').mkdir(parents=True); (D / 'images').symlink_to(IMG); rec.write(D / 'colmap/sparse/0'); log('SOLVED')
```

## quick.py

```python
"""quick.py <jobs dir> <scene> : careful (incremental) solve with sensible stopping rules; no global solver"""
import os, sys, pathlib
H = pathlib.Path('/workspace/video_to_model'); s = (H / 'solve.py').read_text()
a = "o.mapper.abs_pose_min_num_inliers = 40"; assert a in s
s = s.replace(a, a + """; o.ba_global_function_tolerance = 1e-5; o.ba_global_max_num_iterations = 20; o.ba_global_max_refinements = 2; o.ba_local_function_tolerance = 1e-5; o.ba_local_max_num_iterations = 15
    o.ba_global_frames_freq = 4000; o.ba_global_points_freq = 4000000; o.ba_global_frames_ratio = 1.25; o.ba_global_points_ratio = 1.25; o.mapper.ba_global_ignore_redundant_points3D = True""")
for x in ("o.ba_global_frames_ratio = 1.2; o.ba_global_points_ratio = 1.2; ",): assert x in s; s = s.replace(x, '')
i = s.index("if first is not None:"); j = s.index("if not cands: log"); s = s[:i] + s[j:]
os.environ['JOBS'] = sys.argv[1]; sys.argv = ['solve.py', 'map', sys.argv[2]]; exec(compile(s, 'solve', 'exec'))
```

## level.py

```python
import sys,numpy as np,pycolmap as p
d=sys.argv[1]; r=p.Reconstruction(d+'/sparse')
R=np.array([im.cam_from_world().rotation.matrix() for im in r.images.values()]); C=np.array([im.projection_center() for im in r.images.values()])
up=-R[:,1].mean(0); up/=np.linalg.norm(up)          # mean camera-up
# refine: camera x axes should be horizontal -> up is their least-variance direction
w,v=np.linalg.eigh(R[:,0].T@R[:,0]); u=v[:,0]*np.sign(v[:,0]@up); print('tilt between estimates',np.degrees(np.arccos(np.clip(u@up,-1,1))),'eig',w)
up=u; x=np.cross([0,1,0] if abs(up[1])<.9 else [1,0,0],up); x/=np.linalg.norm(x); y=np.cross(up,x); M=np.stack([x,y,up])
c=np.median(C,0); r.transform(p.Sim3d(1.0,p.Rotation3d(M),-M@c)); C=np.array([im.projection_center() for im in r.images.values()])
print('cam span',np.percentile(C,[2,50,98],axis=0)); X=np.array([q.xyz for q in r.points3D.values()]); print('pts',np.percentile(X,[1,50,99],axis=0))
r.write(d+'/sparse')
```

## scene.py

```python
"""scene.py <levelled undistorted folder>: pack cameras (one or several lenses) and points into scene.npz"""
import sys, numpy as np, pycolmap
d = sys.argv[1]; r = pycolmap.Reconstruction(d + '/sparse'); im = sorted((i for i in r.images.values() if i.has_pose), key=lambda i: i.name); assert all(c.model.name == 'PINHOLE' for c in r.cameras.values())
M = np.tile(np.eye(4), (len(im), 1, 1)); M[:, :3] = [i.cam_from_world().matrix() for i in im]; cc = np.array([i.projection_center() for i in im]); mid = np.median(cc, 0); far = 4 * np.percentile(np.linalg.norm(cc - mid, axis=1), 98)
pose = {i.image_id: (i, r.cameras[i.camera_id]) for i in im}
def fine(p):
    if p.track.length() < 3 or not np.isfinite(p.xyz).all() or np.linalg.norm(p.xyz - mid) > far: return False
    e = []
    for t in p.track.elements[:6]:
        if t.image_id not in pose: continue
        i, c = pose[t.image_id]; z = i.cam_from_world() * p.xyz
        if z[2] <= 0: return False
        e.append(np.hypot(*(z[:2] / z[2] * [c.focal_length_x, c.focal_length_y] + [c.principal_point_x, c.principal_point_y] - i.points2D[t.point2D_idx].xy)))
    return len(e) >= 2 and np.median(e) < 3
pt = [p for p in r.points3D.values() if fine(p)]; print('points kept', len(pt), 'of', r.num_points3D())
np.savez(d + '/scene.npz', names=np.array([i.name for i in im]), w2c=M, K=np.array([r.cameras[i.camera_id].calibration_matrix() for i in im]), xyz=np.array([p.xyz for p in pt]), rgb=np.array([p.color for p in pt])); print(len(im), 'photos', len(r.cameras), 'cameras', len(pt), 'points')
```

## gstrain.py

```python
"""gstrain.py <data dir> <out dir> [--steps N] [--cap N]   Gaussian splat trainer (gsplat + MCMC densification).
Data: undistorted COLMAP folder (images/, sparse/ with PINHOLE cameras), already levelled so that +z is up.
Every 8th photo is kept out of training and used for scoring. Writes splat.ply, eval.json, renders/."""
import argparse, json, math, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2, numpy as np, torch, torch.nn.functional as F
from gsplat import rasterization
from gsplat.strategy import MCMCStrategy
from scipy.spatial import cKDTree
p = argparse.ArgumentParser(); p.add_argument('data'); p.add_argument('out'); p.add_argument('--steps', type=int, default=50000); p.add_argument('--cap', type=int, default=4000000)
p.add_argument('--stop', type=int, default=0, help='run only this many steps of the schedule (tests)'); p.add_argument('--lr-means', type=float, default=2e-5); p.add_argument('--lr-opac', type=float, default=1e-2)
p.add_argument('--lr-scale', type=float, default=1e-2); p.add_argument('--noise', type=float, default=5e5); p.add_argument('--reg', type=float, default=0.01); p.add_argument('--sh', type=int, default=3); p.add_argument('--grow', type=float, default=1.05); p.add_argument('--init', type=float, default=.5); p.add_argument('--visible', action='store_true'); p.add_argument('--block', action='store_true', help='hide whole stretches of the walk for scoring'); p.add_argument('--solid', type=float, default=0); p.add_argument('--smooth', type=float, default=0); p.add_argument('--expo', action='store_true'); p.add_argument('--clear', type=float, default=0, help='empty radius around every camera, share of room size'); p.add_argument('--maxscale', type=float, default=0); p.add_argument('--no-grow', action='store_true'); o = p.parse_args()
D, OUT = Path(o.data), Path(o.out); OUT.mkdir(parents=True, exist_ok=True); torch.manual_seed(0); rng = np.random.default_rng(0); dev = 'cuda'

scene = np.load(D / 'scene.npz', allow_pickle=False)          # names, w2c (N,4,4), K (3,3), xyz, rgb
names, w2c, K0, xyz, rgb = [str(n) for n in scene['names']], scene['w2c'].astype(np.float32), scene['K'].astype(np.float32), scene['xyz'].astype(np.float32), scene['rgb']
jpg = [np.frombuffer((D / 'images' / n).read_bytes(), np.uint8) for n in names]; pool = ThreadPoolExecutor(6); cv2.setNumThreads(1)
decode = lambda i: torch.from_numpy(cv2.cvtColor(cv2.imdecode(jpg[i], cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB))
H, W = [min(decode(i).shape[k] for i in sorted({0, len(names) // 2, len(names) - 1} | {next((j for j, n in enumerate(names) if n.startswith(p)), 0) for p in ('a/', 'b/')})) for k in (0, 1)]; _dec = decode; decode = lambda i: _dec(i)[:H, :W].contiguous(); test = [i for i in range(len(names)) if (i % 150 in range(60, 75) if o.block else i % 8 == 0)]; hid = set(test); train = [i for i in range(len(names)) if i not in hid]
V = torch.from_numpy(w2c).to(dev); K = torch.from_numpy(K0 if K0.ndim == 3 else np.repeat(K0[None], len(names), 0)).to(dev)
C = np.linalg.inv(w2c)[:, :3, 3]; extent = float(np.median(np.linalg.norm(C - np.median(C, 0), axis=1))) * 2
print(f'{len(train)} training and {len(test)} test photos, {W}x{H}, {len(xyz)} points, extent {extent:.2f}', flush=True)

d = cKDTree(xyz).query(xyz, k=4)[0][:, 1:].mean(1).clip(1e-6, np.inf); d = np.minimum(d, np.percentile(d, 99))
n = len(xyz); q = torch.rand(n, 4); P = torch.nn.ParameterDict({k: torch.nn.Parameter(v.float().to(dev)) for k, v in dict(
    means=torch.from_numpy(xyz), scales=torch.log(torch.from_numpy(d).float() * o.init)[:, None].repeat(1, 3), quats=F.normalize(q, dim=1), opacities=torch.logit(torch.full((n,), .5)),
    sh0=((torch.from_numpy(rgb).float() / 255 - .5) / .28209479177387814)[:, None], shN=torch.zeros(n, 15, 3)).items()})
LR = dict(means=o.lr_means * extent, scales=o.lr_scale, quats=1e-3, opacities=o.lr_opac, sh0=2e-3, shN=2e-3 / 20)
class VisibleAdam(torch.optim.Optimizer):
    """Adam that touches only the splats the current photo sees; the others keep their place and their history."""
    ids = None
    def __init__(self, groups, eps=1e-15): super().__init__(groups, dict(eps=eps))
    @torch.no_grad()
    def step(self):
        for g in self.param_groups:
            q = g['params'][0]; st = self.state[q]
            if not st: st['step'] = torch.tensor(0.); st['exp_avg'] = torch.zeros_like(q); st['exp_avg_sq'] = torch.zeros_like(q)
            st['step'] += 1; t = float(st['step']); j = VisibleAdam.ids; d = q.grad[j]
            m = st['exp_avg'][j].mul_(.9).add_(d, alpha=.1); v = st['exp_avg_sq'][j].mul_(.999).addcmul_(d, d, value=.001); st['exp_avg'][j] = m; st['exp_avg_sq'][j] = v
            q[j] -= g['lr'] * (m / (1 - .9 ** t)) / ((v / (1 - .999 ** t)).sqrt() + g['eps'])
opt = {k: (VisibleAdam if o.visible else torch.optim.Adam)([{'params': P[k], 'lr': LR[k], 'name': k}], eps=1e-15) for k in P}
class Strat(MCMCStrategy):
    def _add_new_gs(self, params, optimizers, binoms):
        from gsplat.strategy.ops import sample_add
        n = len(params['means']); k = max(0, min(self.cap_max, int(o.grow * n)) - n)
        if k: sample_add(params=params, optimizers=optimizers, state={}, n=k, binoms=binoms, min_opacity=self.min_opacity)
        return k
strat = Strat(cap_max=o.cap, noise_lr=o.noise / extent ** 2, refine_start_iter=500, refine_stop_iter=int(o.steps * .7), refine_every=100); st = strat.initialize_state()
win = torch.tensor([math.exp(-(i - 5) ** 2 / 4.5) for i in range(11)], device=dev); win = win / win.sum(); kx, ky = win.view(1, 1, 1, 11).repeat(3, 1, 1, 1), win.view(1, 1, 11, 1).repeat(3, 1, 1, 1)
blur = lambda x: F.conv2d(F.conv2d(x, kx, groups=3), ky, groups=3)
def ssim(a, b):
    a, b = a.permute(2, 0, 1)[None], b.permute(2, 0, 1)[None]; ma, mb = blur(a), blur(b); va, vb, c = blur(a * a) - ma * ma, blur(b * b) - mb * mb, blur(a * b) - ma * mb
    return (((2 * ma * mb + 1e-4) * (2 * c + 9e-4)) / ((ma * ma + mb * mb + 1e-4) * (va + vb + 9e-4))).mean()
def render(i, deg, depth=False):
    r, a, info = rasterization(P['means'], P['quats'], torch.exp(P['scales']), torch.sigmoid(P['opacities']), torch.cat([P['sh0'], P['shN']], 1), V[i:i + 1], K[i:i + 1], W, H, sh_degree=deg, packed=True, near_plane=.01, far_plane=1e10, render_mode='RGB+ED' if depth else 'RGB')
    info['alpha'] = a[0]; return (r[0][..., :3], info) if not depth else (r[0][..., :3], {**info, 'depth': r[0][..., 3]})
gt = lambda i, im=None: (decode(i) if im is None else im).to(dev).float() / 255
@torch.no_grad()
def score(save=None, lp=None):
    R = []
    for i in test:
        r = render(i, o.sh)[0].clamp(0, 1); g = gt(i); m = [float(-10 * torch.log10(((r - g) ** 2).mean())), float(ssim(r, g))]
        if lp: m.append(float(lp(r.permute(2, 0, 1)[None], g.permute(2, 0, 1)[None])))
        if save: cv2.imwrite(str(save / names[i].replace('/', '_')), cv2.cvtColor((torch.cat([g, r], 1).cpu().numpy() * 255 + .5).astype(np.uint8), cv2.COLOR_RGB2BGR))
        R.append(m)
    return np.array(R)
E = torch.nn.Parameter(torch.eye(3, 4, device=dev).repeat(len(names), 1, 1)); eo = torch.optim.Adam([E], lr=1e-3); eye34 = torch.eye(3, 4, device=dev); tr_ids = torch.tensor(train, device=dev)
camtree = cKDTree(C)
def tidy():
    """Nothing can float where the phone physically was; no splat may be bigger than a piece of wall."""
    from gsplat.strategy.ops import remove
    with torch.no_grad():
        if o.maxscale: P['scales'].clamp_(max=math.log(o.maxscale * extent))
        if o.clear:
            d = camtree.query(P['means'].detach().cpu().numpy(), k=1, workers=8)[0]; m = torch.from_numpy(d < o.clear * extent).to(dev)
            if m.any(): remove(params=P, optimizers=opt, state={}, mask=m)
t0 = time.time(); order = []; run = []; ahead = []
for step in range(o.stop or o.steps):
    while len(ahead) < 16:
        if not order: order = rng.permutation(train).tolist()
        j = order.pop(); ahead.append((j, pool.submit(decode, j)))
    i, im = ahead.pop(0); f = step / o.steps
    for g in opt['means'].param_groups: g['lr'] = LR['means'] * (1 / 20) ** f
    for g in opt['scales'].param_groups: g['lr'] = LR['scales'] * .6 ** f
    sm = o.smooth > 0 and step > 2000 and step % 4 == 0; r, info = render(i, min(o.sh, step // 1000), sm); g = gt(i, im.result())
    if o.expo: Ei = E[i] - (E[tr_ids].mean(0).detach() - eye34); r = r @ Ei[:, :3].T + Ei[:, 3]  # the average photo keeps its own brightness
    l1 = (r - g).abs().mean()
    loss = .8 * l1 + .2 * (1 - ssim(r, g)) + o.reg * torch.sigmoid(P['opacities']).mean() + o.reg * torch.exp(P['scales']).mean() / extent
    if o.solid: loss = loss + o.solid * (1 - info['alpha']).mean()
    if o.expo: loss = loss + .05 * ((E[i] - torch.eye(3, 4, device=dev)) ** 2).sum()
    if sm:  # plain areas of the photo should be flat: penalise bending of 1/depth where the picture has no detail
        z = 1 / info['depth'].clamp_min(.02 * extent); z = z / z.detach().mean(); q = F.avg_pool2d(g.mean(-1)[None, None], 5, 1, 2)[0, 0]
        wx = torch.exp(-40 * (q[:, 2:] - q[:, :-2]).abs()); wy = torch.exp(-40 * (q[2:] - q[:-2]).abs())
        loss = loss + 4 * o.smooth * (((z[:, 2:] - 2 * z[:, 1:-1] + z[:, :-2]).abs() * wx).clamp(max=.1).mean() + ((z[2:] - 2 * z[1:-1] + z[:-2]).abs() * wy).clamp(max=.1).mean())
    loss.backward(); run.append(float(-10 * torch.log10(((r.detach() - g) ** 2).mean())) if step % 10 == 0 else None)
    if o.visible: VisibleAdam.ids = info['gaussian_ids'].unique()
    for a in opt.values(): a.step(); a.zero_grad(set_to_none=True)
    if not o.no_grow: strat.step_post_backward(P, opt, st, step, info, lr=opt['means'].param_groups[0]['lr'])
    if o.expo: eo.step(); eo.zero_grad(set_to_none=True)
    if (o.clear or o.maxscale) and step > 600 and step % 500 == 50: tidy()
    if (step + 1) % 1000 == 0:
        v = [x for x in run[-1000:] if x is not None]; msg = f'step {step + 1} train {np.mean(v):.2f} splats {len(P["means"])} faint {float((torch.sigmoid(P["opacities"]) < .1).float().mean()):.2f} {torch.cuda.max_memory_allocated() / 2**30:.1f} GB {(time.time() - t0) / 60:.1f} min'
        if (step + 1) % 5000 == 0 or step + 1 in (2000, 3000): msg += f' | UNSEEN {score().mean(0).round(3).tolist()}'
        print(msg, flush=True)
        if not np.isfinite(v).all(): sys.exit('training diverged')
def save_ply(f):
    with torch.no_grad():
        c = torch.cat([P['means'], torch.zeros_like(P['means']), P['sh0'][:, 0], P['shN'].transpose(1, 2).reshape(len(P['means']), -1), P['opacities'][:, None], P['scales'], F.normalize(P['quats'], dim=1)], 1).cpu().numpy().astype('<f4')
    cols = ['x', 'y', 'z', 'nx', 'ny', 'nz'] + [f'f_dc_{i}' for i in range(3)] + [f'f_rest_{i}' for i in range(45)] + ['opacity'] + [f'scale_{i}' for i in range(3)] + [f'rot_{i}' for i in range(4)]
    with open(f, 'wb') as h: h.write(('ply\nformat binary_little_endian 1.0\ncomment Vertical Axis: z\n' + f'element vertex {len(c)}\n' + ''.join(f'property float {k}\n' for k in cols) + 'end_header\n').encode()); c.tofile(h)
if not o.stop:
    tidy(); save_ply(OUT / 'splat.ply'); (OUT / 'renders').mkdir(exist_ok=True)
    try:
        from torchmetrics.image.lpip import LearnedPerceptualImagePatchSimilarity as L; lp = L(normalize=True).to(dev)
    except Exception as e: print('no LPIPS:', e); lp = None
    R = score(OUT / 'renders', lp); m = R.mean(0); (OUT / 'eval.json').write_text(json.dumps({'results': {'psnr': m[0], 'ssim': m[1], 'lpips': m[2] if lp else 0}, 'worst': sorted(R[:, 0].round(1).tolist())[:15], 'minutes': (time.time() - t0) / 60}))
    print('DONE', m.round(3).tolist(), flush=True)
```

## train_ns.sh

```bash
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
```

## walkable_area.py

```python
"""walk.py <scene.npz> <out.json> <radius m>: walkable area = where the phone really went, in the model's own coordinates"""
import sys,json,base64,numpy as np
from scipy.spatial import cKDTree
from scipy import ndimage as ni
z=np.load(sys.argv[1]); R=float(sys.argv[3]); W=z['w2c']; C=np.linalg.inv(W)[:,:3,3]; X=z['xyz']; names=[str(n) for n in z['names']]
t=cKDTree(X[:,:2]); ext=np.median(np.linalg.norm(C-np.median(C,0),axis=1))*2
drop=[]
for c in C[::2]:
    i=t.query_ball_point(c[:2],.06*ext); 
    if len(i)<40: continue
    q=X[i,2]; q=q[q<c[2]-.01*ext]
    if len(q)>=25: drop.append(c[2]-np.percentile(q,4))
drop=np.array(drop); h=float(np.median(drop)); upm=h/1.5   # the phone is held about 1.5 m above the floor
print('phone height above floor',round(h,3),'spread',np.percentile(drop,[20,80]).round(3),'units per metre',round(upm,3),'| room',(np.ptp(C[:,:2],axis=0)/upm).round(1),'m')
# smooth phone height -> local floor
tc=cKDTree(C[:,:2]); zs=np.array([np.median(C[tc.query_ball_point(c[:2],.5*upm),2]) for c in C]); cell=.1*upm; pad=1.0*upm; lo=C[:,:2].min(0)-pad; n=np.ceil((C[:,:2].max(0)+pad-lo)/cell).astype(int); cols,rows=int(n[0]),int(n[1])
gx,gy=np.meshgrid(lo[0]+(np.arange(cols)+.5)*cell,lo[1]+(np.arange(rows)+.5)*cell); d,i=tc.query(np.c_[gx.ravel(),gy.ravel()],k=6); wk=(d[:,0]<R*upm).reshape(rows,cols)
wk=ni.binary_closing(np.pad(wk,6),iterations=3)[6:-6,6:-6]; lab,m=ni.label(wk,np.ones((3,3))); size=ni.sum(wk,lab,range(1,m+1)); print('pieces (m2)',sorted((np.array(size)*.01).round(1).tolist())[::-1][:8])
w=1/(d+.1*upm); fl=((zs[i]*w).sum(1)/w.sum(1)).reshape(rows,cols)-h; fl=ni.gaussian_filter(fl,2); flat=float(np.percentile(fl[wk],95)-np.percentile(fl[wk],5))/upm; print('floor level range',round(flat,2),'m')
floor=float(np.median(fl[wk])); out=dict(modelId='',floorZ=round(floor,5),eyeHeightMin=round(1.45*upm,5),eyeHeightMax=round(1.75*upm,5),cellSize=round(cell,6),origin=[round(float(lo[0]),5),round(float(lo[1]),5)],cols=cols,rows=rows,walkableBits=base64.b64encode(np.packbits(wk.ravel()).tobytes()).decode(),bodyRadius=.12,navPoints=[],derivation={'method':'filmed camera path','radius_m':R,'photos':len(C)})
if flat>.25: step=.01*upm; out.update(heights=base64.b64encode(np.clip(np.round((fl-floor)/step),-32000,32000).astype('<i2').tobytes()).decode(),heightStep=round(step,7))
json.dump(out,open(sys.argv[2],'w')); import cv2; im=np.full((rows,cols,3),40,np.uint8); im[wk]=(90,200,90); im=cv2.resize(im,None,fx=4,fy=4,interpolation=0); [cv2.circle(im,tuple(((c[:2]-lo)/cell*4).astype(int)),1,(0,0,255),-1) for c in C]; cv2.imwrite(sys.argv[2].replace('.json','.png'),im[::-1]); print('walkable',round(wk.sum()*.01,1),'m2')
```

## set_walkable_area.py

```python
# setwalk.py <model id> <boundary json>: attach a walkable area to one library model (only that entry changes)
import sys,json,os
sys.dont_write_bytecode=True; A=r'C:\Users\vakka\Desktop\Namma-Space\scripts'; sys.path.insert(0,A); os.chdir(A); import admin_server as a
mid,src=sys.argv[1:]; d=json.load(open(src)); d['modelId']=mid; (a.APP/'boundaries'/f'{mid}.json').write_text(json.dumps(d),encoding='utf-8')
with (a.APP/'models.lock').open('a',encoding='utf-8') as lock, a.file_lock(lock,exclusive=True):
    p=a.APP/'models.json'; m=json.loads(p.read_text(encoding='utf-8')); e=[x for x in m['models'] if x['id']==mid]; assert len(e)==1; e[0]['boundaryConfig']=f'boundaries/{mid}.json'
    t=p.with_suffix('.walk.tmp'); t.write_text(json.dumps(m,indent=2)+'\n',encoding='utf-8'); t.replace(p); print('set',mid,'models',len(m['models']))
```


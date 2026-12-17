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

"""One command from a video to a model in the library.

    python scripts/video_to_model.py "<Google Drive link>" "Model name"
    python scripts/video_to_model.py --status
    python scripts/video_to_model.py --add          (add finished models that are not in the library yet)

The GPU server does all the work by itself: download, frames, camera solving (COLMAP), training, scoring.
The laptop is only needed to start a job and, at the end, to add the model; it may be off or offline in between.
Running the same command again never starts a second copy: it picks up where the job is.
Options: --color auto|hlg|pq|slog2|sdr   --steps 50000   --frames 1300   --no-wait
"""
import argparse, hashlib, json, re, shlex, subprocess, sys, tempfile, time
from pathlib import Path
HOST, DIR = 'root@100.104.120.14', '/workspace/video_to_model'
SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4']
HERE = Path(__file__).resolve().parent

def ssh(cmd, data=None):
    """Repeat through dropped connections; every command sent here is safe to repeat."""
    while True:
        r = subprocess.run(['ssh', *SSH, HOST, cmd], capture_output=True, **({'input': data} if data else {'stdin': subprocess.DEVNULL}))
        if r.returncode != 255: break
        print('  server not reachable, trying again in 30 s (the job itself is not affected)', flush=True); time.sleep(30)
    if r.returncode: raise SystemExit(r.stderr.decode(errors='replace')[-600:])
    return r.stdout.decode(errors='replace')

def start(source, name, opts):
    key = re.search(r'/d/([\w-]{20,})|[?&]id=([\w-]{20,})', source)
    if not key and not source.startswith('/'): raise SystemExit('Give a Google Drive file link (shared with "Anyone with the link"), or a path on the server.')
    job = (re.sub('[^a-z0-9]+', '-', name.lower()).strip('-')[:30] or 'model') + '-' + hashlib.sha256(source.encode()).hexdigest()[:6]
    cfg = json.dumps({'source': source, 'name': name, **opts}).encode()
    ssh(f'mkdir -p {DIR}/jobs/{job} && cat > {DIR}/jobs/{job}/job.json', cfg)
    # the lock makes a second start harmless
    ssh(f'cd {DIR}; setsid nohup flock -n jobs/{job}/lock python3 pipeline.py {job} >> jobs/{job}/log.txt 2>&1 < /dev/null & sleep 2')
    return job

def states():
    out = ssh(f'cd {DIR}/jobs 2>/dev/null || exit 0; for j in */; do j=${{j%/}}; [ -f $j/job.json ] || continue; echo "$j"; tr -d "\\n" < $j/job.json; echo; (cat $j/state.json 2>/dev/null || echo "{{}}") | tr -d "\\n"; echo; done').splitlines()
    return {out[i]: (json.loads(out[i + 1]), json.loads(out[i + 2])) for i in range(0, len(out) - 2, 3)}

def add(job):
    """Copy, verify, register. The library entry id is kept on the server so a model is added only once."""
    if ssh(f'cat {DIR}/jobs/{job}/library_id 2>/dev/null || true').strip(): return print(job, 'is already in the library')
    r = json.loads(ssh(f'cat {DIR}/jobs/{job}/result.json')); tmp = Path(tempfile.gettempdir()) / f'{job}.ply'
    print(f"Copying {r['name']} ({r['bytes'] / 1e6:.0f} MB)", flush=True)
    for _ in range(50):  # resumes where it stopped
        have = tmp.stat().st_size if tmp.exists() else 0
        if have >= r['bytes']: break
        with tmp.open('ab') as f: subprocess.run(['ssh', *SSH, HOST, f'tail -c +{have + 1} {DIR}/jobs/{job}/model.ply'], stdout=f, stdin=subprocess.DEVNULL)
    h = hashlib.sha256()
    with tmp.open('rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''): h.update(b)
    if h.hexdigest() != r['sha256']: tmp.unlink(); raise SystemExit('The copy does not match the server; run the command again.')
    sys.dont_write_bytecode = True; sys.path.insert(0, str(HERE)); import admin_server as a
    with tmp.open('rb') as f: entry = a.add_model(r['name'], f, r['bytes'], hosted='backend')
    ssh(f"echo {shlex.quote(entry['id'])} > {DIR}/jobs/{job}/library_id"); tmp.unlink()
    # open the new model where the video started, not at an arbitrary point
    with (a.APP / 'models.lock').open('a', encoding='utf-8') as lock, a.file_lock(lock, exclusive=True):
        path = a.APP / 'models.json'; data = json.loads(path.read_text(encoding='utf-8'))
        for m in data['models']:
            if m['id'] == entry['id']: m['viewState'] = {'camera': r['camera']}
        t = path.with_suffix('.view.tmp'); t.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8'); t.replace(path)
    print(f"Added: {r['name']}  score {r['psnr']} dB, {r['splats']:,} splats, {r['solve']['registered']}% of cameras used\n"
          f"Open:  http://127.0.0.1:8080/viewer.html?model={entry['id']}")

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('source', nargs='?'); p.add_argument('name', nargs='?'); p.add_argument('--color', default='auto', choices=['auto', 'hlg', 'pq', 'slog2', 'sdr'])
    p.add_argument('--steps', type=int, default=50000); p.add_argument('--frames', type=int, default=1300)
    p.add_argument('--status', action='store_true'); p.add_argument('--add', action='store_true'); p.add_argument('--no-wait', action='store_true'); o = p.parse_args()
    if o.status or o.add:
        for j, (c, s) in states().items():
            print(f"{c['name']}: {s.get('stage', 'starting')}  {s.get('time', '')}  {s.get('error', '')}{'score ' + str(s['psnr']) if 'psnr' in s else ''}")
            if o.add and s.get('stage') == 'DONE': add(j)
        return
    if not (o.source and o.name): p.error('give a video link and a model name')
    job = start(o.source, o.name, {'color': o.color, 'steps': o.steps, 'frames': o.frames}); print('Running on the server as', job, '- the laptop can go offline now.')
    if o.no_wait: return
    last = None
    while True:
        s = states()[job][1]
        if s.get('stage') != last: last = s.get('stage'); print(s.get('time', ''), last, s.get('error', ''), flush=True)
        if last == 'DONE': return add(job)
        if last == 'FAILED': raise SystemExit(f'Failed. Full log on the server: {DIR}/jobs/{job}/log.txt. The same command continues from the last finished step.')
        time.sleep(30)
if __name__ == '__main__': main()

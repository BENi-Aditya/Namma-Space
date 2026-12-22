#!/usr/bin/env python3
"""Loopback-only, persistent video training queue and viewer server."""
import argparse, atexit, hashlib, json, os, re, secrets, shutil, signal, socket, subprocess, sys, threading, time, uuid, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from platform_compat import file_lock, terminate_process, resolve_asset_path
APP = ROOT / 'apps/viewer'
STATE = ROOT / 'namma-space-project/.work/admin'
TOKEN = secrets.token_urlsafe(32)
LOCK = threading.RLock()
STOP = threading.Event()
PROCESS = None
JOBS = []
MAX_VIDEO = 3*1024**3
HISTORY = []
PRESETS = {'preview': 1000, 'balanced': 7000, 'quality': 50000}
ANSI = re.compile(r'\x1b\[[0-?]*[ -/]*[@-~]')

def save(job):
    path = STATE / (job['id'] + '.json')
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(job, indent=2), encoding='utf-8')
    replace(temp, path)

def replace(temp, path):
    """Windows refuses to replace a file that anything is reading at that instant."""
    for _ in range(40):
        try:
            return temp.replace(path)
        except PermissionError:
            time.sleep(0.05)
    temp.replace(path)

def python_path():
    candidates = [os.environ.get('NAMMA_PYTHON', ''), str(Path.home() / 'miniforge3/envs/namma-space/bin/python'), str(Path.home() / 'miniconda3/envs/namma-space/bin/python'), sys.executable]
    return next((p for p in candidates if p and Path(p).is_file()), sys.executable)

def environment():
    env = os.environ.copy()
    py_dir = str(Path(python_path()).parent)
    paths = [py_dir]
    if sys.platform != 'win32':
        paths.extend(['/opt/homebrew/bin', '/usr/local/bin'])
    if env.get('PATH'):
        paths.append(env['PATH'])
    env['PATH'] = os.pathsep.join(paths)
    env.update(NAMMA_PARENT_PID=str(os.getpid()), PYTHONUNBUFFERED='1', PYTORCH_ENABLE_MPS_FALLBACK='1', MPLCONFIGDIR=str(STATE / 'matplotlib'))
    return env

def models():
    data = json.loads((APP / 'models.json').read_text(encoding='utf-8'))
    for m in data['models']:
        key = {'powai':'ply', 'gaussian':'splat', 'pointcloud':'pointcloud', 'stl':'stl'}.get(m.get('defaultAsset'), 'pointcloud')
        m['ready'] = bool(m.get(key) and resolve_asset_path(APP, m[key]).is_file())
    return data

def history():
    results = []
    work = ROOT / 'namma-space-project/.work'
    for config in work.glob('**/config.yml'):
        if any(j['model_id'] in config.parts for j in JOBS):
            continue
        checkpoints = list(config.parent.glob('nerfstudio_models/*.ckpt'))
        results.append({'id':str(config.relative_to(work)), 'name':config.parent.parent.parent.name, 'state':'Checkpoint saved' if checkpoints else 'No checkpoint found', 'checkpoints':len(checkpoints)})
    return results

def terminate():
    global PROCESS
    with LOCK:
        process = PROCESS
    if process:
        terminate_process(process)

def set_job(job, **changes):
    with LOCK:
        job.update(changes); save(job)

def remote_worker(job):
    """One reconstruction on the GPU server, from upload to Model Library. Safe to resume."""
    import remote_gpu
    cfg = remote_gpu.config()
    log_path = STATE / (job['id'] + '.log')
    cancelled = lambda: job['state'] == 'cancelled' or STOP.is_set()
    def note(text):
        with log_path.open('a', encoding='utf-8') as log: log.write(text.rstrip() + '\n')
    def percent(value): set_job(job, percent=round(value, 1))
    try:
        if not cfg: raise RuntimeError('The GPU server is not configured (namma-space-project/.work/gpu.json).')
        remote = job['remote']
        if not remote.get('started'):
            set_job(job, stage='transferring', percent=0, message='Sending the video to the GPU server')
            note('Sending the video to the GPU server...')
            try:
                if not remote_gpu.start(cfg, job, percent, cancelled): return
            except remote_gpu.Unreachable:
                # the connection can drop just after the job was launched
                if not remote_gpu.status(cfg, job, 0)[0]: raise
            remote.update(started=True, offset=0); set_job(job, remote=remote, stage='queued', percent=None)
            note('The job is running on the GPU server.')
        misses = 0
        while True:
            if cancelled(): return
            try:
                state, log, offset, alive = remote_gpu.status(cfg, job, remote.get('offset', 0))
                misses = 0
            except remote_gpu.Unreachable as error:
                misses += 1
                set_job(job, message=f'{error} The job keeps running on the server; reconnecting.')
                if STOP.wait(min(60, 5 * misses)): return
                continue
            if log: note(log); remote['offset'] = offset
            if state:
                set_job(job, remote=remote, stage=state['stage'], message=state.get('message'), percent=state.get('percent'),
                        step=state.get('step'), gpu_job=state.get('gpu_job'), registered_frames=state.get('registered_frames'))
                if state['state'] == 'done': break
                if state['state'] in ('failed', 'cancelled'):
                    raise RuntimeError(state.get('error') or 'The job was cancelled on the server.')
            if not alive and not log:
                raise RuntimeError('The job stopped on the GPU server without finishing. Retry it.')
            if STOP.wait(4): return
        target = STATE / (job['id'] + '.ply')
        set_job(job, stage='downloading', percent=0, message='Copying the finished model back')
        if not remote_gpu.fetch(cfg, job, state, target, percent, cancelled): return
        set_job(job, stage='registering', percent=None, message='Checking the model and adding it to the library')
        with target.open('rb') as stream:
            entry = add_model(job['name'], stream, target.stat().st_size, hosted='backend')
        if entry.get('splat') is None: raise RuntimeError('The result is not a Gaussian splat.')
        target.unlink()
        set_job(job, state='completed', stage='completed', model_id=entry['id'], finished=time.time(), percent=None,
                message='Added to the Model Library')
        note(f'Added to the Model Library as {entry["id"]}.')
    except Exception as error:
        if job['state'] != 'cancelled':
            note(f'FAILED: {error}')
            set_job(job, state='failed', error=str(error), finished=time.time(), percent=None)

def worker():
    global PROCESS
    active = {}
    while not STOP.wait(.5):
        # the server queues GPU work itself, so several jobs may be followed at once
        with LOCK:
            for j in reversed(JOBS):
                if 'remote' in j and j['state'] in ('queued', 'processing') and not (j['id'] in active and active[j['id']].is_alive()):
                    if sum(t.is_alive() for t in active.values()) >= 4: break
                    set_job(j, state='processing', started=j.get('started') or time.time())
                    active[j['id']] = threading.Thread(target=remote_worker, args=(j,), daemon=True); active[j['id']].start()
            job = next((j for j in reversed(JOBS) if j['state']=='queued' and 'remote' not in j), None)
            if not job: continue
            job.update(state='processing', started=time.time(), stage='processing')
            save(job)
        log_path = STATE / (job['id'] + '.log')
        try:
            with socket.socket() as sock:
                sock.bind(('127.0.0.1',0)); port = sock.getsockname()[1]
            job['viewer_url'] = f'http://127.0.0.1:{port}'
            device = 'mps' if sys.platform=='darwin' else 'cuda'
            command = [python_path(), '-u', str(ROOT/'scripts/pipeline/reconstruct.py'), job['video'], job['model_id'], '--iterations', str(job['iterations']), '--method', 'nerfacto', '--device', device, '--viewer-port', str(port), '--execute']
            with log_path.open('w', encoding='utf-8') as log:
                with LOCK:
                    if job['state']=='cancelled': continue
                    popen_kwargs = {'stdout': subprocess.PIPE, 'stderr': subprocess.STDOUT, 'text': True, 'bufsize': 1, 'env': environment(), 'cwd': ROOT}
                    if sys.platform != 'win32':
                        popen_kwargs['start_new_session'] = True
                    else:
                        popen_kwargs['creationflags'] = subprocess.CREATE_NEW_PROCESS_GROUP
                    PROCESS = subprocess.Popen(command, **popen_kwargs)
                    job['pid'] = PROCESS.pid
                    save(job)
                for raw in PROCESS.stdout:
                    line = ANSI.sub('',raw)
                    log.write(line); log.flush()
                    with LOCK:
                        if line.startswith('NAMMA_STAGE '):
                            job['stage'] = line.strip().split()[-1]
                            job['stage_started'] = time.time()
                        if 'Viewer running locally at:' in line or ('HTTP' in line and job['viewer_url'] in line): job['viewer_ready'] = True
                        match = re.search(r'(\d+)\s+\(([\d.]+)%\)', line)
                        if match and job.get('stage')=='training':
                            step = int(match[1]); job['step'] = step
                            job['percent'] = min(100, 100*step/job['iterations'])
                            elapsed = time.time()-job.get('stage_started', time.time())
                            if step > 10: job['eta_seconds'] = round(elapsed / step * max(0,job['iterations']-step))
                        save(job)
                code = PROCESS.wait()
            with LOCK:
                if job['state'] != 'cancelled':
                    job['state'] = 'completed' if code==0 else 'failed'
                    if code: job['error'] = 'Pipeline stopped. Inspect the log below; your input and partial results are preserved.'
                job['finished'] = time.time(); job['viewer_ready'] = False
                if code==0 and job['state']=='completed': rename(job['model_id'], job['name'])
                save(job)
        except Exception as exc:
            with LOCK:
                job.update(state='failed', error=str(exc)); save(job)
        finally:
            with LOCK: PROCESS = None

def rename(model_id, name):
    with (APP / 'models.lock').open('a', encoding='utf-8') as lock:
        with file_lock(lock, exclusive=True):
            return _rename(model_id, name)

def _rename(model_id, name):
    if not isinstance(name,str) or not 1 <= len(name.strip()) <= 100: raise ValueError('Name must be 1–100 characters.')
    path = APP / 'models.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    model = next((m for m in data['models'] if m['id']==model_id), None)
    if model is None: raise ValueError('Model not found.')
    model['name'] = name.strip()
    temp = path.with_suffix('.admin.tmp')
    temp.write_text(json.dumps(data, indent=2)+'\n', encoding='utf-8')
    temp.replace(path)

def save_view(model_id, state):
    if not isinstance(state, dict) or state.get('modelId') != model_id:
        raise ValueError('View must belong to this model')
    import math
    def finite(value):
        return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value)
    for field in ['position', 'rotation']:
        if not isinstance(state.get(field), dict) or not all(finite(state[field].get(k)) for k in 'xyz'):
            raise ValueError('Invalid model transform')
    if not finite(state.get('scale')) or state['scale'] <= 0: raise ValueError('Invalid scale')
    camera = state.get('camera', {})
    for field, size in [('position',3), ('quaternion',4), ('target',3)]:
        values = camera.get(field)
        if not isinstance(values,list) or len(values)!=size or not all(finite(v) for v in values):
            raise ValueError('Invalid camera')
    for field in ['fov','near','far','zoom']:
        if not finite(camera.get(field)) or camera[field]<=0: raise ValueError('Invalid camera projection')
    if camera['near']>=camera['far'] or camera['fov']>=180: raise ValueError('Invalid camera range')
    crop = state.get('crop', {})
    for field in ['xMin','xMax','yMin','yMax','zMin','zMax']:
        try: value = float(crop[field])
        except (KeyError,TypeError,ValueError): raise ValueError('Invalid crop')
        if not math.isfinite(value) or not 0<=value<=100: raise ValueError('Invalid crop')
    if state.get('assetType') not in ['gaussian','pointcloud','stl','ply']: raise ValueError('Invalid asset')
    with (APP/'models.lock').open('a', encoding='utf-8') as lock:
        with file_lock(lock, exclusive=True):
            path = APP/'models.json'
            data = json.loads(path.read_text(encoding='utf-8'))
            model = next((m for m in data['models'] if m['id']==model_id),None)
            if model is None: raise ValueError('Unknown model')
            model['viewState'] = state
            temp = path.with_suffix('.view.tmp')
            temp.write_text(json.dumps(data, indent=2)+'\n', encoding='utf-8')
            temp.replace(path)

class Conflict(ValueError):
    """The stored location changed since the editor read it."""

POI_TEXT = {'name': 100, 'category': 60, 'description': 2000, 'floorId': 60, 'info': 2000}
POI_LIMIT = 500

def clean_poi(poi):
    """A location with only the known fields, or ValueError."""
    import math
    if not isinstance(poi, dict) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', str(poi.get('id', ''))):
        raise ValueError('Invalid location id')
    out = {'id': str(poi['id'])}
    for field, limit in POI_TEXT.items():
        value = poi.get(field, '')
        if not isinstance(value, str) or len(value) > limit: raise ValueError(f'{field} is too long or not text')
        out[field] = value.strip()
    if not out['name'] or not out['category']: raise ValueError('A location needs a name and a category.')
    position = poi.get('position')
    if not isinstance(position, dict) or not all(
            isinstance(position.get(k), (int, float)) and not isinstance(position.get(k), bool) and math.isfinite(position[k]) for k in 'xyz'):
        raise ValueError('Invalid location position')
    out['position'] = {k: position[k] for k in 'xyz'}
    thumbnail = poi.get('thumbnail')
    if thumbnail is not None and not (isinstance(thumbnail, str) and len(thumbnail) <= 200_000
            and re.fullmatch(r'data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+', thumbnail)):
        raise ValueError('Thumbnail must be a small JPEG, PNG or WebP image.')
    out['thumbnail'] = thumbnail
    out['hidden'] = poi.get('hidden') is True
    return out

def change_poi(body):
    """Create, update or delete one location of one model; returns the model's list.

    Saving is by id, so a repeated request can never create a second copy."""
    model_id, op = body.get('modelId'), body.get('op')
    with (APP / 'models.lock').open('a', encoding='utf-8') as lock:
        with file_lock(lock, exclusive=True):
            data = json.loads((APP / 'models.json').read_text(encoding='utf-8'))
            # only ids from the manifest are ever turned into a file name
            if not any(m['id'] == model_id for m in data['models']): raise ValueError('Unknown model')
            path = APP / 'pois' / f'{model_id}.json'
            if path.is_file():
                pois = json.loads(path.read_text(encoding='utf-8'))['pois']
            else:
                # first change: keep the locations that came with the scan
                seed = body.get('seed', [])
                if not isinstance(seed, list) or len(seed) > POI_LIMIT: raise ValueError('Invalid locations')
                pois = [{**clean_poi(p), 'createdAt': '', 'updatedAt': ''} for p in seed]
            now = time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime()) + f'.{time.time_ns() % 10**9:09d}Z'
            if op == 'save':
                poi = clean_poi(body.get('poi'))
                base = body.get('baseUpdatedAt')
                index = next((i for i, p in enumerate(pois) if p['id'] == poi['id']), None)
                if index is None:
                    if base is not None: raise Conflict('This location was deleted elsewhere. Reload the page.')
                    if len(pois) >= POI_LIMIT: raise ValueError(f'A model can hold {POI_LIMIT} locations.')
                    pois.append({**poi, 'createdAt': now, 'updatedAt': now})
                else:
                    old = pois[index]
                    # a retry of a save that already succeeded changes nothing
                    if all(old.get(k) == v for k, v in poi.items()): return pois
                    if base != old['updatedAt']: raise Conflict('This location was changed elsewhere. Reload the page.')
                    pois[index] = {**poi, 'createdAt': old['createdAt'], 'updatedAt': now}
            elif op == 'delete':
                pois = [p for p in pois if p['id'] != body.get('id')]
            else:
                raise ValueError('Unknown operation')
            path.parent.mkdir(exist_ok=True)
            temp = path.with_suffix('.tmp')
            temp.write_text(json.dumps({'version': 2, 'modelId': model_id, 'frame': 'model', 'pois': pois}, indent=1) + '\n', encoding='utf-8')
            temp.replace(path)
            return pois

def automation(action, body):
    """The Model Editor's requests; numpy and friends are only needed once this is used."""
    from automation import store
    model, run = body.get('modelId'), body.get('runId')
    if action == 'runs': return {'runs': store.runs(APP, model), **store.versions(APP, model)}
    if action == 'result': return store.result(APP, model, run)
    if action == 'start': return {'runId': store.start(APP, model)}
    if action == 'regenerate': store.regenerate(APP, model, run, body.get('stage'), body.get('params'))
    elif action == 'review': store.save_review(APP, model, run, body.get('review'))
    elif action == 'approve': return store.approve(APP, model, run, body.get('accepted', []), body.get('review', {}))
    elif action == 'rollback': store.rollback(APP, model, body.get('version'))
    else: raise ValueError('Unknown automation request')
    return {'ok': True}

def add_piece(ident, offset, stream, length):
    """One piece of a large upload. Tunnels limit a single request, so videos arrive in parts."""
    if not re.fullmatch('[a-f0-9]{32}', ident): raise ValueError('Invalid upload id')
    if not 0 < length <= 64*1024*1024: raise ValueError('Invalid piece size')
    path = STATE / (ident + '.part')
    have = path.stat().st_size if path.exists() else 0
    data = stream.read(length)
    if len(data) != length: raise ValueError('Upload interrupted')
    # a repeated or out-of-order piece is not written; the sender carries on from `have`
    if offset != have: return have
    if have + length > MAX_VIDEO: raise ValueError('Choose a video of 3 GB or less.')
    if shutil.disk_usage(STATE).free < length + 5*1024**3: raise ValueError('The server is out of disk space.')
    with path.open('ab') as output: output.write(data)
    return have + length

def model_kind(header):
    """'splat' or 'pointcloud' for a viewable binary PLY, judged by its header."""
    end = header.find(b'end_header')
    if not header.startswith(b'ply') or end < 0 or b'format binary_little_endian' not in header[:end]:
        raise ValueError('Choose a binary .ply file (Gaussian splat or coloured point cloud).')
    names = {line.split()[-1] for line in header[:end].split(b'\n') if line.startswith(b'property')}
    if {b'x', b'y', b'z', b'f_dc_0', b'opacity', b'scale_0', b'rot_0'} <= names: return 'splat'
    if {b'x', b'y', b'z', b'red', b'green', b'blue'} <= names: return 'pointcloud'
    raise ValueError('This PLY is neither a Gaussian splat nor a coloured point cloud.')

def add_model(name, stream, length, hosted=None, like=None):
    """Store an uploaded PLY under models/ and register it in models.json.

    `like` is the model this one is an edited copy of: its view and walkable area carry over."""
    name = name.strip()[:100]
    if not name: raise ValueError('Give the model a name.')
    if not 0 < length <= 4 * 1024**3: raise ValueError('Choose a .ply smaller than 4 GB.')
    slug = re.sub('[^a-z0-9]+', '-', name.lower()).strip('-')[:40] or 'model'
    ident = f'{slug}-{uuid.uuid4().hex[:6]}'
    relative = f'models/{ident}/splat.ply'
    target = resolve_asset_path(APP, relative)
    target.parent.mkdir(parents=True, exist_ok=False)
    try:
        with target.open('xb') as output:
            remaining, header = length, b''
            while remaining:
                chunk = stream.read(min(1024*1024, remaining))
                if not chunk: raise ValueError('Upload interrupted')
                output.write(chunk); remaining -= len(chunk)
                if len(header) < 65536: header += chunk[:65536 - len(header)]
        kind = model_kind(header)
    except Exception:
        target.unlink(missing_ok=True); target.parent.rmdir()
        raise
    entry = {'id': ident, 'name': name, 'method': 'splatfacto' if kind == 'splat' else 'nerfacto',
             'timestamp': time.strftime('%Y-%m-%d'), 'defaultAsset': 'gaussian' if kind == 'splat' else 'pointcloud',
             ('splat' if kind == 'splat' else 'pointcloud'): relative, 'units': 'uncalibrated reconstruction units'}
    if hosted: entry['hosted'] = hosted
    # Nerfstudio exports are Z-up and say so in the header
    if b'Vertical Axis: z' in header: entry['cameraUp'] = [0, 0, 1]
    with (APP / 'models.lock').open('a', encoding='utf-8') as lock:
        with file_lock(lock, exclusive=True):
            path = APP / 'models.json'
            data = json.loads(path.read_text(encoding='utf-8'))
            source = next((m for m in data['models'] if m['id'] == like), None) if like else None
            if source:
                for key in ('viewState', 'boundaryConfig', 'cameraUp', 'hosted', 'movementSpeedScale'):
                    if key in source: entry.setdefault(key, source[key])
                if 'viewState' in entry: entry['viewState'] = {**entry['viewState'], 'modelId': ident}
                try: approved = json.loads((APP / 'spatial' / like / 'approved.json').read_text(encoding='utf-8'))
                except (OSError, ValueError): approved = {}
                if approved.get('boundary'): entry['boundaryConfig'] = approved['boundary']
            data['models'].append(entry)
            data['latest'] = ident
            temp = path.with_suffix('.add.tmp')
            temp.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
            temp.replace(path)
    return entry

def erase_copy(model_id, name, count, bits):
    """Add a copy of a model without the splats marked in the viewer's eraser. The original stays."""
    import base64
    import numpy as np
    model = next((m for m in json.loads((APP / 'models.json').read_text(encoding='utf-8'))['models'] if m['id'] == model_id), None)
    if not model or not model.get('splat'): raise ValueError('Unknown model.')
    source = resolve_asset_path(APP, model['splat'])
    with source.open('rb') as stream:
        start = stream.read(65536)
    end = start.find(b'end_header\n')
    found = re.search(rb'element vertex (\d+)', start[:max(end, 0)])
    if not found: raise ValueError('This model cannot be edited.')
    total, offset = int(found[1]), end + len(b'end_header\n')
    stride, rest = divmod(source.stat().st_size - offset, total)
    if rest: raise ValueError('This model cannot be edited.')
    unpack = lambda text, n: np.unpackbits(np.frombuffer(base64.b64decode(text), np.uint8))[:n].astype(bool)
    keep = np.ones(total, bool)
    if count != total or len(unpack(bits, total)) != total: raise ValueError('The model has changed since it was opened. Reload the page and erase again.')
    keep[unpack(bits, total)] = False
    left = int(keep.sum())
    if not left: raise ValueError('This would remove every splat.')
    if shutil.disk_usage(APP).free < left * stride + 1024**3: raise ValueError('Not enough disk space: free some up and try again.')
    class Kept:
        """The new file, produced while it is being read."""
        def __init__(self, stream):
            self.stream, self.at = stream, 0
            self.buffer = start[:offset].replace(found[0], b'element vertex %d' % left, 1)
            self.length = len(self.buffer) + left * stride
            stream.seek(offset)
        def read(self, size):
            while len(self.buffer) < size and self.at < total:
                n = min(65536, total - self.at)
                rows = np.frombuffer(self.stream.read(n * stride), np.uint8).reshape(n, stride)
                self.buffer += rows[keep[self.at:self.at + n]].tobytes()
                self.at += n
            out, self.buffer = self.buffer[:size], self.buffer[size:]
            return out
    with source.open('rb') as stream:
        kept = Kept(stream)
        entry = add_model(name, kept, kept.length, like=model_id)
    # AI Clean features are one row per splat: the copy keeps the rows of the splats it kept
    return {**entry, 'saga': carry_saga(model, keep, entry)}

def carry_saga(model, keep, entry):
    """Give an erased copy the AI Clean features of the splats it kept. Never fails the copy."""
    try:
        from saga import bundle
        old = bundle.folder_of(model, APP)
        if not (old / bundle.META).exists(): return None
        bundle.subset(old, bundle.folder_of(entry, APP), keep, resolve_asset_path(APP, entry['splat']))
        return 'copied'
    except Exception as exc:
        return f'not copied: {exc}'

class Handler(SimpleHTTPRequestHandler):
    # Windows registry entries can otherwise serve scripts as text/plain, which browsers refuse
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css'}
    def __init__(self,*args,**kwargs): super().__init__(*args,directory=str(APP),**kwargs)
    def log_message(self,*args): pass
    def end_headers(self):
        # the opening page's films are large and carry a version in their address
        self.send_header('Cache-Control','public, max-age=86400' if urlparse(self.path).path.startswith('/home/') else 'no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        super().end_headers()
    def send_head(self):
        """Films are sent in parts, so a browser can start at once and jump around in them."""
        path = urlparse(self.path).path
        if not (path.startswith('/home/') and path.endswith('.mp4')): return super().send_head()
        try: stream = open(self.translate_path(self.path), 'rb')
        except OSError: self.send_error(404); return None
        size = os.fstat(stream.fileno()).st_size
        asked = re.fullmatch(r'bytes=(\d*)-(\d*)', self.headers.get('Range', ''))
        first, last = 0, size - 1
        if asked and any(asked.groups()):
            first = int(asked[1]) if asked[1] else max(0, size - int(asked[2]))
            if asked[1] and asked[2]: last = min(last, int(asked[2]))
            if first > last:
                stream.close(); self.send_response(416); self.send_header('Content-Range', f'bytes */{size}'); self.send_header('Content-Length', '0'); self.end_headers(); return None
            self.send_response(206); self.send_header('Content-Range', f'bytes {first}-{last}/{size}')
        else: self.send_response(200)
        self.send_header('Content-Type', 'video/mp4'); self.send_header('Accept-Ranges', 'bytes'); self.send_header('Content-Length', str(last - first + 1)); self.end_headers()
        stream.seek(first)
        self.remaining = last - first + 1
        return stream
    def copyfile(self, source, outputfile):
        left = self.__dict__.pop('remaining', None)
        if left is None: return super().copyfile(source, outputfile)
        while left > 0 and (chunk := source.read(min(left, 256*1024))):
            try: outputfile.write(chunk)
            except (ConnectionError, TimeoutError): return  # the browser has what it wanted
            left -= len(chunk)
    def translate_path(self, path):
        clean_path = urlparse(path).path
        code = re.fullmatch(r'/automation/(__init__|analysis|pipeline|store)\.py', clean_path)
        if code:  # served from the source, so there is only one copy of it
            return str(ROOT / 'scripts/automation' / f'{code[1]}.py')
        if clean_path.startswith('/models/'):
            resolved = resolve_asset_path(APP, clean_path.lstrip('/'))
            if resolved.is_file():
                return str(resolved)
        return super().translate_path(path)
    def answer(self,data,status=200):
        body=json.dumps(data).encode('utf-8');self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def valid_host(self):
        return self.headers.get('Host') in {f'127.0.0.1:{self.server.server_port}',f'localhost:{self.server.server_port}'}
    def do_GET(self):
        if not self.valid_host(): return self.answer({'error':'Local access only'},403)
        url=urlparse(self.path)
        if url.path=='/api/status':
            import remote_gpu
            cfg = remote_gpu.config()
            with LOCK: return self.answer({'token':TOKEN,'jobs':JOBS,'history':HISTORY,'presets':PRESETS,'gpu':bool(cfg)})
        if url.path=='/api/models': return self.answer(models())
        if url.path in ['/api/buildings','/api/building','/api/space']:
            import buildings
            query=parse_qs(url.query)
            try:
                if url.path=='/api/buildings': return self.answer({'buildings':buildings.listing(APP)})
                if url.path=='/api/building': return self.answer(buildings.load(APP, query.get('id',[''])[0]))
                return self.answer(buildings.space(APP, query.get('model',[''])[0]))
            except (ValueError, KeyError, OSError, ImportError) as exc:
                return self.answer({'error':str(exc)},400)
        if url.path in ['/api/automation/runs','/api/automation/result']:
            query=parse_qs(url.query)
            try:
                return self.answer(automation(url.path.split('/')[-1], {'modelId':query.get('model',[''])[0],'runId':query.get('run',[''])[0]}))
            except (ValueError, OSError, ImportError) as exc:
                return self.answer({'error':str(exc)},400)
        if url.path.startswith('/api/log/'):
            ident=url.path.split('/')[-1]
            if not re.fullmatch('[a-f0-9]{32}',ident): return self.answer({'error':'Unknown log'},404)
            try: offset=max(0,int(parse_qs(url.query).get('offset',['0'])[0]))
            except ValueError: return self.answer({'error':'Invalid log offset'},400)
            path=STATE/(ident+'.log')
            if not path.exists(): return self.answer({'text':'','offset':0})
            with path.open('rb') as stream:
                stream.seek(offset);data=stream.read(128*1024)
                return self.answer({'text':data.decode(errors='replace'),'offset':stream.tell()})
        if url.path=='/admin': self.path='/admin.html'
        super().do_GET()
    def do_POST(self):
        if not self.valid_host() or self.headers.get('X-Namma-Token')!=TOKEN:
            return self.answer({'error':'Refresh this local page before trying again.'},403)
        url=urlparse(self.path)
        try:
            length=int(self.headers.get('Content-Length','0'))
            if url.path=='/api/upload-chunk':
                query=parse_qs(url.query)
                self.connection.settimeout(300)
                return self.answer({'have':add_piece(query.get('id',[''])[0], int(query.get('offset',['-1'])[0]), self.rfile, length)})
            if url.path=='/api/upload':
                query=parse_qs(url.query);preset=query.get('preset',['balanced'])[0]
                if preset not in PRESETS: raise ValueError('Unknown preset')
                # either the body is the video, or it was already sent in pieces
                part=query.get('part',[''])[0]
                if part:
                    if not re.fullmatch('[a-f0-9]{32}', part) or not (STATE/(part+'.part')).is_file(): raise ValueError('The upload was not found: send the video again.')
                    length=(STATE/(part+'.part')).stat().st_size
                if length<=0 or length>MAX_VIDEO: raise ValueError('Choose a video of 3 GB or less.')
                if shutil.disk_usage(STATE).free < length+5*1024**3: raise ValueError('Free more disk space: upload plus at least 5 GB is required.')
                import remote_gpu
                remote = remote_gpu.config()
                needed = ['ffprobe','ssh','scp'] if remote else ['ns-process-data','ns-train','ns-export','colmap','ffmpeg','ffprobe']
                missing=[x for x in needed if not shutil.which(x,path=environment()['PATH'])]
                if missing: raise ValueError('Missing tools: '+', '.join(missing))
                ident=uuid.uuid4().hex
                suffix=Path(query.get('filename',['video.mp4'])[0]).suffix.lower()
                if suffix not in ['.mp4','.mov','.mkv','.avi','.webm','.m4v']: raise ValueError('Unsupported video extension')
                path=STATE/(ident+suffix)
                try:
                    self.connection.settimeout(120)
                    if part:
                        (STATE/(part+'.part')).replace(path)
                    else:
                        with path.open('xb') as output:
                            remaining=length
                            while remaining:
                                chunk=self.rfile.read(min(1024*1024,remaining))
                                if not chunk: raise ValueError('Upload interrupted')
                                output.write(chunk);remaining-=len(chunk)
                    probe=subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=codec_type:format=duration','-of','json',str(path)],capture_output=True,text=True,timeout=30,env=environment())
                    info=json.loads(probe.stdout or '{}')
                    if probe.returncode or not info.get('streams'): raise ValueError('File has no readable video stream')
                    # some containers report no length; only a known short one is refused
                    duration=info.get('format',{}).get('duration')
                    if duration not in (None,'N/A') and float(duration) < 5: raise ValueError('The video is too short: record at least 5 seconds, ideally 30 or more.')
                except Exception:
                    path.unlink(missing_ok=True);raise
                name=query.get('name',[Path(query.get('filename',['New model'])[0]).stem])[0].strip()[:100] or 'New model'
                digest=hashlib.sha256()
                with path.open('rb') as stream:
                    for block in iter(lambda: stream.read(1024*1024), b''): digest.update(block)
                job={'id':ident,'model_id':'capture-'+ident[:12],'name':name,'video':str(path),'state':'queued','stage':'queued','iterations':PRESETS[preset],'preset':preset,'created':time.time(),'sha256':digest.hexdigest()}
                if remote: job['remote']={'id':'capture-'+ident[:12]}
                with LOCK:
                    twin=next((j for j in JOBS if j.get('sha256')==job['sha256'] and j.get('preset')==preset and j['state'] in ('queued','processing')),None)
                    if twin: path.unlink(); return self.answer({**twin,'duplicate':True},200)
                    JOBS.insert(0,job);save(job)
                return self.answer(job,201)
            if url.path=='/api/add-model':
                query=parse_qs(url.query)
                self.connection.settimeout(300)
                return self.answer(add_model(query.get('name',[''])[0], self.rfile, length), 201)
            if url.path.startswith('/api/automation/'):
                if not 0<length<=8*1024*1024: raise ValueError('Request too large')
                body=json.loads(self.rfile.read(length))
                if not isinstance(body,dict): raise ValueError('Expected a JSON object')
                with LOCK: return self.answer(automation(url.path.split('/')[-1], body))
            if url.path=='/api/erase-copy':
                if not 0<length<=16*1024*1024: raise ValueError('Request too large')
                body=json.loads(self.rfile.read(length))
                if not isinstance(body,dict) or not isinstance(body.get('count'),int) or not 0<body['count']<10**9: raise ValueError('Expected a JSON object')
                return self.answer(erase_copy(str(body['id']), str(body['name']), body['count'], str(body['bits'])), 201)
            if url.path=='/api/buildings':
                import buildings
                if not 0<length<=16*1024*1024: raise ValueError('Request too large')
                body=json.loads(self.rfile.read(length))
                if not isinstance(body,dict): raise ValueError('Expected a JSON object')
                try: return self.answer(buildings.change(APP, body))
                except buildings.Conflict as exc: raise Conflict(str(exc))
            if url.path=='/api/pois':
                # thumbnails and the first-time seed make these larger than other requests
                if not 0<length<=8*1024*1024: raise ValueError('Request too large')
                body=json.loads(self.rfile.read(length))
                if not isinstance(body,dict): raise ValueError('Expected a JSON object')
                return self.answer({'pois':change_poi(body)})
            if length>16384: raise ValueError('Request too large')
            body=json.loads(self.rfile.read(length))
            if not isinstance(body,dict): raise ValueError('Expected a JSON object')
            with LOCK:
                if url.path=='/api/view-state': save_view(body['id'],body['state'])
                elif url.path=='/api/rename': rename(body['id'],body['name'])
                elif url.path=='/api/cancel':
                    job=next(j for j in JOBS if j['id']==body['id'])
                    if job['state'] not in ['queued','processing']: raise ValueError('This run is already stopped')
                    active=job['state']=='processing' and 'remote' not in job;job['state']='cancelled';save(job)
                    if 'remote' in job and job['remote'].get('started'):
                        import remote_gpu
                        remote_gpu.cancel(remote_gpu.config(), job)
                elif url.path=='/api/retry':
                    job=next(j for j in JOBS if j['id']==body['id'])
                    if job['state'] not in ['failed','cancelled','interrupted']: raise ValueError('Only a stopped run can be retried')
                    if not Path(job['video']).is_file(): raise ValueError('The uploaded video is no longer here: upload it again.')
                    alive=None;unstarted=False
                    if 'remote' in job:
                        import remote_gpu
                        try:
                            found=remote_gpu.status(remote_gpu.config(), job, 0)
                            # still running or already finished there: reconnect, do not train again
                            if found[0] and (found[0]['state']=='done' or (found[0]['state']=='running' and found[3])): alive=found[0]
                            # it never began there: keep the folder, so the uploaded video is not sent again
                            unstarted=not found[0] and not found[3]
                        except (remote_gpu.Unreachable, RuntimeError, ValueError):
                            pass
                    if alive:
                        job['remote'].update(started=True, offset=0)
                    elif 'remote' in job and not unstarted:
                        attempt=job.get('attempt',1)+1
                        job.update(attempt=attempt,remote={'id':f"{job['model_id'].split('-r')[0]}-r{attempt}" if job['model_id'].startswith('capture-') else f"capture-{job['id'][:12]}-r{attempt}"})
                    for key in ['error','percent','step','gpu_job','finished','message']: job.pop(key,None)
                    job.update(state='queued',stage='queued');save(job)
                else: return self.answer({'error':'Unknown endpoint'},404)
            if url.path=='/api/cancel' and active: terminate()
            return self.answer({'ok':True})
        except Conflict as exc:
            self.answer({'error':str(exc)},409)
        except (ValueError, KeyError, StopIteration, OSError, ImportError, RuntimeError, subprocess.TimeoutExpired) as exc:
            self.answer({'error':str(exc) or 'Unknown run'},400)

def start_worker():
    """Load saved jobs and begin processing them."""
    global HISTORY
    STATE.mkdir(parents=True,exist_ok=True)
    for path in STATE.glob('*.json'):
        job=json.loads(path.read_text(encoding='utf-8'))
        if job['state'] in ['processing','queued'] and 'remote' not in job:
            job.update(state='interrupted',error='Dashboard stopped before completion. Partial results are preserved.');save(job)
        JOBS.append(job)  # GPU server jobs carry on there; the worker reconnects to them
    JOBS.sort(key=lambda j:j['created'],reverse=True)
    HISTORY=history()
    threading.Thread(target=worker,daemon=True).start()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,default=8080);parser.add_argument('--no-browser',action='store_true');args=parser.parse_args()
    STATE.mkdir(parents=True,exist_ok=True)
    lockfile=(STATE/'server.lock').open('w', encoding='utf-8')
    try:
        if sys.platform == 'win32':
            import msvcrt
            lockfile.seek(0)
            msvcrt.locking(lockfile.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lockfile, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except (BlockingIOError, PermissionError, OSError): raise SystemExit('Another training dashboard is already running.')
    start_worker()
    server=ThreadingHTTPServer(('127.0.0.1',args.port),Handler)
    def shutdown(): STOP.set();terminate()
    atexit.register(shutdown)
    signal.signal(signal.SIGTERM,lambda *_:sys.exit(0))
    print(f'Namma Space dashboard: http://127.0.0.1:{args.port}/admin',flush=True)
    if not args.no_browser: webbrowser.open(f'http://127.0.0.1:{args.port}/admin')
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: shutdown();server.server_close()
if __name__=='__main__': main()

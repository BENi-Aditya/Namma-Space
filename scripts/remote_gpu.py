"""The website backend's side of a reconstruction on the GPU server, over SSH.

Configured by namma-space-project/.work/gpu.json (never committed):
    {"host": "user@server", "dir": "/workspace/namma-recon", "vram": 14}
SSH must work with a key, without a password prompt. No port is opened on the server and
nothing secret ever reaches the browser.
"""
import concurrent.futures
import json
import shlex
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / 'namma-space-project/.work/gpu.json'
# what the server needs of this project to run the existing pipeline
SCRIPTS = ['scripts/pipeline/reconstruct.py', 'scripts/pipeline/export_model.py', 'scripts/platform_compat.py',
           'scripts/pipeline/select_frames_opencv.py', 'scripts/pipeline/extract_selected_frames.py']
TIME_LIMITS = {'preview': 30, 'balanced': 90, 'quality': 240}
SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4']


class Unreachable(Exception):
    """The connection failed; the job on the server is unaffected."""


def config():
    try:
        data = json.loads(CONFIG.read_text(encoding='utf-8'))
    except (FileNotFoundError, ValueError):
        return None
    host, folder = str(data.get('host', '')), str(data.get('dir', '/workspace/namma-recon')).rstrip('/')
    # both end up in command lines
    import re
    if not re.fullmatch(r'[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+|[A-Za-z0-9_.-]+', host) or not re.fullmatch(r'/[A-Za-z0-9_./-]+', folder):
        return None
    return {'host': host, 'dir': folder, 'vram': int(data.get('vram', 14))}


def ssh(cfg, command, timeout=60, data=None, binary=False):
    try:
        # without stdin of its own, Windows ssh waits on the server's console and never connects
        result = subprocess.run(['ssh', *SSH, cfg['host'], command], capture_output=True, input=data,
                                stdin=None if data is not None else subprocess.DEVNULL, timeout=timeout)
    except (subprocess.TimeoutExpired, OSError) as error:
        raise Unreachable(f'Cannot reach the GPU server ({type(error).__name__}).') from None
    if result.returncode == 255:
        why = result.stderr.decode(errors='replace').strip().splitlines()[-1:] or ['']
        raise Unreachable(f'Cannot reach the GPU server. Check the Tailscale connection and SSH key. ({why[0][:160]})')
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors='replace').strip()[-300:] or f'Remote command failed ({result.returncode}).')
    return result.stdout if binary else result.stdout.decode(errors='replace')


def steady(cfg, command, data=None, timeout=60, binary=False):
    """For commands that are safe to repeat: the link to the server stalls now and then."""
    for attempt in range(8):
        try:
            return ssh(cfg, command, timeout=timeout, data=data, binary=binary)
        except Unreachable:
            if attempt == 7:
                raise
            time.sleep(min(60, 5 * (attempt + 1)))


def check(cfg):
    """Is the server ready? Returns free disk space in bytes."""
    out = steady(cfg, 'command -v gpu >/dev/null && test -x /workspace/.local/bin/ns-train && command -v colmap >/dev/null '
                   f'&& mkdir -p {cfg["dir"]}/jobs && df -B1 --output=avail {cfg["dir"]} | tail -1')
    return int(out.strip())


WIDTH = 8
PIECE = 2 * 1024 * 1024  # small enough to get through a phone hotspot before timing out


def copy(cfg, source, target, total, progress, cancelled):
    """Copy one file piece by piece, so a dropped connection costs one piece and a retry resumes."""
    prefix = cfg['host'] + ':'
    upload = not str(source).startswith(prefix)
    remote = shlex.quote(str(target if upload else source)[len(prefix):])
    local = Path(source if upload else target)
    if upload:
        have = int(steady(cfg, f'stat -c %s {remote} 2>/dev/null || echo 0').strip())
    else:
        have = local.stat().st_size if local.exists() else 0
    pieces = (total + PIECE - 1) // PIECE
    if upload:
        # several pieces at once: the relayed link is limited per connection. They go in batches, so
        # after a drop only the last batch can be missing and the size on the server shows where to resume.
        first = max(0, min(have, total) // PIECE - WIDTH)
        with open(local, 'rb') as handle, concurrent.futures.ThreadPoolExecutor(WIDTH) as pool:
            for start in range(first, pieces, WIDTH):
                if cancelled():
                    return False
                jobs = []
                for index in range(start, min(start + WIDTH, pieces)):
                    handle.seek(index * PIECE)
                    jobs.append(pool.submit(steady, cfg, f'dd of={remote} bs={PIECE} seek={index} iflag=fullblock conv=notrunc status=none',
                                            handle.read(PIECE), 180))
                for job in jobs:
                    job.result()
                progress(min(100.0, 100 * min(start + WIDTH, pieces) * PIECE / max(total, 1)))
    else:
        first = min(have, total) // PIECE  # the last partial piece is sent again
        with open(local, 'r+b' if local.exists() else 'w+b') as handle:
            for index in range(first, pieces):
                if cancelled():
                    return False
                handle.seek(index * PIECE)
                data = steady(cfg, f'dd if={remote} bs={PIECE} skip={index} count=1 iflag=fullblock status=none', timeout=180, binary=True)
                if len(data) != min(PIECE, total - index * PIECE):
                    raise Unreachable('A piece of the model arrived incomplete. Retry the job.')
                handle.write(data)
                progress(min(100.0, 100 * (index + 1) * PIECE / max(total, 1)))
            handle.truncate(total)
    if upload:
        steady(cfg, f'truncate -s {total} {remote}')
    return True


def start(cfg, job, progress, cancelled):
    """Send the pipeline scripts and the video, then start the detached runner."""
    remote = job['remote']
    folder = f'{cfg["dir"]}/jobs/{remote["id"]}'
    free = check(cfg)
    size = Path(job['video']).stat().st_size
    if free < size * 6 + 8 * 1024**3:
        raise RuntimeError(f'The GPU server has only {free // 1024**3} GB free, which is not enough for this video.')
    steady(cfg, f'mkdir -p {folder}/repo/scripts/pipeline {folder}/repo/apps/viewer {folder}/repo/namma-space-project/.work '
             f'&& echo \'{{"models": []}}\' > {folder}/repo/apps/viewer/models.json')
    for relative in [*SCRIPTS, 'scripts/gpu/runner.py']:
        text = (ROOT / relative).read_bytes().replace(b'\r\n', b'\n')
        target = f'{folder}/runner.py' if relative.endswith('runner.py') else f'{folder}/repo/{relative}'
        steady(cfg, f'cat > {target}', data=text)
    steady(cfg, f'rm -f {folder}/runner.out')  # left by a start that never got going
    name = 'video' + Path(job['video']).suffix.lower()
    # an earlier attempt of this job may already have sent the video: move it here instead of sending it again
    base = remote['id'].split('-r')[0]
    steady(cfg, f'cd {cfg["dir"]}/jobs && (test -s {folder}/{name} || for d in {base}*; do '
                f'test "$d" != {remote["id"]} && test "$(stat -c %s $d/{name} 2>/dev/null)" = {size} && mv $d/{name} {folder}/{name} && break; done; true)')
    if not copy(cfg, job['video'], f'{cfg["host"]}:{folder}/{name}', size, progress, cancelled):
        return False
    arrived = int(steady(cfg, f'stat -c %s {folder}/{name}').strip())
    if arrived != size:
        raise RuntimeError('The video did not arrive complete. Retry the job.')
    # the brackets detach it fully: nothing may keep the SSH channel open
    # safe to repeat: runner.out appears the moment it has been launched
    steady(cfg, f'cd {folder} && test -e runner.out || (setsid nohup python3 -u runner.py {folder} --id {remote["id"]} --video {name} '
             f'--iterations {int(job["iterations"])} --vram {cfg["vram"]} '
             f'--time {TIME_LIMITS[job["preset"]]}{" --careful" if job["preset"] == "quality" else ""} '
             f'> runner.out 2>&1 < /dev/null &)')
    return True


def status(cfg, job, offset):
    """(the runner's state or None, new log text, new offset, whether the runner is alive)."""
    folder = f'{cfg["dir"]}/jobs/{job["remote"]["id"]}'
    out = ssh(cfg, f'cat {folder}/state.json 2>/dev/null; echo; echo "@@@"; '
                   f'pgrep -f "[r]unner.py {folder} " >/dev/null && echo alive || echo gone; echo "@@@"; '
                   f'tail -c +{int(offset) + 1} {folder}/log.txt 2>/dev/null | head -c 65536')
    state_text, alive, log = out.split('@@@\n', 2)
    state = json.loads(state_text) if state_text.strip() else None
    return state, log, offset + len(log.encode()), alive.strip() == 'alive'


def fetch(cfg, job, state, target, progress, cancelled):
    """Download the finished model."""
    source = state['output']
    if not source.startswith(cfg['dir'] + '/'):
        raise RuntimeError('The server reported an unexpected output path.')
    if not copy(cfg, f'{cfg["host"]}:{source}', target, state['size'], progress, cancelled):
        return False
    if Path(target).stat().st_size != state['size']:
        raise RuntimeError('The model did not download completely. Retry the job.')
    return True


def cancel(cfg, job):
    ssh(cfg, f'touch {cfg["dir"]}/jobs/{job["remote"]["id"]}/cancel 2>/dev/null || true')

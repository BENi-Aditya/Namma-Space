"""The website backend's side of a reconstruction on the GPU server, over SSH.

Configured by namma-space-project/.work/gpu.json (never committed):
    {"host": "user@server", "dir": "/workspace/namma-recon", "vram": 14}
SSH must work with a key, without a password prompt. No port is opened on the server and
nothing secret ever reaches the browser.
"""
import json
import shlex
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / 'namma-space-project/.work/gpu.json'
# what the server needs of this project to run the existing pipeline
SCRIPTS = ['scripts/pipeline/reconstruct.py', 'scripts/pipeline/export_model.py', 'scripts/platform_compat.py']
TIME_LIMITS = {'preview': 30, 'balanced': 90, 'quality': 180}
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


def ssh(cfg, command, timeout=60, data=None):
    try:
        result = subprocess.run(['ssh', *SSH, cfg['host'], command], capture_output=True, input=data, timeout=timeout)
    except (subprocess.TimeoutExpired, OSError) as error:
        raise Unreachable(f'Cannot reach the GPU server ({type(error).__name__}).') from None
    if result.returncode == 255:
        raise Unreachable('Cannot reach the GPU server. Check the Tailscale connection and SSH key.')
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors='replace').strip()[-300:] or f'Remote command failed ({result.returncode}).')
    return result.stdout.decode(errors='replace')


def check(cfg):
    """Is the server ready? Returns free disk space in bytes."""
    out = ssh(cfg, 'command -v gpu >/dev/null && test -x /workspace/.local/bin/ns-train && command -v colmap >/dev/null '
                   f'&& mkdir -p {cfg["dir"]}/jobs && df -B1 --output=avail {cfg["dir"]} | tail -1')
    return int(out.strip())


def copy(cfg, source, target, total, progress, cancelled):
    """scp one file, reporting real progress from the size of what has arrived."""
    upload = not str(source).startswith(cfg['host'] + ':')
    for attempt in range(3):
        process = subprocess.Popen(['scp', *SSH, '-q', str(source), str(target)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        while process.poll() is None:
            time.sleep(3)
            if cancelled():
                process.terminate()
                return False
            try:
                size = int(ssh(cfg, f'stat -c %s {shlex.quote(str(target).split(":", 1)[1])} 2>/dev/null || echo 0').strip()) if upload else (Path(target).stat().st_size if Path(target).exists() else 0)
                progress(min(100.0, 100 * size / max(total, 1)))
            except (Unreachable, RuntimeError, ValueError):
                pass
        if process.returncode == 0:
            return True
        time.sleep(5 * (attempt + 1))
    raise Unreachable('The file transfer kept failing. Check the connection, then retry.')


def start(cfg, job, progress, cancelled):
    """Send the pipeline scripts and the video, then start the detached runner."""
    remote = job['remote']
    folder = f'{cfg["dir"]}/jobs/{remote["id"]}'
    free = check(cfg)
    size = Path(job['video']).stat().st_size
    if free < size * 6 + 8 * 1024**3:
        raise RuntimeError(f'The GPU server has only {free // 1024**3} GB free, which is not enough for this video.')
    ssh(cfg, f'mkdir -p {folder}/repo/scripts/pipeline {folder}/repo/apps/viewer {folder}/repo/namma-space-project/.work '
             f'&& echo \'{{"models": []}}\' > {folder}/repo/apps/viewer/models.json')
    for relative in [*SCRIPTS, 'scripts/gpu/runner.py']:
        text = (ROOT / relative).read_bytes().replace(b'\r\n', b'\n')
        target = f'{folder}/runner.py' if relative.endswith('runner.py') else f'{folder}/repo/{relative}'
        ssh(cfg, f'cat > {target}', data=text)
    name = 'video' + Path(job['video']).suffix.lower()
    if not copy(cfg, job['video'], f'{cfg["host"]}:{folder}/{name}', size, progress, cancelled):
        return False
    arrived = int(ssh(cfg, f'stat -c %s {folder}/{name}').strip())
    if arrived != size:
        raise RuntimeError('The video did not arrive complete. Retry the job.')
    # the brackets detach it fully: nothing may keep the SSH channel open
    ssh(cfg, f'cd {folder} && (setsid nohup python3 -u runner.py {folder} --id {remote["id"]} --video {name} '
             f'--iterations {int(job["iterations"])} --vram {cfg["vram"]} --time {TIME_LIMITS[job["preset"]]} '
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

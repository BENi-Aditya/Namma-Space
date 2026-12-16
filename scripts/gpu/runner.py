#!/usr/bin/env python3
"""Runs ON the GPU server, one job at a time, detached from whoever started it.

    python3 runner.py <job dir> --id ID --video NAME --iterations N --vram GB --time MIN

The job directory holds a copy of the project's reconstruction scripts (repo/), the video,
state.json (what is happening, written as it happens), log.txt and, if asked to stop, cancel.
Camera solving uses the CPU of this container; only training and export are submitted to the
shared GPU through the `gpu` reservation command.
"""
import argparse
import fcntl
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

ANSI = re.compile(r'\x1b\[[0-?]*[ -/]*[@-~]')
STEP = re.compile(r'^\s*(\d+)\s+\(([\d.]+)%\)')
ENVIRONMENT = ('export PATH=/workspace/.local/bin:$PATH; '
               'export PYTHONPATH=/workspace/.local/lib/python3.10/site-packages${PYTHONPATH:+:$PYTHONPATH}; '
               'export QT_QPA_PLATFORM=offscreen PYTHONUNBUFFERED=1')


class Cancelled(Exception):
    pass


class Job:
    def __init__(self, folder, args):
        self.dir, self.args = folder, args
        self.state = {'id': args.id, 'state': 'running', 'stage': 'queued', 'iterations': args.iterations,
                      'started': time.time(), 'pid': os.getpid()}
        self.log = (folder / 'log.txt').open('a', encoding='utf-8')
        self.lock = threading.Lock()

    def update(self, **changes):
        with self.lock:
            self.state.update(changes, updated=time.time())
            temp = self.dir / 'state.tmp'
            temp.write_text(json.dumps(self.state), encoding='utf-8')
            temp.replace(self.dir / 'state.json')

    def write(self, line):
        self.log.write(line + '\n')
        self.log.flush()

    def cancelled(self):
        return (self.dir / 'cancel').exists()

    def run(self, command, watch):
        """Run a command, logging it, letting `watch` read each line. Stops on cancel."""
        self.write('$ ' + (command if isinstance(command, str) else shlex.join(command)))
        process = subprocess.Popen(command, shell=isinstance(command, str), executable='/bin/bash' if isinstance(command, str) else None,
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace',
                                   bufsize=1, start_new_session=True, cwd=self.dir / 'repo')
        done = threading.Event()

        def guard():
            while not done.wait(2):
                if self.cancelled():
                    if self.state.get('gpu_job'):
                        subprocess.run(['gpu', 'cancel', str(self.state['gpu_job'])], capture_output=True)
                    try:
                        os.killpg(process.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                    return

        threading.Thread(target=guard, daemon=True).start()
        tail = []
        for raw in process.stdout:
            for line in ANSI.sub('', raw).replace('\r', '\n').split('\n'):
                if line.strip():
                    self.write(line)
                    tail = (tail + [line.strip()])[-40:]
                    watch(line)
        code = process.wait()
        done.set()
        if self.cancelled():
            raise Cancelled
        if code:
            useful = [t for t in tail if re.search(r'error|Error|failed|Only \d+ registered|cannot|No such|out of memory', t)]
            raise RuntimeError((useful or tail or [f'exit code {code}'])[-1][:400])

    # ---- stages ----------------------------------------------------------

    def command(self, stage, iterations):
        return ['python3', '-u', 'scripts/pipeline/reconstruct.py', str(self.dir / self.args.video), self.args.id,
                '--method', 'splatfacto', '--device', 'cuda', '--iterations', str(iterations), '--stage', stage, '--execute'] + (['--careful'] if self.args.careful else [])

    def prepare(self):
        self.update(stage='frames', message='Extracting frames')

        def watch(line):
            if 'Done converting video' in line or 'Extracting features' in line or 'feature_extractor' in line:
                self.update(stage='cameras', message='Solving camera positions (COLMAP, CPU)')
            elif 'Done matching' in line or 'mapper' in line.lower():
                self.update(stage='cameras', message='Building the sparse reconstruction')

        self.run(ENVIRONMENT + '; ' + shlex.join(self.command('prepare', self.args.iterations)), watch)
        record = json.loads((self.dir / 'repo/namma-space-project/.work' / self.args.id / 'run.json').read_text())
        self.update(registered_frames=record.get('registered_frames'))

    def train(self):
        self.update(stage='waiting_gpu', message='Waiting for a GPU reservation')

        def watch(line):
            found = re.search(r'\[gpu\] job (\d+)', line)
            if found:
                self.update(gpu_job=int(found[1]))
            if line.startswith('[gpu] running'):
                self.update(stage='training', message='Training Gaussian splats')
            elif line.startswith('[gpu] waiting') or line.startswith('[gpu] queued'):
                self.update(stage='waiting_gpu', message='Waiting for a GPU reservation')
            elif 'NAMMA_STAGE training' in line:
                self.update(stage='training', message='Training Gaussian splats')
            elif 'NAMMA_STAGE exporting' in line:
                self.update(stage='exporting', message='Exporting the model', percent=None)
            step = STEP.match(line)
            if step and self.state.get('stage') == 'training':
                self.update(step=int(step[1]), percent=min(100.0, float(step[2])))

        inner = ENVIRONMENT + f'; cd {shlex.quote(str(self.dir / "repo"))}; ' + shlex.join(self.command('train', self.args.iterations))
        self.run(['gpu', '--vram', str(self.args.vram), '--time', str(self.args.time), 'bash', '-lc', inner], watch)

    def check(self):
        self.update(stage='validating', message='Checking the exported model', percent=None)
        ply = self.dir / 'repo/apps/viewer/models' / self.args.id / 'splat.ply'
        if not ply.is_file() or ply.stat().st_size < 100_000:
            raise RuntimeError('Training finished but no usable splat.ply was produced.')
        with ply.open('rb') as stream:
            header = stream.read(16384)
        if not header.startswith(b'ply') or b'end_header' not in header or b'opacity' not in header:
            raise RuntimeError('The exported file is not a Gaussian splat PLY.')
        self.update(output=str(ply), size=ply.stat().st_size)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--id', required=True)
    parser.add_argument('--video', required=True)
    parser.add_argument('--iterations', type=int, required=True)
    parser.add_argument('--vram', type=int, default=14)
    parser.add_argument('--time', type=int, default=90)
    parser.add_argument('--careful', action='store_true')
    args = parser.parse_args()
    job = Job(args.folder.resolve(), args)
    job.update(message='Waiting for earlier jobs on this server')
    try:
        with (job.dir.parent.parent / 'queue.lock').open('a') as queue:
            while True:
                if job.cancelled():
                    raise Cancelled
                try:
                    fcntl.flock(queue, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    time.sleep(5)
            job.prepare()
            job.train()
            job.check()
        job.update(state='done', stage='done', message='Ready to download', finished=time.time())
    except Cancelled:
        job.update(state='cancelled', stage='cancelled', message='Cancelled', finished=time.time())
    except Exception as error:
        job.write(f'FAILED: {error}')
        job.update(state='failed', error=str(error), failed_stage=job.state.get('stage'), finished=time.time())
        sys.exit(1)


if __name__ == '__main__':
    main()

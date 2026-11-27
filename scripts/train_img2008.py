import os
import sys
import subprocess
import glob
import time

print('=== Starting IMG_2008 8000-Iteration Training Pipeline ===', flush=True)
data_dir = '/workspace/namma-space-2008/from-scratch/nerfstudio-data'
output_dir = '/workspace/outputs/IMG_2008_8000'
export_dir = '/workspace/exports/IMG_2008_8000'

os.makedirs(output_dir, exist_ok=True)
os.makedirs(export_dir, exist_ok=True)

env = os.environ.copy()
env['PATH'] = '/workspace/.local/bin:/usr/local/cuda/bin:/usr/local/bin:/usr/bin:/bin:' + env.get('PATH', '')

train_cmd = [
    sys.executable, '-u', '-m', 'nerfstudio.scripts.train', 'splatfacto',
    '--data', data_dir,
    '--output-dir', output_dir,
    '--experiment-name', 'img2008_colmap_8000',
    '--max-num-iterations', '8000',
    '--pipeline.model.cull-alpha-thresh', '0.005',
    '--vis', 'tensorboard',
    '--logging.local-writer.max-log-size', '0',
]

print('Step 1: Training splatfacto for 8000 iterations on RTX 4080 SUPER...', flush=True)
start_train = time.time()
subprocess.run(train_cmd, env=env, check=True)
print(f'Training complete in {time.time() - start_train:.1f}s', flush=True)

configs = glob.glob(os.path.join(output_dir, '**', 'config.yml'), recursive=True)
if not configs:
    raise RuntimeError(f'No config.yml found in {output_dir}')

config_path = sorted(configs, key=os.path.getmtime)[-1]
print(f'Using config: {config_path}', flush=True)

export_cmd = [
    '/workspace/.local/bin/ns-export', 'gaussian-splat',
    '--load-config', config_path,
    '--output-dir', export_dir,
    '--output-filename', 'splat.ply'
]

print('Step 2: Exporting Gaussian Splat PLY...', flush=True)
start_export = time.time()
subprocess.run(export_cmd, env=env, check=True)
print(f'Export complete in {time.time() - start_export:.1f}s', flush=True)

ply_path = os.path.join(export_dir, 'splat.ply')
if os.path.isfile(ply_path):
    size_mb = os.path.getsize(ply_path) / (1024 * 1024)
    print(f'SUCCESS! Exported model at {ply_path} ({size_mb:.2f} MB)', flush=True)
else:
    raise RuntimeError(f'Expected {ply_path} not found')

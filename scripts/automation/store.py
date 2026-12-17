"""Jobs, approval, versions and rollback. Originals are never written.

apps/viewer/spatial/<model>/
  runs/<run>/            one automation run (working data, not published)
  versions/v<N>/         what was approved, immutable
  approved.json          the active version; absent means the model's built-in setup
"""
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from . import analysis as an
from .pipeline import NAMES, Run, model_entry, read_json, write_json

SCRIPTS = Path(__file__).resolve().parents[1]
COMPONENTS = ['cleanup', 'floor_plan', 'walkable', 'collision', 'rooms', 'graph']
PROCESSES = {}


def base(app, model_id):
    model_entry(app, model_id)  # only manifest ids become paths
    return Path(app) / 'spatial' / model_id


def run_dir(app, model_id, run_id):
    if not re.fullmatch(r'[0-9]{8}-[0-9]{6}-[0-9a-f]{4}', str(run_id)):
        raise ValueError('Unknown run.')
    path = base(app, model_id) / 'runs' / run_id
    if not path.is_dir():
        raise ValueError('Unknown run.')
    return path


def job(path):
    """The job record; a run whose process has gone is reported as interrupted."""
    data = read_json(path / 'job.json')
    if data and data['state'] == 'running':
        process = PROCESSES.get(str(path))
        if process is None or process.poll() is not None:
            data = read_json(path / 'job.json')  # it may have just finished
            if data['state'] == 'running':
                data.update(state='failed', error='Processing was interrupted. Retry to continue from the last finished stage.')
                write_json(path / 'job.json', data)
    return data


def runs(app, model_id):
    folder = base(app, model_id) / 'runs'
    out = [job(p) for p in sorted(folder.iterdir(), reverse=True)] if folder.is_dir() else []
    return [j for j in out if j]


def launch(app, path, model_id, run_id, start):
    log = (path / 'log.txt').open('a', encoding='utf-8')
    env = {**os.environ, 'PYTHONPATH': str(SCRIPTS), 'PYTHONUNBUFFERED': '1'}
    write_json(path / 'job.json', {**(read_json(path / 'job.json') or {'modelId': model_id, 'runId': run_id, 'created': time.time(), 'stages': []}), 'state': 'running', 'error': None})
    PROCESSES[str(path)] = subprocess.Popen(
        [sys.executable, '-m', 'automation.pipeline', str(app), model_id, run_id, '--from', start],
        cwd=SCRIPTS, env=env, stdout=log, stderr=subprocess.STDOUT)
    log.close()


def start(app, model_id):
    if any(j['state'] == 'running' for j in runs(app, model_id)):
        raise ValueError('An automation run is already processing this model.')
    run_id = time.strftime('%Y%m%d-%H%M%S') + '-' + secrets.token_hex(2)
    path = base(app, model_id) / 'runs' / run_id
    path.mkdir(parents=True)
    launch(app, path, model_id, run_id, 'prepare')
    return run_id


def regenerate(app, model_id, run_id, stage, params=None):
    path = run_dir(app, model_id, run_id)
    if stage not in NAMES:
        raise ValueError('Unknown stage.')
    if (job(path) or {}).get('state') == 'running':
        raise ValueError('This run is still processing.')
    if params:
        limits = {'obstacle_weight': (0.5, 20), 'floor_weight': (0.05, 5), 'fill_holes': (0, 1.5),
                  'margin': (0, 0.5), 'narrowest': (0, 0.8), 'room_core': (0.3, 3), 'blob_margin': (0, 3)}
        result = read_json(path / 'result.json')
        for key, value in params.items():
            low, high = limits.get(key, (None, None))
            if low is None or not isinstance(value, (int, float)) or not low <= value <= high:
                raise ValueError(f'Invalid setting: {key}')
            result.setdefault('params', {})[key] = value
        write_json(path / 'result.json', result)
    launch(app, path, model_id, run_id, stage)


def result(app, model_id, run_id):
    path = run_dir(app, model_id, run_id)
    return {'job': job(path), 'result': read_json(path / 'result.json'), 'review': read_json(path / 'review.json', {}),
            'active': read_json(base(app, model_id) / 'approved.json')}


def versions(app, model_id):
    folder = base(app, model_id) / 'versions'
    found = sorted((int(p.name[1:]) for p in folder.glob('v*')), reverse=True) if folder.is_dir() else []
    active = read_json(base(app, model_id) / 'approved.json')
    return {'active': active['version'] if active else None,
            'versions': [{k: v for k, v in read_json(folder / f'v{n}' / 'config.json').items() if k in ('version', 'created', 'runId', 'accepted', 'walkable_m2')} for n in found]}


def clean_review(review):
    if not isinstance(review, dict):
        raise ValueError('Invalid review.')
    return review


def save_review(app, model_id, run_id, review):
    write_json(run_dir(app, model_id, run_id) / 'review.json', clean_review(review))


def current_grid(app, model, active):
    """The walkable grid the viewer uses now: an approved one, else the built-in one."""
    path = active.get('boundary') if active else None
    path = path or model.get('boundaryConfig')
    return read_json(Path(app) / path) if path else None


def resample(grid, run, r):
    """A boundary file's walkable cells on the run's cells."""
    bits = an.unpack(grid['walkableBits'], (grid['rows'], grid['cols']))
    view = run.model.get('viewState') or {}
    t, s = view.get('position') or {'x': 0, 'y': 0}, view.get('scale') or 1
    x = (r['x0'] + (np.arange(r['cols']) + 0.5) * r['cell']) * s + t['x']
    y = (r['y0'] + (np.arange(r['rows']) + 0.5) * r['cell']) * s + t['y']
    col = np.floor((x - grid['origin'][0]) / grid['cellSize']).astype(int)
    row = np.floor((y - grid['origin'][1]) / grid['cellSize']).astype(int)
    out = np.zeros((r['rows'], r['cols']), bool)
    ok_r, ok_c = (row >= 0) & (row < grid['rows']), (col >= 0) & (col < grid['cols'])
    out[np.ix_(ok_r, ok_c)] = bits[np.ix_(row[ok_r], col[ok_c])]
    return out


def final_walkable(run, accepted, review, grid_now):
    """What will be walkable after approval, or None if the approval does not change it."""
    r = run.cached()
    p = run.params
    shape = (r['rows'], r['cols'])
    if not {'walkable', 'collision'} & set(accepted):
        return None
    blocked = np.zeros(shape, bool)
    if 'collision' in accepted:
        labels = np.load(run.dir / 'obstacles.npy')
        rejected = review.get('rejectedObstacles', [])
        blocked = (labels > 0) & ~np.isin(labels, rejected)
    edits = review.get('walkableEdits', {})

    def cells(key):
        mask = np.zeros(shape, bool)
        for index in edits.get(key, []):
            if isinstance(index, int) and 0 <= index < mask.size:
                mask.flat[index] = True
        return mask

    if 'walkable' in accepted:
        added = cells('add') | r['passages'] if 'passages' in r else cells('add')
        return an.walkable_mask(an.floor_mask(r, p), blocked, p, run.start_cell(r), added, cells('remove'))
    if not grid_now:
        raise ValueError('There is no walkable map yet to apply collision to. Accept the walkable area too.')
    return resample(grid_now, run, r) & ~an.dilate(blocked, p['margin'])


def boundary_file(run, walk, old):
    r = run.cached()
    frame = run.result['frame']
    view = run.model.get('viewState') or {}
    t, s = view.get('position') or {'x': 0, 'y': 0, 'z': 0}, view.get('scale') or 1
    unit = frame['unitsPerMetre']
    start = run.start_cell(r)
    rows, cols = np.nonzero(walk)
    at = (start if start is not None else (rows.mean(), cols.mean()))
    x = r['x0'] + (at[1] + 0.5) * r['cell']
    y = r['y0'] + (at[0] + 0.5) * r['cell']
    a, b, c = frame['floor']
    eye = 1.6 * unit * s
    level = a * x + b * y + c
    stepped = {}
    if 'heights' in r:
        import base64
        level = float(np.median(r['heights'][walk]))
        # floor height per cell in 4 cm steps, relative to the level above
        step = 0.04 * unit
        offsets = np.where(walk, np.round((r['heights'] - level) / step), 0).astype('<i2')
        # rows of seating leave narrow lanes: the walker has to be slim enough to use them
        stepped = {'bodyRadius': 0.07, 'heightStep': step * s, 'heights': base64.b64encode(offsets.tobytes()).decode()}

    def inside(q):
        i = int(((q['x'] - t['x']) / s - r['x0']) // r['cell'])
        j = int(((q['y'] - t['y']) / s - r['y0']) // r['cell'])
        return 0 <= i < r['cols'] and 0 <= j < r['rows'] and bool(walk[j, i])

    return {**stepped, 'modelId': run.model['id'], 'floorZ': round(float(level * s + t['z']), 5),
            'eyeHeightMin': round(eye, 6), 'eyeHeightMax': round(eye, 6),
            'cellSize': r['cell'] * s, 'origin': [r['x0'] * s + t['x'], r['y0'] * s + t['y']],
            'cols': r['cols'], 'rows': r['rows'], 'walkableBits': an.pack(walk),
            'navPoints': [q for q in (old or {}).get('navPoints', []) if inside(q)],
            'derivation': {'mode': 'automation', 'runId': run.result['runId']}}


def approve(app, model_id, run_id, accepted, review):
    """Make the accepted parts active as a new version. Locations are never touched."""
    path = run_dir(app, model_id, run_id)
    if (job(path) or {}).get('state') != 'ready':
        raise ValueError('Only a finished run can be approved.')
    accepted = [c for c in accepted if c in COMPONENTS]
    if not accepted:
        raise ValueError('Accept at least one component.')
    review = clean_review(review)
    found = read_json(path / 'result.json')['components']
    if 'walkable' in accepted and found['walkable'].get('unusable'):
        raise ValueError(found['walkable']['warnings'][0] + ' It cannot be approved.')
    if 'cleanup' in accepted and (found.get('cleanup', {}).get('unusable') or not (path / 'hidden.json').is_file()):
        raise ValueError('This run has no blob removal to approve. Run Automate again.')
    write_json(path / 'review.json', review)
    run = Run(app, model_id, run_id)
    folder = base(app, model_id)
    active = read_json(folder / 'approved.json')
    components = run.result['components']
    number = 1 + max((v['version'] for v in versions(app, model_id)['versions']), default=0)
    target = folder / 'versions' / f'v{number}'
    # parts not accepted now carry over from what is already approved
    config = dict(active or {})
    config.update(version=number, runId=run_id, created=time.strftime('%Y-%m-%d %H:%M:%S'), accepted=accepted,
                  modelId=model_id, frame=run.result['frame'])

    grid_now = current_grid(app, run.model, active)
    walk = final_walkable(run, accepted, review, grid_now)
    if walk is not None:
        if not walk.any():
            raise ValueError('Nothing would be walkable. Nothing was saved.')
        write_json(target / 'boundary.json', boundary_file(run, walk, grid_now))
        config['boundary'] = f'spatial/{model_id}/versions/v{number}/boundary.json'
        config['walkable_m2'] = round(float(walk.sum()) * an.CELL ** 2, 1)
    if 'cleanup' in accepted:
        # a list of splats to hide: the model file itself is never changed
        target.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path / 'hidden.json', target / 'hidden.json')
        config['hidden'] = f'spatial/{model_id}/versions/v{number}/hidden.json'
    if 'floor_plan' in accepted:
        c = components['floor_plan']
        config['floorPlan'] = {'outline': c['outline'], 'width_m': c['width_m'], 'depth_m': c['depth_m']}
    if 'rooms' in accepted:
        r = run.cached()
        view = run.model.get('viewState') or {}
        names = review.get('roomNames', {})

        def position(item):
            return {'x': r['x0'] + (item['col'] + 0.5) * r['cell'], 'y': r['y0'] + (item['row'] + 0.5) * r['cell']}

        config['rooms'] = [{'name': str(names.get(str(x['id']), x['name']))[:80], 'area_m2': x['area_m2'], 'position': position(x)} for x in components['rooms']['rooms']]
        config['doors'] = [{'width_m': d['width_m'], 'position': position(d)} for d in components['rooms']['doors']]
    if 'graph' in accepted:
        g = components['graph']
        config['graph'] = {'nodes': g['nodes'], 'edges': g['edges']}

    write_json(target / 'config.json', config)
    write_json(folder / 'approved.json', config)
    return {'version': number, 'walkable_m2': config.get('walkable_m2')}


def rollback(app, model_id, version):
    """Make an earlier version active again, or None for the built-in setup."""
    folder = base(app, model_id)
    if version is None:
        (folder / 'approved.json').unlink(missing_ok=True)
        return
    config = read_json(folder / 'versions' / f'v{int(version)}' / 'config.json')
    if not config:
        raise ValueError('Unknown version.')
    if config.get('walkable_m2') is not None and config['walkable_m2'] < 5:
        raise ValueError(f'Version {version} has only {config["walkable_m2"]} m² of walkable floor, so nobody could move in it.')
    write_json(folder / 'approved.json', config)

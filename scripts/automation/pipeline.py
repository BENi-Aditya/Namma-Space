"""One automation run: real stages, each saved, each reported to job.json as it happens.

    python -m automation.pipeline <app dir> <model id> <run id> [--from STAGE]

A run lives in apps/viewer/spatial/<model>/runs/<run>/ and changes nothing else. Only
approval (see store.py) affects what the viewer loads.
"""
import json
import os
import re
import sys
import time
import traceback
from pathlib import Path

import numpy as np

from . import analysis as an

STAGES = [
    ('prepare', 'Preparing model'),
    ('analyze', 'Analyzing reconstruction'),
    ('cleanup', 'Finding outer blobs'),
    ('floor_plan', 'Generating floor plan'),
    ('walkable', 'Detecting walkable areas'),
    ('collision', 'Generating collision geometry'),
    ('rooms', 'Finding rooms and doorways'),
    ('graph', 'Generating navigation graph'),
    ('validate', 'Validating results'),
]
NAMES = [s for s, _ in STAGES]


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except FileNotFoundError:
        return default


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.tmp')
    temp.write_text(json.dumps(data) + '\n', encoding='utf-8')
    for attempt in range(20):
        try:
            os.replace(temp, path)
            return
        except PermissionError:  # Windows: the server is reading it this instant
            time.sleep(0.05)
    os.replace(temp, path)


def model_entry(app, model_id):
    manifest = read_json(Path(app) / 'models.json')
    model = next((m for m in manifest['models'] if m['id'] == model_id), None)
    if not model:
        raise ValueError('Unknown model.')
    return model


def existing_pois(app, model):
    """Locations already known, in file coordinates. They are never changed by a run."""
    saved = read_json(Path(app) / 'pois' / f"{model['id']}.json")
    if saved:
        return saved['pois']
    authored = read_json(Path(app) / model['poiConfig']) if model.get('poiConfig') else None
    out = []
    view = model.get('viewState') or {}
    t, s = view.get('position') or {'x': 0, 'y': 0, 'z': 0}, view.get('scale') or 1
    for p in (authored or {}).get('pois', []):
        x, y, z = p['position']
        out.append({'id': p['id'], 'name': p['name'], 'position': {'x': (x - t['x']) / s, 'y': (y - t['y']) / s, 'z': (z - t['z']) / s}})
    return out


class Run:
    def __init__(self, app, model_id, run_id):
        self.app = Path(app)
        self.model = model_entry(app, model_id)
        self.dir = self.app / 'spatial' / model_id / 'runs' / run_id
        self.result = read_json(self.dir / 'result.json', {'modelId': model_id, 'runId': run_id, 'components': {}})

    # ---- helpers ---------------------------------------------------------

    def cached(self):
        data = np.load(self.dir / 'rasters.npz')
        return {k: (data[k] if data[k].ndim else data[k].item()) for k in data.files}

    @property
    def params(self):
        return {**an.DEFAULTS, **self.result.get('params', {})}

    def start_cell(self, r):
        camera = ((self.model.get('viewState') or {}).get('camera') or {}).get('position')
        if not camera or 'heights' in r:
            return None
        view = self.model['viewState']
        t, s = view.get('position') or {'x': 0, 'y': 0}, view.get('scale') or 1
        return ((camera[1] - t['y']) / s - r['y0']) / r['cell'], ((camera[0] - t['x']) / s - r['x0']) / r['cell']

    def component(self, name, **data):
        self.result['components'][name] = data
        write_json(self.dir / 'result.json', self.result)

    def walk(self):
        r = self.cached()
        c = self.result['components']['walkable']
        return an.unpack(c['bits'], (r['rows'], r['cols']))

    # ---- stages ----------------------------------------------------------

    def prepare(self):
        model = self.model
        if model.get('defaultAsset') != 'gaussian' or not model.get('splat'):
            raise ValueError('Automation needs a Gaussian splat export.')
        if model.get('cameraUp') != [0, 0, 1]:
            raise ValueError('Automation supports Z-up exports (Nerfstudio). This model is not marked Z-up.')
        rotation = (model.get('viewState') or {}).get('rotation') or {}
        if any(abs(rotation.get(k, 0)) > 1e-6 for k in 'xyz'):
            raise ValueError('This model has a saved rotation, which the walkable map format cannot express.')
        path = self.app / model['splat']
        if not path.is_file():
            raise ValueError('The model export file is missing.')
        data = an.read_ply(path)
        x, y, z, alpha, size = an.splats(data)
        # splats() drops broken records; hiding is by position in the file, so remember which
        index = np.flatnonzero(np.isfinite(data['x']) & np.isfinite(data['y']) & np.isfinite(data['z']))
        np.savez(self.dir / 'splats.npz', x=x.astype(np.float32), y=y.astype(np.float32), z=z.astype(np.float32),
                 alpha=alpha.astype(np.float32), size=size.astype(np.float32), index=index.astype(np.int32), total=len(data))
        return f'{len(x):,} splats read'

    def analyze(self):
        s = np.load(self.dir / 'splats.npz')
        x, y, z, alpha, size = (s[k].astype(np.float64) for k in ('x', 'y', 'z', 'alpha', 'size'))
        try:
            coef, fit = an.fit_floor(x, y, z, alpha)
        except ValueError:
            coef, fit = None, {'share': 0.0, 'residual': 0.0, 'slope': 0.0}
        view = self.model.get('viewState') or {}
        scale = view.get('scale') or 1
        warnings = []
        boundary = read_json(self.app / self.model['boundaryConfig']) if self.model.get('boundaryConfig') else None
        camera = (view.get('camera') or {}).get('position')
        # a floor most splats do not agree on is stepped or raked
        stepped = fit['share'] < 0.6
        network = read_json(self.app / self.model['poiConfig']) if self.model.get('poiConfig') else None
        nodes = np.array(list(((network or {}).get('navGraph') or {}).get('nodes', {}).values()), float) / scale
        if stepped:
            if boundary and 'heights' not in boundary and boundary.get('derivation', {}).get('mode') == 'scan-floor':
                unit = (boundary['eyeHeightMin'] + boundary['eyeHeightMax']) / 2 / 1.6 / scale
                source, confidence = 'the eye height recorded with the existing walkable map', 0.85
                low, high = np.percentile(z, 2), np.percentile(z, 60)
            elif len(nodes) >= 3 and camera:
                eye = np.array(camera, float) / scale
                under = nodes[np.argmin(((nodes[:, :2] - eye[:2]) ** 2).sum(1))]
                unit = float(eye[2] - under[2]) / 1.6
                if unit <= 0:
                    raise ValueError('The start view is below the walkway network, so the scale cannot be estimated.')
                source, confidence = 'the start view being 1.6 m above the model\'s walkway network', 0.6
                low, high = nodes[:, 2].min() - 0.9 * unit, nodes[:, 2].max() + 0.6 * unit
            elif camera:
                eye = np.array(camera, float) / scale
                seen = (alpha > 0.5) & (((x - eye[0]) ** 2 + (y - eye[1]) ** 2) < (np.ptp(np.percentile(x, [2, 98])) / 6) ** 2) & (z < eye[2])
                if seen.sum() < 100:
                    raise ValueError('The floor under the start view was not found, so the scale cannot be estimated.')
                unit = float(eye[2] - np.percentile(z[seen], 5)) / 1.6
                source, confidence = 'the start view being 1.6 m above the floor under it', 0.3
                low, high = eye[2] - 2.6 * unit, eye[2] - 0.4 * unit
            else:
                # a freshly uploaded model has no saved view: all that is left is the room's own height
                lo, hi = np.percentile(z[alpha > 0.5], [3, 97])
                unit = float(hi - lo) / 3.2
                if unit <= 0:
                    raise ValueError('The scan has no height to take a scale from.')
                source, confidence = 'an assumed 3.2 m of scanned height (no start view is saved)', 0.15
                low, high = lo - 0.3 * unit, lo + 1.5 * unit
            warnings.append(f'Stepped or raked floor. Scale is estimated from {source}: check the dimensions.')
            r = an.stepped_rasters(x, y, z, alpha, size, float(unit), float(low), float(high))
            if network and network.get('navGraph'):
                # only ways in and out: other named spots may well be among the seats
                named = {p['id'] for p in network.get('pois', []) if re.search(r'entrance|door|exit', p.get('name', ''), re.I)}
                opened = an.passages(r, network['navGraph'], named, scale)
                if opened.any():
                    r['passages'] = opened
                    warnings.append('Entrances were opened along the model\'s own walkway network: check them.')
            np.savez(self.dir / 'rasters.npz', **r)
            params = self.result.setdefault('params', {})
            for key, value in an.STEPPED.items():
                params.setdefault(key, value)
            level = float(np.median(r['heights']))
            self.result['frame'] = {'x0': r['x0'], 'y0': r['y0'], 'cell': r['cell'], 'cols': r['cols'], 'rows': r['rows'],
                                    'cellMetres': an.CELL, 'unitsPerMetre': float(unit), 'floor': [0.0, 0.0, level]}
            low5, high5 = np.percentile(r['heights'], [5, 95])
            self.component('analysis', scaleSource=source, scaleConfidence=confidence, floorFit=round(fit['share'], 2),
                           floorError_m=0.0, floorSlope_deg=0.0, stepped=True, rise_m=round(float(high5 - low5) / unit, 1), warnings=warnings)
            return f'stepped floor followed, rising {(high5 - low5) / unit:.1f} m'
        if boundary:
            unit = (boundary['eyeHeightMin'] + boundary['eyeHeightMax']) / 2 / 1.6 / scale
            source, confidence = 'the eye height recorded with the existing walkable map', 0.85
        else:
            extent = float(np.percentile(z, 98) - np.percentile(z, 2))
            height = an.ceiling_above(x, y, z, alpha, coef, extent)
            if height and height > extent * 0.2:
                unit, source, confidence = height / 2.9, 'an assumed 2.9 m from floor to ceiling', 0.4
            elif camera and camera[2] / scale > coef @ [camera[0] / scale, camera[1] / scale, 1]:
                unit = (camera[2] / scale - coef @ [camera[0] / scale, camera[1] / scale, 1]) / 1.6
                source, confidence = 'the start view being 1.6 m above the floor', 0.3
            else:
                raise ValueError('The real-world scale could not be estimated: no ceiling and no start view.')
            warnings.append(f'Scale is estimated from {source}. Check the dimensions.')
        r = an.rasters(x, y, z, alpha, size, coef, float(unit))
        np.savez(self.dir / 'rasters.npz', **r)
        # other large horizontal layers well above this floor suggest another storey
        height = (z - (coef[0] * x + coef[1] * y + coef[2])) / unit
        upper = (alpha > 0.5) & (height > 2.6) & (height < 8)
        if upper.sum() > 0.25 * ((alpha > 0.5) & (np.abs(height) < 0.15)).sum():
            warnings.append('There is substantial structure more than 2.6 m above the floor. Only the lowest floor is mapped; no stairs or lifts are detected.')
        self.result['frame'] = {'x0': r['x0'], 'y0': r['y0'], 'cell': r['cell'], 'cols': r['cols'], 'rows': r['rows'],
                                'cellMetres': an.CELL, 'unitsPerMetre': float(unit), 'floor': [float(v) for v in coef]}
        self.component('analysis', scaleSource=source, scaleConfidence=confidence,
                       floorFit=round(fit['share'], 2), floorError_m=round(fit['residual'] / unit, 3),
                       floorSlope_deg=round(float(np.degrees(np.arctan(fit['slope']))), 1), warnings=warnings)
        return f'floor found ({fit["share"]:.0%} of nearby splats on the plane)'

    def standing(self):
        """x, y of places people can stand and the floor height there, in file coordinates; (None, None) if unknown."""
        r, p = self.cached(), self.params
        if 'heights' in r:
            return None, None  # a stepped floor has no single height, and its seats are not walkable
        walk = an.walkable_mask(an.floor_mask(r, p), an.obstacle_mask(r, p), p, self.start_cell(r), add=r.get('passages'))
        a, b, c = self.result['frame']['floor']
        if walk.sum() * an.CELL ** 2 >= 5:
            rows, cols = np.nonzero(walk)
            x, y = r['x0'] + (cols + 0.5) * r['cell'], r['y0'] + (rows + 0.5) * r['cell']
            return (x, y), float(np.median(a * x + b * y + c))
        # no floor found this time: the map the viewer already uses will do
        active = read_json(self.app / 'spatial' / self.model['id'] / 'approved.json') or {}
        path = active.get('boundary') or self.model.get('boundaryConfig')
        grid = read_json(self.app / path) if path else None
        if not grid:
            return None, None
        view = self.model.get('viewState') or {}
        t, s = view.get('position') or {'x': 0, 'y': 0, 'z': 0}, view.get('scale') or 1
        rows, cols = np.nonzero(an.unpack(grid['walkableBits'], (grid['rows'], grid['cols'])))
        x = (grid['origin'][0] + (cols + 0.5) * grid['cellSize'] - t['x']) / s
        y = (grid['origin'][1] + (rows + 0.5) * grid['cellSize'] - t['y']) / s
        return (x, y), (grid['floorZ'] - t['z']) / s

    def cleanup(self):
        s = np.load(self.dir / 'splats.npz')
        x, y, z, alpha, size = (s[k].astype(np.float64) for k in ('x', 'y', 'z', 'alpha', 'size'))
        total = int(s['total'])
        (self.dir / 'hidden.json').unlink(missing_ok=True)
        try:
            stand, floor_z = self.standing()
            hide, area = an.outer_blobs(x, y, z, alpha, size, self.result['frame']['unitsPerMetre'], self.params['blob_margin'], stand, floor_z)
            if hide.mean() > 0.9:
                raise ValueError(f'{hide.mean():.0%} of the scan looks like fog, which is too much to remove safely.')
        except ValueError as exc:
            # the map does not depend on this: report it and carry on
            self.component('cleanup', removed=0, total=total, unusable=True, confidence=0.0, warnings=[str(exc) + ' Use the eraser brush instead.'])
            return 'nothing removed'
        mask = np.zeros(total, bool)
        mask[s['index'][hide]] = True
        removed = int(mask.sum())
        write_json(self.dir / 'hidden.json', {'count': total, 'removed': removed, 'bits': an.pack(mask)})
        # walls and glossy floors rely on splats behind them when seen from inside
        warnings = ['Hidden in the overview only: walking inside looks the same as before.'] if removed else []
        self.component('cleanup', removed=removed, total=total, share=round(removed / total, 4), building_m2=round(area, 1),
                       confidence=round(max(0.4, 0.9 - float(hide.mean())), 2), warnings=warnings)
        return f'{removed:,} splats outside the building'

    def floor_plan(self):
        r = self.cached()
        floor = an.floor_mask(r, self.params)
        ys, xs = np.nonzero(floor)
        width, depth = (np.ptp(xs) + 1) * an.CELL, (np.ptp(ys) + 1) * an.CELL
        self.component('floor_plan', floor=an.pack(floor), walls=an.pack(an.obstacle_mask(r, self.params)),
                       outline=an.outlines(floor), width_m=round(float(width), 1), depth_m=round(float(depth), 1),
                       area_m2=round(float(floor.sum()) * an.CELL ** 2, 1),
                       confidence=self.result['components']['analysis']['floorFit'],
                       warnings=['Outlines show where floor was seen, not surveyed walls.'])
        return f'{width:.0f} x {depth:.0f} m'

    def walkable(self):
        r = self.cached()
        p = self.params
        walk = an.walkable_mask(an.floor_mask(r, p), an.obstacle_mask(r, p), p, self.start_cell(r), add=r.get('passages'))
        warnings = ['Glass leaves little trace in a scan: check boundaries along glass walls.']
        if p['narrowest'] > 0:
            warnings.append(f'Gaps narrower than {2 * p["narrowest"]:.1f} m are treated as closed.')
        if 'heights' in r:
            warnings.append('Floor under seating is barely scanned: walk between a few rows to check them.')
        self.component('walkable', bits=an.pack(walk), area_m2=round(float(walk.sum()) * an.CELL ** 2, 1),
                       confidence=0.7, warnings=warnings)
        return f'{walk.sum() * an.CELL ** 2:.0f} m2 walkable'

    def collision(self):
        r = self.cached()
        found, labels = an.obstacles(r, self.params, self.walk())
        np.save(self.dir / 'obstacles.npy', labels.astype(np.int32))
        import base64
        self.component('collision', items=found, labels=base64.b64encode(labels.astype('<u2').tobytes()).decode(),
                       confidence=round(float(np.mean([o['confidence'] for o in found])) if found else 0.0, 2),
                       warnings=[f'{sum(o["review"] for o in found)} obstacles need a manual check.'] if any(o['review'] for o in found) else [])
        return f'{len(found)} obstacles'

    def rooms(self):
        rooms, doors, _ = an.rooms_and_doors(self.walk(), self.params)
        warnings = ['Rooms are split where the space narrows; open-plan areas stay one room.']
        self.component('rooms', rooms=rooms, doors=doors, warnings=warnings,
                       confidence=round(float(np.mean([x['confidence'] for x in rooms])) if rooms else 0.0, 2))
        return f'{len(rooms)} rooms, {len(doors)} doorways'

    def graph(self):
        graph = an.nav_graph(self.walk(), self.result['components']['rooms']['doors'])
        warnings = [] if graph['components'] <= 1 else [f'The preview graph has {graph["components"]} separate parts.']
        self.component('graph', **graph, warnings=warnings, confidence=0.7 if graph['components'] <= 1 else 0.4,
                       note='The viewer routes with A* on the walkable grid itself; this graph shows that connectivity.')
        return f'{len(graph["nodes"])} nodes, {len(graph["edges"])} connections'

    def validate(self):
        r = self.cached()
        walk = self.walk()
        frame = self.result['frame']
        issues = []
        seen_area = float(an.floor_mask(r, self.params).sum()) * an.CELL ** 2
        walk_area = float(walk.sum()) * an.CELL ** 2
        if walk_area < max(5, 0.1 * seen_area):
            message = f'Walkable detection failed: only {walk_area:.0f} m² of {seen_area:.0f} m² of floor. Sloped or tiered floors are not supported.'
            issues.append(message)
            self.result['components']['walkable'].update(unusable=True, confidence=0.0, warnings=[message])
        from scipy import ndimage
        parts = ndimage.label(walk, an.CROSS)[1]
        if parts > 1:
            issues.append(f'The walkable area is in {parts} separate pieces.')
        seen = an.floor_mask(r, self.params)
        outside = float((walk & ~seen).sum()) * an.CELL ** 2
        if outside > 0.5:
            issues.append(f'{outside:.1f} m² is walkable without any floor in the scan.')
        rows, cols = np.nonzero(walk)
        far = []
        for poi in existing_pois(self.app, self.model):
            col = (poi['position']['x'] - r['x0']) / r['cell']
            row = (poi['position']['y'] - r['y0']) / r['cell']
            away = float(np.sqrt(((rows - row) ** 2 + (cols - col) ** 2).min())) * an.CELL
            if away > 1.5:
                far.append(f'{poi["name"]} ({away:.1f} m)')
        if far:
            issues.append('Locations more than 1.5 m from walkable floor: ' + ', '.join(far) + '.')
        for door in self.result['components']['rooms']['doors']:
            if not walk[int(round(door['row'])), int(round(door['col']))]:
                issues.append(f'Doorway {door["id"]} is blocked.')
        self.component('validation', issues=issues, floorSeen_m2=round(float(seen.sum()) * an.CELL ** 2, 1),
                       walkable_m2=round(float(walk.sum()) * an.CELL ** 2, 1), scale=frame['unitsPerMetre'])
        return f'{len(issues)} issues'


def execute(app, model_id, run_id, start='prepare'):
    """Run the stages from `start` on. Earlier stages' saved results are reused."""
    run = Run(app, model_id, run_id)
    run.dir.mkdir(parents=True, exist_ok=True)
    job = read_json(run.dir / 'job.json') or {'modelId': model_id, 'runId': run_id, 'created': time.time()}
    previous = {s['name']: s for s in job.get('stages', [])}
    first = NAMES.index(start)
    if first > 2 and not (run.dir / 'rasters.npz').is_file():
        first = 0
    elif first in (NAMES.index('analyze'), NAMES.index('cleanup')) and not (run.dir / 'splats.npz').is_file():
        first = 0
    job.update(state='running', error=None, pid=os.getpid(), stages=[
        previous[n] if i < first and n in previous else {'name': n, 'label': label, 'status': 'queued'}
        for i, (n, label) in enumerate(STAGES)])
    write_json(run.dir / 'job.json', job)
    for stage in job['stages'][first:]:
        started = time.time()
        stage.update(status='running')
        write_json(run.dir / 'job.json', job)
        try:
            stage['message'] = getattr(run, stage['name'])()
        except Exception as exc:
            traceback.print_exc()
            message = str(exc) if isinstance(exc, ValueError) else f'{type(exc).__name__}: {exc}'
            stage.update(status='failed', message=message, seconds=round(time.time() - started, 1))
            job.update(state='failed', error=f'{stage["label"]}: {message}')
            write_json(run.dir / 'job.json', job)
            return job
        stage.update(status='done', seconds=round(time.time() - started, 1))
        write_json(run.dir / 'job.json', job)
        if stage['name'] == 'cleanup':
            (run.dir / 'splats.npz').unlink(missing_ok=True)  # large, and the rasters replace it
    job.update(state='ready', finished=time.time())
    write_json(run.dir / 'job.json', job)
    return job


if __name__ == '__main__':
    args = sys.argv[1:]
    start = args[args.index('--from') + 1] if '--from' in args else 'prepare'
    sys.exit(0 if execute(args[0], args[1], args[2], start)['state'] == 'ready' else 1)

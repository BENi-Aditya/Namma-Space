"""Super Editor storage: buildings assembled from library models.

A building only refers to models by id and keeps a transform for each placed copy, so the
reconstructed PLY files are never touched. Under apps/viewer/buildings/:

  drafts/<id>.json       what the editor saves
  published/<id>.json    the copy visitors open, replaced only by Publish
  published/index.json   the list shown in the library
  spaces/<model>.json    measured once per model: real size, outline and a top view
  spaces/<model>.pts     a light coloured point cloud for the whole-building view
"""
import base64
import json
import math
import re
import threading
import time

from platform_compat import file_lock, resolve_asset_path

IDENT = re.compile(r'[A-Za-z0-9_-]{1,64}')
CONNECTIONS = {'door', 'opening', 'corridor', 'stairs', 'elevator'}
LIMITS = {'floors': 60, 'instances': 300, 'connections': 2000}
MEASURING = threading.Lock()
SPACE_VERSION = 4
CLOUD_POINTS = 45_000
ROW_LIMIT = 1_500_000


class Conflict(ValueError):
    """The building was saved somewhere else since this editor read it."""


# ---- checking what the editor sends -------------------------------------------------

def ident(value, what='id'):
    if not isinstance(value, str) or not IDENT.fullmatch(value): raise ValueError(f'Invalid {what}')
    return value


def number(value, low, high, what):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError(f'Invalid {what}')
    return value


def text(value, limit, what, required=False):
    if not isinstance(value, str) or len(value) > limit: raise ValueError(f'{what} is too long or not text')
    if required and not value.strip(): raise ValueError(f'{what} is missing')
    return value.strip()


def items(value, what):
    if not isinstance(value, list) or len(value) > LIMITS[what]: raise ValueError(f'Invalid {what}')
    if not all(isinstance(v, dict) for v in value): raise ValueError(f'Invalid {what}')
    ids = [ident(v.get('id')) for v in value]
    if len(set(ids)) != len(ids): raise ValueError(f'Two {what} share an id')
    return value


def point(value, what):
    if not isinstance(value, dict): raise ValueError(f'Invalid {what}')
    return {k: number(value.get(k), -1e7, 1e7, what) for k in 'xyz'}


def view(value):
    """Where to stand and what to look at, in the model file's own coordinates."""
    if value is None: return None
    if not isinstance(value, dict): raise ValueError('Invalid viewpoint')
    return {'position': point(value.get('position'), 'viewpoint'), 'target': point(value.get('target'), 'viewpoint')}


def names(value):
    if not isinstance(value, list) or len(value) > 20: raise ValueError('Too many other names')
    return [n for n in (text(v, 60, 'Another name') for v in value) if n]


def clean_instance(item, floors):
    if item.get('floorId') not in floors: raise ValueError('A space is on a floor that does not exist')
    box = item.get('footprint')
    if box is not None:
        if not isinstance(box, dict): raise ValueError('Invalid footprint')
        box = {'x': number(box.get('x'), -1e4, 1e4, 'footprint'), 'y': number(box.get('y'), -1e4, 1e4, 'footprint'),
               'w': number(box.get('w'), 0.1, 1e4, 'footprint'), 'd': number(box.get('d'), 0.1, 1e4, 'footprint')}
    return {
        'id': item['id'], 'modelId': ident(item.get('modelId'), 'model'), 'floorId': item['floorId'],
        'name': text(item.get('name', ''), 100, 'Space name', True),
        'x': number(item.get('x'), -1e5, 1e5, 'position'), 'y': number(item.get('y'), -1e5, 1e5, 'position'),
        'rotation': number(item.get('rotation'), -360, 360, 'rotation'), 'scale': number(item.get('scale'), 0.01, 100, 'scale'),
        # buildings saved before tilting existed have neither
        'tiltX': number(item.get('tiltX', 0), -45, 45, 'tilt'), 'tiltZ': number(item.get('tiltZ', 0), -45, 45, 'tilt'),
        'visible': item.get('visible') is not False, 'locked': item.get('locked') is True,
        'footprint': box, 'description': text(item.get('description', ''), 2000, 'Description'), 'aliases': names(item.get('aliases', [])),
    }


def clean_connection(item):
    def end(value):
        if not isinstance(value, dict): raise ValueError('Invalid connection')
        # the POI itself stays in the model's own file, where the Model Editor keeps it
        return {'instanceId': ident(value.get('instanceId')), 'poiId': ident(value.get('poiId')), 'view': view(value.get('view'))}
    if item.get('type') not in CONNECTIONS: raise ValueError('Unknown connection type')
    return {'id': item['id'], 'type': item['type'], 'from': end(item.get('from')), 'to': end(item.get('to')),
            'twoWay': item.get('twoWay') is not False, 'label': text(item.get('label', ''), 100, 'Label'),
            'reach': number(item.get('reach', 2.5), 0.5, 20, 'reach')}


def clean_aliases(value):
    if not isinstance(value, dict) or len(value) > 5000: raise ValueError('Invalid other names')
    out = {}
    for key, others in value.items():
        if not all(IDENT.fullmatch(part) for part in key.split('/')) or key.count('/') != 1: raise ValueError('Invalid location')
        if names(others): out[key] = names(others)
    return out


def clean_start(start):
    if start is None: return None
    if not isinstance(start, dict): raise ValueError('Invalid starting space')
    return {'instanceId': ident(start.get('instanceId')), 'view': view(start.get('view'))}


def clean(data):
    """A building with only the known fields, or ValueError."""
    if not isinstance(data, dict): raise ValueError('Invalid building')
    floors = [{'id': f['id'], 'name': text(f.get('name', ''), 100, 'Floor name', True), 'height': number(f.get('height', 3.5), 1, 100, 'floor height'), 'start': clean_start(f.get('start'))}
              for f in items(data.get('floors'), 'floors')]
    if not floors: raise ValueError('A building needs at least one floor')
    known = {f['id'] for f in floors}
    start = clean_start(data.get('start'))
    # the outside it is shown with; left out, the viewer goes by its name
    shell = {'shell': data['shell']} if data.get('shell') in ('new-sac', 'none') else {}
    return {**shell, 'version': 1, 'id': ident(data.get('id')), 'name': text(data.get('name', ''), 100, 'Building name', True),
            'description': text(data.get('description', ''), 2000, 'Description'), 'floors': floors,
            'instances': [clean_instance(i, known) for i in items(data.get('instances', []), 'instances')],
            'connections': [clean_connection(c) for c in items(data.get('connections', []), 'connections')],
            'start': start, 'poiAliases': clean_aliases(data.get('poiAliases', {}))}


# ---- storage ------------------------------------------------------------------------

def read(path):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(data, indent=1) + '\n', encoding='utf-8')
    for _ in range(40):  # Windows refuses while anything is reading the old file
        try:
            return temp.replace(path)
        except PermissionError:
            time.sleep(0.05)
    temp.replace(path)


def summary(b, published=None):
    return {'id': b['id'], 'name': b['name'], 'description': b['description'], 'floors': len(b['floors']), 'spaces': len(b['instances']),
            'models': sorted({i['modelId'] for i in b['instances']}), 'updatedAt': b.get('updatedAt', ''),
            'publishedAt': (published or {}).get('publishedAt'), 'publishedRev': (published or {}).get('rev'), 'rev': b.get('rev', 0)}


def listing(app):
    folder = app / 'buildings'
    out = []
    for path in (folder / 'drafts').glob('*.json'):
        try:
            b = read(path)
            out.append(summary(b, read(folder / 'published' / path.name)))
        except (ValueError, KeyError, TypeError):
            continue  # one unreadable file must not hide the others
    return sorted(out, key=lambda b: b['updatedAt'], reverse=True)


def load(app, building):
    found = read(app / 'buildings/drafts' / f'{ident(building)}.json')
    if not found: raise ValueError('This building does not exist.')
    return found


def write_index(app):
    folder = app / 'buildings/published'
    published = [read(p) for p in folder.glob('*.json') if p.name != 'index.json']
    write(folder / 'index.json', {'buildings': sorted((summary(b, b) for b in published if b), key=lambda b: b['name'].lower())})


def change(app, body):
    """Save, publish, unpublish or delete one building."""
    op = body.get('op')
    folder = app / 'buildings'
    folder.mkdir(exist_ok=True)
    with (app / 'models.lock').open('a', encoding='utf-8') as lock, file_lock(lock, exclusive=True):
        now = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        if op == 'save':
            data = clean(body.get('building'))
            path = folder / 'drafts' / f"{data['id']}.json"
            old = read(path)
            rev = old['rev'] if old else 0
            if not body.get('force') and body.get('baseRev') != rev:
                raise Conflict('This building was changed in another window.')
            data.update(rev=rev + 1, createdAt=old['createdAt'] if old else now, updatedAt=now)
            write(path, data)
            return {'rev': data['rev'], 'updatedAt': now}
        building = ident(body.get('id'))
        if op == 'publish':
            data = load(app, building)
            models = {m['id']: m for m in json.loads((app / 'models.json').read_text(encoding='utf-8'))['models']}
            shown = {i['id']: i for i in data['instances'] if i['visible']}
            if not data['start'] or data['start']['instanceId'] not in shown: raise ValueError('Choose a starting space first.')
            for item in shown.values():
                model = models.get(item['modelId'])
                asset = model and (model.get('splat') or model.get('pointcloud'))
                if not asset or not resolve_asset_path(app, asset).is_file(): raise ValueError(f"The model of “{item['name']}” is missing.")
            data['publishedAt'] = now
            write(folder / 'published' / f'{building}.json', data)
            # a still of the designed model for the library; without one the library draws a plan
            picture = folder / 'published' / f'{building}.webp'
            found = re.fullmatch(r'data:image/webp;base64,([A-Za-z0-9+/=]+)', str(body.get('picture') or ''))
            if found: picture.write_bytes(base64.b64decode(found[1]))
            else: picture.unlink(missing_ok=True)
            write_index(app)
            return {'publishedAt': now, 'publishedRev': data['rev']}
        if op == 'unpublish':
            for end in ('json', 'webp'): (folder / 'published' / f'{building}.{end}').unlink(missing_ok=True)
            write_index(app)
            return {'publishedAt': None, 'publishedRev': None}
        if op == 'delete':
            draft = folder / 'drafts' / f'{building}.json'
            if draft.is_file():  # kept aside, so a mistaken delete can be undone by hand
                (folder / 'deleted').mkdir(exist_ok=True)
                draft.replace(folder / 'deleted' / f'{building}-{int(time.time())}.json')
            for end in ('json', 'webp'): (folder / 'published' / f'{building}.{end}').unlink(missing_ok=True)
            write_index(app)
            return {'deleted': building}
    raise ValueError('Unknown operation')


# ---- measuring a model ----------------------------------------------------------------

def file_to_viewer(model, z_up):
    """The rotation the viewer applies to a model file: Y up (see library/convert.ts)."""
    import numpy as np
    def about(axis, angle):
        c, s = math.cos(angle), math.sin(angle)
        return np.array({'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis])
    state, up = model.get('viewState') or {}, model.get('cameraUp')
    if not state and not up:  # nothing saved: the file's own hint, else the usual 3DGS convention
        return about('x', -math.pi / 2) if z_up else about('z', math.pi)
    r = state.get('rotation') or {'x': 0, 'y': 0, 'z': 0}
    base = about('x', -math.pi / 2) if up and len(up) > 2 and up[2] == 1 else np.eye(3)
    return base @ about('x', r['x']) @ about('y', r['y']) @ about('z', r['z'])


def crop_box(model):
    """The saved crop as a box in file coordinates, or None."""
    crop = (model.get('viewState') or {}).get('crop') or {}
    if not crop.get('enabled'): return None
    size = model.get('bounds') or [30, 30, 30]
    out = []
    for axis, extent in zip('xyz', size):
        low, high = sorted((float(crop[f'{axis}Min']) / 100, float(crop[f'{axis}Max']) / 100))
        out.append((-extent / 2 + extent * low, -extent / 2 + extent * high) if (low, high) != (0, 1) else (-math.inf, math.inf))
    return None if all(math.isinf(a) and math.isinf(b) for a, b in out) else out


def walkable_scale(app, model):
    """File units per metre from the model's walkable map, or None."""
    for source in ('approved', 'manifest'):
        try:
            approved = read(app / 'spatial' / model['id'] / 'approved.json') if source == 'approved' else {'boundary': model.get('boundaryConfig')}
            path = (approved or {}).get('boundary')
            grid = read(app / path) if path else None
            if grid: return (grid['eyeHeightMin'] + grid['eyeHeightMax']) / 2 / 1.6 / ((model.get('viewState') or {}).get('scale') or 1)
        except (ValueError, KeyError, TypeError, OSError):
            continue
    return None


def rows(path):
    """An evenly spread sample of a splat PLY, read without loading the whole file."""
    import numpy as np
    with path.open('rb') as stream:
        head = stream.read(65536)
    end = head.find(b'end_header\n')
    if not head.startswith(b'ply') or end < 0 or b'binary_little_endian' not in head[:end]: raise ValueError('Not a binary PLY file.')
    lines = head[:end].decode('ascii', 'replace').splitlines()
    count = next(int(line.split()[-1]) for line in lines if line.startswith('element vertex'))
    fields = [line.split() for line in lines if line.startswith('property')]
    if any(f[1] != 'float' for f in fields): raise ValueError('Only Gaussian splat files can be measured.')
    data = np.memmap(path, dtype=np.dtype([(f[2], '<f4') for f in fields]), mode='r', offset=end + len(b'end_header\n'), shape=(count,))
    if not {'x', 'y', 'z', 'opacity', 'f_dc_0', 'scale_0'} <= set(data.dtype.names): raise ValueError('Only Gaussian splat files can be measured.')
    return np.array(data[:: max(1, count // ROW_LIMIT)]), count, b'Vertical Axis: z' in head[:end]


def measure(app, model):
    import base64
    import cv2
    import numpy as np
    from scipy import ndimage
    from automation import analysis as an

    data, count, z_up = rows(resolve_asset_path(app, model['splat']))
    file_points = np.stack([data[k] for k in 'xyz'], 1).astype(np.float64)
    alpha = 1 / (1 + np.exp(-data['opacity'].astype(np.float64)))
    keep = np.isfinite(file_points).all(1) & (alpha > 0.3)
    for axis, (low, high) in enumerate(crop_box(model) or []):
        keep &= (file_points[:, axis] >= low) & (file_points[:, axis] <= high)
    frame = file_to_viewer(model, z_up)
    points = file_points[keep] @ frame.T
    alpha = alpha[keep]
    size = np.exp(np.maximum.reduce([data['scale_0'], data['scale_1'], data['scale_2']]))[keep]
    color = np.clip(0.5 + 0.28209479 * np.stack([data[f'f_dc_{i}'] for i in range(3)], 1)[keep], 0, 1)
    if len(points) < 1000: raise ValueError('Too few splats to measure.')

    # where the room is, whatever floats around it
    low, high = np.percentile(points, 2, axis=0), np.percentile(points, 98, axis=0)
    x, y, z = points.T
    try:
        coef, _ = an.fit_floor(x, -z, y, alpha)
        middle = (low + high) / 2
        floor = float(coef[0] * middle[0] - coef[1] * middle[2] + coef[2])
        ceiling = an.ceiling_above(x, -z, y, alpha, coef, float(high[1] - low[1]) * 1.3)
    except ValueError:
        floor, ceiling = float(low[1]), None
    unit, scale_from = walkable_scale(app, model), 'walkable'
    if not unit:
        # an indoor storey is close to three metres
        unit, scale_from = max(ceiling or 0, float(high[1] - low[1]) * 0.6) / 3, 'height'
    cell = an.CELL * unit
    margin = (high - low) * 0.25 + 10 * cell
    cell = max(cell, float((high - low + 2 * margin).max()) / 2500)  # a wrong scale must not need a huge grid
    x0, z0 = float(low[0] - margin[0]), float(low[2] - margin[2])
    cols, lines = int((high[0] + margin[0] - x0) / cell) + 1, int((high[2] + margin[2] - z0) / cell) + 1
    col, row = np.floor((x - x0) / cell).astype(int), np.floor((z - z0) / cell).astype(int)
    inside = (col >= 0) & (row >= 0) & (col < cols) & (row < lines)
    small = inside & (size < 0.4 * unit)
    counts = np.bincount(row[small] * cols + col[small], minlength=cols * lines).reshape(lines, cols)
    region = an.dense_region(counts)
    if region.sum() < 20: region = counts > 0
    # a few stray islands are not rooms, and would inflate the size
    labels, found = ndimage.label(region, np.ones((3, 3)))
    area = np.bincount(labels.ravel())[1:]
    region = np.isin(labels, 1 + np.flatnonzero(area >= 0.2 * area.max()))
    rr, cc = np.nonzero(region)
    left, right = x0 + cc.min() * cell, x0 + (cc.max() + 1) * cell
    top, bottom = z0 + rr.min() * cell, z0 + (rr.max() + 1) * cell
    cx, cz = (left + right) / 2, (top + bottom) / 2
    outline = [[[round((x0 + (c + 0.5) * cell - cx) / unit, 2), round((z0 + (r + 0.5) * cell - cz) / unit, 2)] for c, r in poly]
               for poly in an.outlines(region, 2.5)]

    here = np.zeros(len(points), bool)
    here[inside] = region[row[inside], col[inside]]
    height = (y - floor) / unit
    storey = min(max((ceiling or 3 * unit) / unit, 2.8), 12)
    # lift the ceiling off, as in an architect's model
    shown = here & (height > -0.4) & (height < storey * 0.78) & (size < 0.5 * unit)

    # top view: the highest visible splat wins each pixel
    pixel = max(right - left, bottom - top) / 420
    w, h = max(1, int(np.ceil((right - left) / pixel))), max(1, int(np.ceil((bottom - top) / pixel)))
    order = np.flatnonzero(shown)[np.argsort(y[shown])]
    px = np.clip(((x[order] - left) / pixel).astype(int), 0, w - 1)
    py = np.clip(((z[order] - top) / pixel).astype(int), 0, h - 1)
    picture = np.zeros((h, w, 3))
    filled = np.zeros((h, w), bool)
    picture[py, px] = color[order]
    filled[py, px] = True
    if filled.any():
        near = ndimage.distance_transform_edt(~filled, return_distances=False, return_indices=True)
        picture = picture[tuple(near)]
    picture = cv2.medianBlur((picture * 255).astype(np.uint8), 3)
    solid = cv2.resize(region[rr.min():rr.max() + 1, cc.min():cc.max() + 1].astype(np.uint8) * 255, (w, h), interpolation=cv2.INTER_LINEAR)
    ok, encoded = cv2.imencode('.webp', np.dstack([picture[:, :, ::-1], solid]), [cv2.IMWRITE_WEBP_QUALITY, 82])
    if not ok: raise ValueError('The top view could not be drawn.')

    pick = np.flatnonzero(shown)
    if len(pick) > CLOUD_POINTS: pick = np.random.default_rng(1).choice(pick, CLOUD_POINTS, replace=False)
    cloud = np.zeros(len(pick), dtype=np.dtype([('p', '<i2', 4), ('c', 'u1', 4)]))
    cloud['p'][:, :3] = np.clip((points[pick] - [cx, floor, cz]) / unit * 250, -32767, 32767)  # 4 mm steps
    cloud['c'][:, :3] = color[pick] * 255
    cloud['c'][:, 3] = 255
    return {'modelId': model['id'], 'splats': count, 'bytes': resolve_asset_path(app, model['splat']).stat().st_size,
            'unitsPerMeter': unit, 'scaleFrom': scale_from, 'center': [cx, floor, cz], 'frame': [float(v) for v in frame.ravel()],
            'width': round((right - left) / unit, 2), 'depth': round((bottom - top) / unit, 2), 'height': round(storey, 2),
            'outline': outline, 'image': 'data:image/webp;base64,' + base64.b64encode(encoded.tobytes()).decode(),
            'points': len(pick)}, cloud.tobytes()


def space(app, model_id):
    """The measured size, outline and top view of a library model, computed once."""
    model = next((m for m in json.loads((app / 'models.json').read_text(encoding='utf-8'))['models'] if m['id'] == model_id), None)
    if not model: raise ValueError('Unknown model')  # only ids from the manifest become file names
    if not model.get('splat'): raise ValueError('Only Gaussian splat models can be measured.')
    stat = resolve_asset_path(app, model['splat']).stat()
    state = model.get('viewState') or {}
    # measured again when the file, its levelling, its crop or its walkable scale changes
    key = json.dumps([SPACE_VERSION, stat.st_size, model.get('cameraUp'), state.get('rotation'), state.get('crop'), model.get('bounds'),
                      round(walkable_scale(app, model) or 0, 6)], sort_keys=True)
    path = app / 'buildings/spaces' / f'{model_id}.json'
    for attempt in range(2):
        try:
            found = read(path)
        except ValueError:
            found = None
        if found and found.get('key') == key: return found
        if attempt: break
        MEASURING.acquire()  # one at a time: each reads a large file
        try:
            try:
                found = read(path)
            except ValueError:
                found = None
            if not found or found.get('key') != key:
                result, cloud = measure(app, model)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.with_suffix('.pts').write_bytes(cloud)
                write(path, {**result, 'key': key})
        finally:
            MEASURING.release()
    return read(path)

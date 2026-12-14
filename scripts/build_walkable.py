#!/usr/bin/env python3
"""Build a model's walkable map from its full Gaussian splat export.

A cell is walkable when the scan saw floor there and nothing solid stands on it between
shin and head height. Only the area connected to the model's start view is kept, so floor
seen behind walls or through windows is dropped.

Writes the viewer's boundary JSON and a PNG to check it by eye. Needs numpy and Pillow.
"""
import argparse
import base64
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

APP = Path(__file__).resolve().parents[1] / 'apps' / 'viewer'

# metres
CELL = 0.1
OBSTACLE_LOW, OBSTACLE_HIGH = 0.3, 1.6
FLOOR_BAND = 0.15
FILL_HOLES = 0.4
MARGIN = 0.1
# areas reached only through a slot narrower than twice this are leaks through glass or clutter
NARROWEST = 0.3
# summed opacity that makes a cell count
OBSTACLE_WEIGHT = 3.0
FLOOR_WEIGHT = 0.4


def read_ply(path):
    with open(path, 'rb') as stream:
        names, count = [], 0
        while True:
            line = stream.readline().decode('ascii', 'replace').strip()
            if line.startswith('element vertex'):
                count = int(line.split()[-1])
            elif line.startswith('property'):
                names.append(line.split()[-1])
            elif line == 'end_header':
                break
        return np.fromfile(stream, dtype=np.dtype([(n, '<f4') for n in names]), count=count)


def shifted(a, dx, dy):
    out = np.zeros_like(a)
    h, w = a.shape
    out[max(dy, 0):h + min(dy, 0), max(dx, 0):w + min(dx, 0)] = a[max(-dy, 0):h + min(-dy, 0), max(-dx, 0):w + min(-dx, 0)]
    return out


def dilate(a, radius):
    out = a.copy()
    r = int(np.ceil(radius))
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy <= radius * radius + 1e-6:
                out |= shifted(a, dx, dy)
    return out


def erode(a, radius):
    return ~dilate(~a, radius)


def components(a):
    """Label 4-connected regions."""
    labels = np.zeros(a.shape, np.int32)
    sizes = [0]
    h, w = a.shape
    for y, x in zip(*np.nonzero(a)):
        if labels[y, x]:
            continue
        label = len(sizes)
        labels[y, x] = label
        stack, size = [(y, x)], 0
        while stack:
            cy, cx = stack.pop()
            size += 1
            for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                if 0 <= ny < h and 0 <= nx < w and a[ny, nx] and not labels[ny, nx]:
                    labels[ny, nx] = label
                    stack.append((ny, nx))
        sizes.append(size)
    return labels, np.array(sizes)


def fit_floor(x, y, z, alpha, guess):
    """z = a*x + b*y + c through the densest horizontal layer near the lower surface."""
    seen = alpha > 0.5
    hist, edges = np.histogram(z[seen], bins=400, range=(np.percentile(z[seen], 1), np.percentile(z[seen], 99)))
    low = edges[np.argmax(hist[: len(hist) * 2 // 3])] if guess is None else guess
    band = (edges[1] - edges[0]) * 6
    near = seen & (np.abs(z - low) < band)
    A = np.c_[x[near], y[near], np.ones(near.sum())]
    target = z[near]
    keep = np.ones(len(target), bool)
    for _ in range(8):
        coef = np.linalg.lstsq(A[keep], target[keep], rcond=None)[0]
        keep = np.abs(A @ coef - target) < band / 3
    return coef


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('model', help='model id in apps/viewer/models.json (Z-up exports only)')
    parser.add_argument('--preview', type=Path, default=Path('walkable.png'))
    parser.add_argument('--write', action='store_true', help='replace the boundary file (the old one is kept as .bak)')
    args = parser.parse_args()

    manifest = json.loads((APP / 'models.json').read_text(encoding='utf-8'))
    model = next((m for m in manifest['models'] if m['id'] == args.model), None)
    if not model or model.get('cameraUp') != [0, 0, 1] or not model.get('boundaryConfig'):
        parser.error('needs a Z-up model that already has a boundary file (it fixes the real-world scale)')
    path = APP / model['boundaryConfig']
    old = json.loads(path.read_text(encoding='utf-8'))
    # file units per metre, as the viewer derives it
    unit = (old['eyeHeightMin'] + old['eyeHeightMax']) / 2 / 1.6

    data = read_ply(APP / model['splat'])
    x, y, z = data['x'], data['y'], data['z']
    alpha = 1 / (1 + np.exp(-data['opacity']))
    size = np.exp(np.maximum.reduce([data['scale_0'], data['scale_1'], data['scale_2']]))
    a, b, c = fit_floor(x, y, z, alpha, None)
    height = (z - (a * x + b * y + c)) / unit

    cell = CELL * unit
    x0, y0 = old['origin']
    cols = int(np.ceil(old['cols'] * old['cellSize'] / cell))
    rows = int(np.ceil(old['rows'] * old['cellSize'] / cell))

    def raster(mask):
        ix = np.floor((x[mask] - x0) / cell).astype(int)
        iy = np.floor((y[mask] - y0) / cell).astype(int)
        keep = (ix >= 0) & (iy >= 0) & (ix < cols) & (iy < rows)
        out = np.zeros((rows, cols))
        np.add.at(out, (iy[keep], ix[keep]), alpha[mask][keep])
        return out

    floor = raster((alpha > 0.3) & (np.abs(height) < FLOOR_BAND)) >= FLOOR_WEIGHT
    # close pinholes in the floor without growing its outline
    floor = erode(dilate(floor, FILL_HOLES / CELL), FILL_HOLES / CELL)
    obstacle = raster((alpha > 0.4) & (size < 0.25 * unit) & (height > OBSTACLE_LOW) & (height < OBSTACLE_HIGH)) >= OBSTACLE_WEIGHT
    labels, sizes = components(obstacle)
    obstacle &= sizes[labels] >= 3  # lone cells are floaters
    free = floor & ~dilate(obstacle, MARGIN / CELL)

    # keep what can be walked to from the start view
    camera = model['viewState']['camera']['position']
    wide = erode(free, NARROWEST / CELL)
    labels, sizes = components(wide)
    ys, xs = np.nonzero(wide)
    nearest = np.argmin((x0 + (xs + 0.5) * cell - camera[0]) ** 2 + (y0 + (ys + 0.5) * cell - camera[1]) ** 2)
    walkable = dilate(labels == labels[ys[nearest], xs[nearest]], NARROWEST / CELL) & free

    rgb = np.zeros((rows, cols, 3), np.uint8)
    rgb[floor] = (70, 70, 70)
    rgb[obstacle] = (200, 60, 50)
    rgb[walkable] = (60, 190, 110)
    scale = 6
    image = Image.fromarray(rgb[::-1]).resize((cols * scale, rows * scale), Image.NEAREST)
    draw = ImageDraw.Draw(image)
    pois = APP / 'pois' / f'{args.model}.json'
    if pois.is_file():
        for p in json.loads(pois.read_text(encoding='utf-8'))['pois']:
            px = (p['position']['x'] - x0) / cell * scale
            py = (rows - (p['position']['y'] - y0) / cell) * scale
            draw.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(255, 220, 0))
            draw.text((px + 5, py - 5), p['name'][:18], fill=(255, 255, 255))
    image.save(args.preview)
    print(f'{walkable.sum() * CELL * CELL:.0f} m2 walkable ({cols} x {rows} cells of {CELL} m); preview {args.preview}')

    if args.write:
        backup = path.with_suffix('.json.bak')
        if not backup.exists():
            backup.write_bytes(path.read_bytes())

        def inside(p):
            i, j = int((p['x'] - x0) // cell), int((p['y'] - y0) // cell)
            return 0 <= i < cols and 0 <= j < rows and bool(walkable[j, i])

        new = {**old, 'floorZ': round(float(a * camera[0] + b * camera[1] + c), 4), 'cellSize': cell, 'cols': cols, 'rows': rows,
               'walkableBits': base64.b64encode(np.packbits(walkable.ravel()).tobytes()).decode(),
               'navPoints': [p for p in old.get('navPoints', []) if inside(p)],
               'derivation': {'mode': 'scan-floor', 'tool': 'scripts/build_walkable.py', 'cellMetres': CELL,
                              'obstacleMetres': [OBSTACLE_LOW, OBSTACLE_HIGH], 'marginMetres': MARGIN, 'narrowestMetres': 2 * NARROWEST}}
        path.write_text(json.dumps(new) + '\n', encoding='utf-8')
        print(f'wrote {path} (previous kept as {backup.name})')


if __name__ == '__main__':
    main()

"""Spatial understanding from a Gaussian splat export: pure array functions.

Everything works in the model file's own coordinates, Z up. A splat export has no surfaces,
rooms or labels; what is derived here is evidence-based estimation from where opaque splats
are. Grids are indexed [row, col] with row along +y and col along +x.
"""
import base64

import numpy as np
from scipy import ndimage

# metres
CELL = 0.1
OBSTACLE_LOW, OBSTACLE_HIGH = 0.3, 1.6
FLOOR_BAND = 0.15
CROSS = ndimage.generate_binary_structure(2, 1)

DEFAULTS = {
    'obstacle_weight': 3.0,   # summed opacity that makes a cell an obstacle
    'floor_weight': 0.4,      # summed opacity that counts as seen floor
    'fill_holes': 0.4,        # m, pinholes closed in the floor
    'margin': 0.1,            # m, clearance added around obstacles
    'narrowest': 0.3,         # m, half width below which a slot is treated as a leak
    'room_core': 0.6,         # m, distance from obstacles that separates one room from another
    'blob_margin': 0.3,       # m, kept around the building when outer blobs are hidden
}


def read_ply(path):
    """Vertices of a binary little-endian splat PLY as a structured array."""
    with open(path, 'rb') as stream:
        if stream.readline().strip() != b'ply':
            raise ValueError('Not a PLY file.')
        names, count, binary = [], 0, False
        while True:
            line = stream.readline().decode('ascii', 'replace').strip()
            if line.startswith('format'):
                binary = 'binary_little_endian' in line
            elif line.startswith('element vertex'):
                count = int(line.split()[-1])
            elif line.startswith('property'):
                if line.split()[1] != 'float':
                    raise ValueError('Only float Gaussian splat PLY files can be analysed.')
                names.append(line.split()[-1])
            elif line == 'end_header':
                break
            elif not line:
                raise ValueError('The PLY header is incomplete.')
        needed = {'x', 'y', 'z', 'opacity', 'scale_0', 'scale_1', 'scale_2'}
        if not binary or not needed <= set(names):
            raise ValueError('This is not a binary Gaussian splat PLY (positions, opacity and scales are needed).')
        data = np.fromfile(stream, dtype=np.dtype([(n, '<f4') for n in names]), count=count)
    if len(data) < 1000:
        raise ValueError('Too few splats to analyse.')
    return data


def splats(data):
    x, y, z = (np.asarray(data[k], np.float64) for k in 'xyz')
    alpha = 1 / (1 + np.exp(-np.asarray(data['opacity'], np.float64)))
    size = np.exp(np.maximum.reduce([data['scale_0'], data['scale_1'], data['scale_2']]))
    ok = np.isfinite(x) & np.isfinite(y) & np.isfinite(z)
    return x[ok], y[ok], z[ok], alpha[ok], size[ok]


def fit_floor(x, y, z, alpha, guess=None):
    """Plane z = a*x + b*y + c through the floor layer, and how well it fits.

    The floor is taken as the densest horizontal layer in the lower two thirds."""
    seen = alpha > 0.5
    if seen.sum() < 500:
        raise ValueError('Too few opaque splats to find a floor.')
    hist, edges = np.histogram(z[seen], bins=400, range=(np.percentile(z[seen], 1), np.percentile(z[seen], 99)))
    low = guess if guess is not None else edges[np.argmax(hist[: len(hist) * 2 // 3])]
    band = (edges[1] - edges[0]) * 6
    near = seen & (np.abs(z - low) < band)
    if near.sum() < 200:
        raise ValueError('No horizontal floor layer was found.')
    A = np.c_[x[near], y[near], np.ones(near.sum())]
    target = z[near]
    keep = np.ones(len(target), bool)
    for _ in range(8):
        coef = np.linalg.lstsq(A[keep], target[keep], rcond=None)[0]
        residual = np.abs(A @ coef - target)
        keep = residual < band / 3
        if keep.sum() < 100:
            break
    slope = float(np.hypot(coef[0], coef[1]))
    if slope > 0.2:
        raise ValueError('The lowest large surface is too steep to be a floor. Level the model first.')
    share = float(keep.mean())
    return coef, {'share': share, 'residual': float(residual[keep].mean()), 'slope': slope, 'band': float(band)}


def ceiling_above(x, y, z, alpha, coef, reach):
    """Height of the densest horizontal layer above the floor, in file units, or None."""
    height = z - (coef[0] * x + coef[1] * y + coef[2])
    mask = (alpha > 0.5) & (height > reach * 0.2) & (height < reach)
    if mask.sum() < 500:
        return None
    hist, edges = np.histogram(height[mask], bins=200)
    return float(edges[np.argmax(hist)])


def disk(radius):
    r = int(np.ceil(radius))
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    return xx * xx + yy * yy <= radius * radius + 1e-6


def dilate(a, metres):
    return ndimage.binary_dilation(a, disk(metres / CELL)) if metres > 0 else a.copy()


def erode(a, metres):
    return ndimage.binary_erosion(a, disk(metres / CELL), border_value=0) if metres > 0 else a.copy()


def dense_region(count):
    """The parts of a top view where small splats are dense, as solid shapes."""
    if not count.any():
        return np.zeros(count.shape, bool)
    # a wall or floor cell holds far more small splats than a cell crossed by a stray spike
    dense = count >= max(3, 0.08 * np.median(count[count > 0]))
    solid = ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(dense, 8), disk(0.4 / CELL)))[8:-8, 8:-8]
    solid = ndimage.binary_opening(solid, disk(0.3 / CELL))
    labels, found = ndimage.label(solid, np.ones((3, 3)))
    if not found:
        return solid
    weight = ndimage.sum(count, labels, range(1, found + 1))
    return np.isin(labels, 1 + np.flatnonzero(weight >= 0.05 * weight.max()))


def seen_from(stand, wall, reach=4.0, open_reach=1.0):
    """What can be seen from where people stand, up to and including the first wall.

    Where nothing stops the view (glass, an open door, a wall that was never filmed) only the
    first `open_reach` metres count."""
    edge = np.argwhere(stand & ~ndimage.binary_erosion(stand, CROSS))
    edge = edge[:: max(1, len(edge) // 400)]
    seen = dilate(stand, open_reach)
    angles = np.arange(0, 2 * np.pi, np.pi / 360)
    steps = np.arange(0, int(reach / CELL) * 2) * 0.5
    rows, cols = stand.shape
    for r, c in edge:
        rr = np.clip(np.round(r + np.outer(np.sin(angles), steps)).astype(int), 0, rows - 1)
        cc = np.clip(np.round(c + np.outer(np.cos(angles), steps)).astype(int), 0, cols - 1)
        hit = wall[rr, cc]
        first = np.where(hit.any(1), hit.argmax(1), -1)
        clear = np.arange(len(steps))[None] <= first[:, None]
        seen[rr[clear], cc[clear]] = True
    # rays spread out with distance: close the gaps between them
    seen = ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(seen, 4), disk(0.2 / CELL)))[4:-4, 4:-4]
    # narrow arms are views out of a window or door, not rooms
    return ndimage.binary_opening(seen, disk(0.8 / CELL)) | dilate(stand, open_reach)


def outer_blobs(x, y, z, alpha, size, unit, margin=0.3, stand=None, floor_z=None):
    """Splats that belong to no part of the building: fog, spikes and blobs around it.

    The building is where small, visible splats are dense, seen from above. Scans with a lot
    seen through windows are dense outside too; `stand` (x, y of places people can stand, with
    the floor height `floor_z`) then limits it to what is visible from there up to the walls.
    Without `floor_z` (a stepped floor, where rows of seats are not walkable) density decides.
    Returns a mask of what to hide and the building's area in square metres."""
    cell = CELL * unit
    small = (alpha > 0.1) & (size < 0.3 * unit)
    if small.sum() < 500:
        raise ValueError('Too few sharp splats to tell the building from the fog around it.')
    lo = [np.percentile(v[small], 0.1) - 3 * unit for v in (x, y)]
    hi = [np.percentile(v[small], 99.9) + 3 * unit for v in (x, y)]
    if stand is not None:
        # scenery can be very far away: nothing beyond a building's length matters
        lo = [max(a, s.min() - 30 * unit) for a, s in zip(lo, stand)]
        hi = [min(b, s.max() + 30 * unit) for b, s in zip(hi, stand)]
    cols, rows = (int(np.ceil((b - a) / cell)) for a, b in zip(lo, hi))
    if cols * rows > 40_000_000:
        raise ValueError('The scan is too spread out to tell the building from the fog around it.')
    col = np.floor(np.clip((x - lo[0]) / cell, -1, cols)).astype(np.int64)
    row = np.floor(np.clip((y - lo[1]) / cell, -1, rows)).astype(np.int64)
    within = (col >= 0) & (row >= 0) & (col < cols) & (row < rows)
    count = np.zeros((rows, cols))
    use = small & within
    np.add.at(count, (row[use], col[use]), 1)
    building = dense_region(count)
    if stand is not None:
        here = np.zeros((rows, cols), bool)
        sc, sr = (np.floor((s - a) / cell).astype(np.int64) for s, a in zip(stand, lo))
        ok = (sc >= 0) & (sr >= 0) & (sc < cols) & (sr < rows)
        here[sr[ok], sc[ok]] = True
        here = ndimage.binary_closing(np.pad(here, 4), disk(0.2 / CELL))[4:-4, 4:-4]
        # a building much larger than its walkable floor means scenery was taken for rooms
        if building.sum() > 2.5 * here.sum():
            # a wall fills most of the height from floor to ceiling, in a run; plants and fog do not
            level = np.floor(((z - floor_z) / unit - 0.1) / 0.25)
            use &= (level >= 0) & (level < 10) & (size < 0.4 * unit)
            column = np.zeros((10, rows, cols))
            np.add.at(column, (level[use].astype(np.int64), row[use], col[use]), np.minimum(1, alpha[use] * size[use] / cell))
            wall = (column > 0.6).mean(0) >= 0.4
            labels, found = ndimage.label(wall, np.ones((3, 3)))
            wall &= np.bincount(labels.ravel(), minlength=found + 1)[labels] >= 0.8 / CELL
            building = seen_from(here, wall & ~here)
    if not building.any():
        raise ValueError('No building outline was found.')
    # metres from each cell to the building (0 inside), and from inside it to its edge
    away = ndimage.distance_transform_edt(~building) * CELL
    inside = ndimage.distance_transform_edt(np.pad(building, 1))[1:-1, 1:-1] * CELL
    far = np.full(len(x), np.inf)
    deep = np.zeros(len(x))
    far[within] = away[row[within], col[within]]
    deep[within] = inside[row[within], col[within]]
    hide = far > margin
    # its centre is inside but most of it hangs out through the wall
    hide |= 2 * size / unit - deep > 1.5
    # well above the highest ceiling, or deep below the floor (reflections just under a glossy floor stay)
    core = z[small & (far <= 0)]
    low, high = np.percentile(core, [0.5, 99.5])
    hide |= (z > high + (0.5 + margin) * unit) | (z < low - 2.5 * unit)
    return hide, float(building.sum()) * CELL ** 2


def rasters(x, y, z, alpha, size, coef, unit):
    """Per-cell evidence. `unit` is file units per metre."""
    height = (z - (coef[0] * x + coef[1] * y + coef[2])) / unit
    floorish = (alpha > 0.3) & (np.abs(height) < FLOOR_BAND)
    if floorish.sum() < 100:
        raise ValueError('No floor splats at the fitted height.')
    cell = CELL * unit
    x0, x1 = np.percentile(x[floorish], [0.3, 99.7])
    y0, y1 = np.percentile(y[floorish], [0.3, 99.7])
    x0, y0, x1, y1 = x0 - unit, y0 - unit, x1 + unit, y1 + unit
    cols, rows = int(np.ceil((x1 - x0) / cell)), int(np.ceil((y1 - y0) / cell))
    if cols * rows > 1_500_000:
        raise ValueError(f'The floor spans {cols * CELL:.0f} x {rows * CELL:.0f} m, which is too large. Check the scale.')

    def grid(mask, weight=None):
        ix = np.floor((x[mask] - x0) / cell).astype(int)
        iy = np.floor((y[mask] - y0) / cell).astype(int)
        keep = (ix >= 0) & (iy >= 0) & (ix < cols) & (iy < rows)
        out = np.zeros((rows, cols), np.float32)
        np.add.at(out, (iy[keep], ix[keep]), (alpha[mask] if weight is None else weight)[keep])
        return out

    solid = (alpha > 0.4) & (size < 0.25 * unit)
    body = solid & (height > OBSTACLE_LOW) & (height < OBSTACLE_HIGH)
    top = np.zeros((rows, cols), np.float32)
    tall = solid & (height > OBSTACLE_LOW) & (height < 2.4)
    ix = np.floor((x[tall] - x0) / cell).astype(int)
    iy = np.floor((y[tall] - y0) / cell).astype(int)
    keep = (ix >= 0) & (iy >= 0) & (ix < cols) & (iy < rows)
    np.maximum.at(top, (iy[keep], ix[keep]), height[tall][keep].astype(np.float32))
    return {'floor': grid(floorish), 'body': grid(body), 'top': top,
            'x0': float(x0), 'y0': float(y0), 'cell': float(cell), 'cols': cols, 'rows': rows}


# A floor that rises in steps or a rake (a lecture hall) cannot be described by one plane.
STEPPED = {'obstacle_weight': 2.0, 'margin': 0.0, 'narrowest': 0.0}


def stepped_rasters(x, y, z, alpha, size, unit, low_z, high_z):
    """Like `rasters`, measuring every height from the floor level at that spot.

    The floor level is a smooth field through the lowest opaque layer between `low_z` and
    `high_z`, so seat tops above it and floaters below it do not move it much."""
    solid = (alpha > 0.4) & (size < 0.3 * unit)
    layer = solid & (z > low_z) & (z < high_z)
    if layer.sum() < 1000:
        raise ValueError('Too few splats near floor level to follow a stepped floor.')
    x0, x1 = np.percentile(x[layer], [0.5, 99.5])
    y0, y1 = np.percentile(y[layer], [0.5, 99.5])
    x0, y0, x1, y1 = x0 - unit, y0 - unit, x1 + unit, y1 + unit
    cell, coarse = CELL * unit, 0.5 * unit
    cols, rows = int(np.ceil((x1 - x0) / cell)), int(np.ceil((y1 - y0) / cell))
    if cols * rows > 1_500_000:
        raise ValueError(f'The floor spans {cols * CELL:.0f} x {rows * CELL:.0f} m, which is too large. Check the scale.')

    cw, ch = int((x1 - x0) / coarse) + 1, int((y1 - y0) / coarse) + 1
    ci, cj = np.floor((x[layer] - x0) / coarse).astype(int), np.floor((y[layer] - y0) / coarse).astype(int)
    keep = (ci >= 0) & (cj >= 0) & (ci < cw) & (cj < ch)
    key, zs = cj[keep] * cw + ci[keep], z[layer][keep]
    order = np.lexsort((zs, key))
    key, zs = key[order], zs[order]
    starts = np.r_[0, np.nonzero(np.diff(key))[0] + 1, len(key)]
    field = np.full(cw * ch, np.nan)
    for a, b in zip(starts[:-1], starts[1:]):
        if b - a >= 8:
            field[key[a]] = zs[a + int((b - a) * 0.12)]
    field = field.reshape(ch, cw)
    missing = np.isnan(field)
    if missing.all():
        raise ValueError('No floor level could be followed.')
    jj, ii = ndimage.distance_transform_edt(missing, return_distances=False, return_indices=True)
    field = ndimage.gaussian_filter(ndimage.median_filter(field[jj, ii], 5), 1.0)
    row_at = np.clip((np.arange(rows) + 0.5) * cell / coarse - 0.5, 0, ch - 1)
    col_at = np.clip((np.arange(cols) + 0.5) * cell / coarse - 0.5, 0, cw - 1)
    heights = ndimage.map_coordinates(field, np.meshgrid(row_at, col_at, indexing='ij'), order=1).astype(np.float32)

    ix, iy = np.floor((x - x0) / cell).astype(int), np.floor((y - y0) / cell).astype(int)
    inside = (ix >= 0) & (iy >= 0) & (ix < cols) & (iy < rows)
    height = np.full(len(x), np.inf)
    height[inside] = (z[inside] - heights[iy[inside], ix[inside]]) / unit

    def grid(mask):
        mask = mask & inside
        out = np.zeros((rows, cols), np.float32)
        np.add.at(out, (iy[mask], ix[mask]), alpha[mask].astype(np.float32))
        return out

    top = np.zeros((rows, cols), np.float32)
    upright = solid & inside & (height > 0.35) & (height < 2.4)
    np.maximum.at(top, (iy[upright], ix[upright]), height[upright].astype(np.float32))
    return {'floor': grid((alpha > 0.3) & (np.abs(height) < 0.25)), 'body': grid(solid & (height > 0.35) & (height < 1.2)),
            'tall': grid(solid & (height > 1.7) & (height < 2.8)), 'top': top, 'heights': heights, 'x0': float(x0), 'y0': float(y0), 'cell': float(cell), 'cols': cols, 'rows': rows}


def passages(r, network, locations, scale=1.0, width=1.0):
    """Doorways the scan cannot show, taken from the model's hand-made walkway network.

    For each named location in the network (an entrance, say) the link to its nearest
    neighbour that is not itself a location is opened. Heights stay those of the scan."""
    nodes = {k: np.array(v, float) / scale for k, v in network.get('nodes', {}).items()}
    named = {k for k in nodes if k in locations}
    mask = np.zeros((r['rows'], r['cols']), bool)
    rows, cols = np.mgrid[0:r['rows'], 0:r['cols']]
    x, y = r['x0'] + (cols + 0.5) * r['cell'], r['y0'] + (rows + 0.5) * r['cell']
    half = width / 2 / CELL * r['cell']
    for name in named:
        links = [b if a == name else a for a, b in network.get('edges', []) if name in (a, b)]
        inner = [k for k in links if k in nodes and k not in named]
        if not inner:
            continue
        a = nodes[name]
        b = nodes[min(inner, key=lambda k: np.hypot(*(nodes[k][:2] - a[:2])))]
        d = b[:2] - a[:2]
        t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / max(float(d @ d), 1e-12), 0, 1)
        near = np.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1]) <= half
        mask |= near
    return mask


def room_region(r, p):
    """The inside of a stepped room. Floor under seating is barely seen, so it is everything
    enclosed by what the scan did find, rather than only where floor splats are."""
    stuff = (r['body'] >= p['obstacle_weight']) | (r['floor'] >= p['floor_weight'])
    labels, count = ndimage.label(dilate(stuff, 0.6), CROSS)
    if not count:
        raise ValueError('Nothing was found at floor level.')
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    region = ndimage.binary_fill_holes(labels == int(np.argmax(sizes)))
    return erode(region, 0.6) & around_seating(r, p)


def around_seating(r, p, beyond=3.0):
    """Stepped rooms are built round their seating: floor far outside it is another space."""
    low = (r['body'] >= p['obstacle_weight']) & ~dilate(r['tall'] >= 3, 0.4)
    labels, count = ndimage.label(low, np.ones((3, 3)))
    sizes = np.bincount(labels.ravel(), minlength=count + 1)
    rows, cols = np.nonzero(low & (sizes[labels] * CELL * CELL >= 0.3))
    if len(rows) < 3:
        return np.ones(low.shape, bool)
    import cv2
    hull = cv2.convexHull(np.c_[cols, rows].astype(np.int32))
    inside = cv2.fillConvexPoly(np.zeros(low.shape, np.uint8), hull, 1).astype(bool)
    return ndimage.distance_transform_edt(~inside) * CELL <= beyond


def floor_mask(r, p):
    if 'heights' in r:
        return room_region(r, p)
    floor = r['floor'] >= p['floor_weight']
    closed = erode(dilate(floor, p['fill_holes']), p['fill_holes'])
    return closed | floor


def close_along(mask, metres, angles=12):
    """Fill breaks in lines (a row of chairs, a wall) without filling across to the next one.

    Each cell is closed only in the direction the structure around it runs."""
    smooth = ndimage.gaussian_filter(mask.astype(np.float32), 1.5)
    gx, gy = ndimage.sobel(smooth, 1), ndimage.sobel(smooth, 0)
    xx, yy, xy = (ndimage.gaussian_filter(a, 6) for a in (gx * gx, gy * gy, gx * gy))
    # the structure runs at right angles to the dominant gradient
    along = (0.5 * np.arctan2(2 * xy, xx - yy) + np.pi / 2) % np.pi
    which = np.round(along / (np.pi / angles)).astype(int) % angles
    half = int(round(metres / CELL / 2))
    pad = np.pad(mask, half + 1)
    out = mask.copy()
    for k in range(angles):
        a = k * np.pi / angles
        line = np.zeros((2 * half + 1, 2 * half + 1), bool)
        for t in np.linspace(-half, half, 4 * half + 1):
            line[int(round(half + t * np.sin(a))), int(round(half + t * np.cos(a)))] = True
        closed = ndimage.binary_closing(pad, line)[half + 1:-half - 1, half + 1:-half - 1]
        out |= closed & (which == k)
    return out


def obstacle_mask(r, p):
    mask = r['body'] >= p['obstacle_weight']
    labels, count = ndimage.label(mask, CROSS)
    sizes = np.bincount(labels.ravel(), minlength=count + 1)
    mask = mask & (sizes[labels] >= 3)  # lone cells are floaters
    if 'heights' in r:
        # chairs leave breaks in a row, and walls in their outline
        mask = close_along(mask, 0.5) | close_along(r['tall'] >= 3, 1.5)
    return mask


def obstacles(r, p, near):
    """Separate things that block walking, close to the area `near`, with a guess at what each is."""
    mask = obstacle_mask(r, p)
    labels, count = ndimage.label(mask, np.ones((3, 3)))
    close = dilate(near, 0.6)
    free = floor_mask(r, p) & ~dilate(mask, p['margin'])
    out, keep = [], np.zeros_like(labels)
    for i, where in enumerate(ndimage.find_objects(labels), 1):
        if where is None:
            continue
        pad = tuple(slice(max(s.start - 4, 0), s.stop + 4) for s in where)
        part = labels[pad] == i
        if not (part & close[pad]).any():
            continue
        cells = int(part.sum())
        ys, xs = np.nonzero(part)
        spread = np.linalg.eigvalsh(np.cov(np.c_[xs, ys].T)) if cells > 2 else np.array([1.0, 1.0])
        elongation = float(np.sqrt(max(spread[1], 1e-6) / max(spread[0], 0.25)))
        height = float(np.percentile(r['top'][pad][part], 80))
        support = float(np.median(r['body'][pad][part]) / p['obstacle_weight'])
        confidence = round(float(np.clip(0.25 + 0.2 * np.log2(max(support, 1)) + min(cells, 40) / 100, 0.2, 0.95)), 2)
        kind = 'furniture' if height < 1.3 else 'wall' if elongation > 3 else 'pillar or cabinet'
        # would removing it join areas that it now separates?
        ring = dilate(part, p['margin'] + 0.3)
        around, parts = ndimage.label(free[pad] & ring, CROSS)
        separates = sum(1 for k in range(1, parts + 1) if (around == k).sum() * CELL * CELL > 0.15) > 1
        number = len(out) + 1
        keep[pad][part] = number
        rows, cols = np.nonzero(part)
        out.append({'id': number, 'type': kind, 'area_m2': round(cells * CELL * CELL, 2), 'height_m': round(height, 2),
                    'confidence': confidence, 'review': bool(confidence < 0.45 or (separates and cells < 25)),
                    'note': 'May be closing a passage: check it.' if separates else '',
                    'row': float(rows.mean() + pad[0].start), 'col': float(cols.mean() + pad[1].start)})
    return out, keep


def walkable_mask(floor, blocked, p, start, add=None, remove=None):
    """Floor that is not blocked, reachable from `start` (row, col) without squeezing through leaks."""
    free = floor & ~dilate(blocked, p['margin'])
    wide = erode(free, p['narrowest'])
    labels, count = ndimage.label(wide, CROSS)
    if not count:
        raise ValueError('No walkable floor was found.')
    if start is None:
        sizes = np.bincount(labels.ravel())
        sizes[0] = 0
        chosen = int(np.argmax(sizes))
    else:
        rows, cols = np.nonzero(wide)
        i = int(np.argmin((rows - start[0]) ** 2 + (cols - start[1]) ** 2))
        chosen = labels[rows[i], cols[i]]
    walk = dilate(labels == chosen, p['narrowest']) & free
    # corrections made by hand have the last word
    if add is not None:
        walk |= add
        # opened passages must still join the area that was chosen
        labels, count = ndimage.label(walk, CROSS)
        if count > 1:
            sizes = np.bincount(labels.ravel())
            sizes[0] = 0
            walk = labels == int(np.argmax(sizes))
    if remove is not None:
        walk &= ~remove
    return walk


def rooms_and_doors(walk, p):
    """Split the walkable area where it narrows. Open-plan space stays one room."""
    distance = ndimage.distance_transform_edt(walk) * CELL
    cores, count = ndimage.label(distance > p['room_core'], CROSS)
    sizes = np.bincount(cores.ravel(), minlength=count + 1)
    cores[sizes[cores] * CELL * CELL < 1.0] = 0
    labels, count = ndimage.label(cores > 0, CROSS)
    if not count:
        labels, count = ndimage.label(walk, CROSS)
    while True:
        grown = ndimage.grey_dilation(labels, footprint=CROSS)
        add = walk & (labels == 0) & (grown > 0)
        if not add.any():
            break
        labels[add] = grown[add]
    rooms = []
    for i in range(1, count + 1):
        part = labels == i
        if not part.any():
            continue
        deep = np.unravel_index(np.argmax(np.where(part, distance, -1)), walk.shape)
        area = part.sum() * CELL * CELL
        rooms.append({'id': i, 'name': f'Room {len(rooms) + 1:02d}', 'area_m2': round(float(area), 1),
                      'row': int(deep[0]), 'col': int(deep[1]),
                      'confidence': round(float(np.clip(area / 30, 0.25, 0.7)), 2)})
    # doorways: where two regions touch
    edge = np.zeros_like(walk)
    pair = {}
    for dy, dx in ((1, 0), (0, 1)):
        a = labels[: walk.shape[0] - dy, : walk.shape[1] - dx]
        b = labels[dy:, dx:]
        rows, cols = np.nonzero((a > 0) & (b > 0) & (a != b))
        edge[rows, cols] = True
        for row, col in zip(rows, cols):
            pair[(row, col)] = tuple(sorted((int(labels[row, col]), int(labels[row + dy, col + dx]))))
    groups, count = ndimage.label(edge, np.ones((3, 3)))
    doors = []
    for i in range(1, count + 1):
        rows, cols = np.nonzero(groups == i)
        width = max(np.ptp(rows), np.ptp(cols)) * CELL + CELL
        if width < 0.4:
            continue
        doors.append({'id': len(doors) + 1, 'rooms': list(pair[(rows[0], cols[0])]), 'width_m': round(float(width), 1),
                      'row': float(rows.mean()), 'col': float(cols.mean()),
                      'confidence': round(float(0.7 if width < 2 else 0.35), 2)})
    return rooms, doors, labels


def enclosed_rooms(floor, blocked, walk, p):
    """Floor the scan saw that is walled off from the walkable area (glass, closed doors)."""
    free = erode(floor & ~dilate(blocked, p['margin']) & ~dilate(walk, 0.3), 0.2)
    labels, count = ndimage.label(free, CROSS)
    near = dilate(walk, 1.5)
    edge = dilate(blocked, 0.3)
    out = []
    for i in range(1, count + 1):
        part = labels == i
        area = part.sum() * CELL * CELL
        if area < 4 or not (part & near).any():
            continue
        rim = part & ~erode(part, 0.1)
        enclosure = float((rim & edge).sum() / max(rim.sum(), 1))
        if enclosure < 0.3:
            continue
        distance = ndimage.distance_transform_edt(part)
        row, col = np.unravel_index(np.argmax(distance), part.shape)
        out.append({'row': int(row), 'col': int(col), 'area_m2': round(float(area), 1), 'enclosure': round(enclosure, 2)})
    return out


def line_clear(walk, a, b):
    steps = int(max(abs(a[0] - b[0]), abs(a[1] - b[1])) * 2) + 1
    rows = np.round(np.linspace(a[0], b[0], steps)).astype(int)
    cols = np.round(np.linspace(a[1], b[1], steps)).astype(int)
    return bool(walk[rows, cols].all())


def nav_graph(walk, doors):
    """A sparse picture of the connectivity the viewer's A* search will find on the grid."""
    distance = ndimage.distance_transform_edt(walk) * CELL
    step = int(round(1.2 / CELL))
    nodes = []
    for row in range(0, walk.shape[0], step):
        for col in range(0, walk.shape[1], step):
            block = distance[row:row + step, col:col + step]
            if block.max() >= 0.2:
                r, c = np.unravel_index(np.argmax(block), block.shape)
                nodes.append([int(row + r), int(col + c)])
    nodes += [[int(round(d['row'])), int(round(d['col']))] for d in doors if walk[int(round(d['row'])), int(round(d['col']))]]
    edges = []
    reach = 2.4 / CELL
    for i, a in enumerate(nodes):
        for j in range(i + 1, len(nodes)):
            b = nodes[j]
            d = float(np.hypot(a[0] - b[0], a[1] - b[1]))
            if d <= reach and line_clear(walk, a, b):
                edges.append([i, j, round(d * CELL, 2)])
    parent = list(range(len(nodes)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, j, _ in edges:
        parent[find(i)] = find(j)
    return {'nodes': nodes, 'edges': edges, 'components': len({find(i) for i in range(len(nodes))})}


def outlines(mask, tolerance=1.5):
    """Simplified outer outlines of a mask as [col, row] polygons."""
    import cv2
    found = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    out = []
    for contour in found:
        poly = cv2.approxPolyDP(contour, tolerance, True)[:, 0, :]
        if len(poly) >= 3:
            out.append([[int(c), int(r)] for c, r in poly])
    return out


def pack(mask):
    return base64.b64encode(np.packbits(mask.ravel()).tobytes()).decode()


def unpack(text, shape):
    bits = np.unpackbits(np.frombuffer(base64.b64decode(text), np.uint8))
    return bits[: shape[0] * shape[1]].reshape(shape).astype(bool)

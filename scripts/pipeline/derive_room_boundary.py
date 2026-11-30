#!/usr/bin/env python3
"""Derive a walkable-area grid for a Matterport-style walkthrough from a trained
Gaussian-splat PLY, since the splat itself has no reliable collision geometry.

Technique: a mid-height ("wall-height") Z-slice of the splat centers reveals the
room's walls/pillars/doors as dense structure, even when the floor itself is too
reflective/under-reconstructed to show a clean floor outline directly (true for
img2990's marble floor). We rasterize that slice to a density grid, threshold it
into a wall mask, flood-fill the interior from a known-inside seed point, and
erode the result by a capsule radius so the camera can never get closer to a
wall than that radius.

Output is a small, human-editable JSON: a bit-packed walkable grid plus floor
height / eye-height band / cell size, consumed directly by the viewer. A
`manual_overrides` list (circles to force walkable=False) can patch areas the
automatic derivation gets wrong (e.g. glass/mirrors) without re-deriving.

Usage:
  python derive_room_boundary.py <splat.ply> <out.json> \\
      --x-range X0 X1 --y-range Y0 Y1 \\
      --wall-z-range ZLO ZHI --floor-z FLOORZ \\
      --eye-height-min H0 --eye-height-max H1 \\
      --seed SX SY [--cell-size 0.02] [--capsule-radius 0.05]
"""
import argparse
import base64
import json
import sys
from collections import deque

import numpy as np


def read_ply(path):
    with open(path, "rb") as f:
        header = []
        while True:
            line = f.readline().decode("ascii", errors="replace").rstrip("\n").rstrip("\r")
            header.append(line)
            if line == "end_header":
                break
        buf = f.read()
    props = []
    count = 0
    for line in header:
        if line.startswith("element vertex"):
            count = int(line.split()[-1])
        elif line.startswith("property"):
            props.append(line.split()[-1])
    raw = np.frombuffer(buf, dtype="<f4", count=count * len(props)).reshape(count, len(props))
    idx = {name: i for i, name in enumerate(props)}
    return raw, idx


def shift_fill_false(mask, dy, dx):
    """Shift a boolean grid by (dy, dx), filling vacated area with False
    (no wraparound, unlike np.roll)."""
    out = np.zeros_like(mask)
    h, w = mask.shape
    src_y0, src_y1 = max(0, -dy), min(h, h - dy)
    src_x0, src_x1 = max(0, -dx), min(w, w - dx)
    dst_y0, dst_y1 = max(0, dy), min(h, h + dy)
    dst_x0, dst_x1 = max(0, dx), min(w, w + dx)
    out[dst_y0:dst_y1, dst_x0:dst_x1] = mask[src_y0:src_y1, src_x0:src_x1]
    return out


def erode(mask, radius_cells):
    """Erode a walkable=True mask: a cell survives only if every cell within
    radius_cells is also walkable, i.e. the camera capsule never overlaps a
    non-walkable cell when its center is at a surviving cell."""
    r = int(np.ceil(radius_cells))
    offsets = [(dy, dx) for dy in range(-r, r + 1) for dx in range(-r, r + 1)
               if dy * dy + dx * dx <= radius_cells * radius_cells]
    eroded = mask.copy()
    for dy, dx in offsets:
        if dy == 0 and dx == 0:
            continue
        eroded &= shift_fill_false(mask, dy, dx)
    return eroded


def dilate(mask, radius_cells):
    """Dilate a True mask: a cell becomes True if any cell within radius_cells is True."""
    r = int(np.ceil(radius_cells))
    offsets = [(dy, dx) for dy in range(-r, r + 1) for dx in range(-r, r + 1)
               if dy * dy + dx * dx <= radius_cells * radius_cells]
    out = mask.copy()
    for dy, dx in offsets:
        if dy == 0 and dx == 0:
            continue
        out |= shift_fill_false(mask, dy, dx)
    return out


def close_mask(mask, radius_cells):
    """Morphological closing: dilate then erode by the same radius, to merge
    small gaps in a noisy wall trace without moving its overall boundary."""
    return erode(dilate(mask, radius_cells), radius_cells)


def flood_fill(free_mask, seed_row, seed_col):
    """BFS flood fill over cells where free_mask is True, starting at seed.
    Returns a boolean grid of the reachable interior."""
    h, w = free_mask.shape
    if not (0 <= seed_row < h and 0 <= seed_col < w):
        raise ValueError(f"Seed ({seed_row},{seed_col}) outside grid {h}x{w}")
    if not free_mask[seed_row, seed_col]:
        # nudge to nearest free cell within a small window
        found = False
        for r in range(1, 20):
            for dy in range(-r, r + 1):
                for dx in range(-r, r + 1):
                    ry, rx = seed_row + dy, seed_col + dx
                    if 0 <= ry < h and 0 <= rx < w and free_mask[ry, rx]:
                        seed_row, seed_col = ry, rx
                        found = True
                        break
                if found:
                    break
            if found:
                break
        if not found:
            raise ValueError("No free cell found near seed; check wall threshold / seed position")

    reached = np.zeros_like(free_mask)
    q = deque([(seed_row, seed_col)])
    reached[seed_row, seed_col] = True
    while q:
        y, x = q.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and free_mask[ny, nx] and not reached[ny, nx]:
                reached[ny, nx] = True
                q.append((ny, nx))
    return reached


def apply_manual_overrides(walkable, origin, cell_size, overrides):
    rows, cols = walkable.shape
    yy, xx = np.mgrid[0:rows, 0:cols]
    world_x = origin[0] + (xx + 0.5) * cell_size
    world_y = origin[1] + (yy + 0.5) * cell_size
    for ov in overrides:
        cx, cy, radius = ov["x"], ov["y"], ov["radius"]
        inside = (world_x - cx) ** 2 + (world_y - cy) ** 2 <= radius ** 2
        if ov.get("walkable", False):
            walkable[inside] = True
        else:
            walkable[inside] = False
    return walkable


def sample_nav_points(walkable, origin, cell_size, spacing):
    """Greedily sample walkable-grid cell centers at least `spacing` world-units
    apart, for Matterport-style floor markers. Scans in raster order so the
    result is deterministic (reviewable/stable across re-runs)."""
    rows, cols = walkable.shape
    spacing_cells = spacing / cell_size
    chosen = []  # list of (row, col)
    # A coarse occupancy grid over chosen points speeds up the min-distance check
    # for larger grids; fine for this scale to just scan chosen list directly.
    step = max(1, int(spacing_cells / 2))
    for row in range(0, rows, step):
        for col in range(0, cols, step):
            if not walkable[row, col]:
                continue
            ok = True
            for cr, cc in chosen:
                if (cr - row) ** 2 + (cc - col) ** 2 < spacing_cells ** 2:
                    ok = False
                    break
            if ok:
                chosen.append((row, col))
    return [
        {"x": origin[0] + (c + 0.5) * cell_size, "y": origin[1] + (r + 0.5) * cell_size}
        for r, c in chosen
    ]


def pack_bits(mask):
    flat = mask.flatten().astype(np.uint8)
    packed = np.packbits(flat)
    return base64.b64encode(packed.tobytes()).decode("ascii")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("ply")
    p.add_argument("out_json")
    p.add_argument("--x-range", type=float, nargs=2, required=True)
    p.add_argument("--y-range", type=float, nargs=2, required=True)
    p.add_argument("--wall-z-range", type=float, nargs=2, required=True)
    p.add_argument("--floor-z", type=float, required=True)
    p.add_argument("--eye-height-min", type=float, required=True)
    p.add_argument("--eye-height-max", type=float, required=True)
    p.add_argument("--seed", type=float, nargs=2, default=None,
                    help="world x,y known to be inside the room (required unless --interior-rect)")
    p.add_argument("--cell-size", type=float, default=0.02)
    p.add_argument("--capsule-radius", type=float, default=0.05)
    p.add_argument("--opacity-threshold", type=float, default=0.3)
    p.add_argument("--wall-density-threshold", type=int, default=3,
                    help="min points per cell to count as a wall/obstacle")
    p.add_argument("--close-radius", type=float, default=0.0,
                    help="morphological closing radius (in cells) to merge small gaps "
                         "in a noisy wall trace before flood-filling")
    p.add_argument("--model-id", default=None)
    p.add_argument("--marker-spacing", type=float, default=0.35,
                    help="minimum world-unit distance between floor nav markers")
    p.add_argument("--overrides-json", default=None,
                    help="optional path to a JSON list of {x,y,radius,walkable} overrides")
    p.add_argument("--interior-rect", action="store_true",
                    help="skip the wall-slice/flood-fill derivation and instead treat the "
                         "full --x-range/--y-range rectangle as the interior directly. Use "
                         "this when the wall-height density slice is too noisy to flood-fill "
                         "reliably (e.g. a reflective floor scatters points at wall height "
                         "too, as confirmed for img2990) - pick --x-range/--y-range from a "
                         "percentile-based core bounding box instead (robust to outliers), "
                         "and add manualOverrides for any obstacles you can visually confirm.")
    p.add_argument("--obstacle-z-range", type=float, nargs=2, default=None,
                    help="optional second Z-slice (e.g. seat-back height in an auditorium) "
                         "whose dense cells are carved OUT of the walkable interior as fixed "
                         "obstacles, after the primary wall/flood-fill pass. Use this for rooms "
                         "where in-room furniture (seat rows, desks) blocks walking but isn't "
                         "part of the outer wall trace.")
    p.add_argument("--obstacle-density-threshold", type=int, default=None,
                    help="min points per cell to count as an obstacle in --obstacle-z-range "
                         "(defaults to --wall-density-threshold)")
    args = p.parse_args()
    if not args.interior_rect and args.seed is None:
        p.error("--seed is required unless --interior-rect is set")

    raw, idx = read_ply(args.ply)
    x = raw[:, idx["x"]].astype(np.float64)
    y = raw[:, idx["y"]].astype(np.float64)
    z = raw[:, idx["z"]].astype(np.float64)
    opacity = 1 / (1 + np.exp(-raw[:, idx["opacity"]].astype(np.float64)))

    x0, x1 = args.x_range
    y0, y1 = args.y_range
    zlo, zhi = args.wall_z_range
    cell = args.cell_size
    cols = int(np.ceil((x1 - x0) / cell))
    rows = int(np.ceil((y1 - y0) / cell))
    print(f"grid: {cols} x {rows} cells at {cell} units/cell")

    if args.interior_rect:
        interior = np.ones((rows, cols), dtype=bool)
        print(f"interior-rect mode: treating full {cols}x{rows} rect as interior "
              f"({interior.sum()} cells) - skipping wall-slice/flood-fill")
    else:
        mask = (opacity > args.opacity_threshold) & (z > zlo) & (z < zhi) & \
               (x >= x0) & (x < x1) & (y >= y0) & (y < y1)
        xs, ys = x[mask], y[mask]
        print(f"wall-slice points: {mask.sum()}")

        xi = ((xs - x0) / cell).astype(np.int32)
        yi = ((ys - y0) / cell).astype(np.int32)
        density = np.zeros((rows, cols), dtype=np.int32)
        np.add.at(density, (yi, xi), 1)

        wall = density >= args.wall_density_threshold
        if args.close_radius > 0:
            wall = close_mask(wall, args.close_radius)
        free = ~wall
        print(f"wall cells: {wall.sum()} / {wall.size}")

        seed_x, seed_y = args.seed
        seed_col = int((seed_x - x0) / cell)
        seed_row = int((seed_y - y0) / cell)
        interior = flood_fill(free, seed_row, seed_col)
        print(f"flood-filled interior cells: {interior.sum()}")

    if args.obstacle_z_range is not None:
        ozlo, ozhi = args.obstacle_z_range
        othresh = args.obstacle_density_threshold if args.obstacle_density_threshold is not None \
            else args.wall_density_threshold
        omask = (opacity > args.opacity_threshold) & (z > ozlo) & (z < ozhi) & \
                (x >= x0) & (x < x1) & (y >= y0) & (y < y1)
        oxs, oys = x[omask], y[omask]
        print(f"obstacle-slice points: {omask.sum()}")
        oxi = ((oxs - x0) / cell).astype(np.int32)
        oyi = ((oys - y0) / cell).astype(np.int32)
        odensity = np.zeros((rows, cols), dtype=np.int32)
        np.add.at(odensity, (oyi, oxi), 1)
        obstacle = odensity >= othresh
        print(f"obstacle cells: {obstacle.sum()} / {obstacle.size}")
        interior = interior & ~obstacle
        # re-flood-fill from the same seed so any pocket the obstacle carve-out
        # disconnects from the real walkway network is dropped, not kept as an
        # unreachable island
        if args.interior_rect:
            seed_x, seed_y = args.seed if args.seed else (
                x0 + (x1 - x0) / 2, y0 + (y1 - y0) / 2)
        seed_col = int((seed_x - x0) / cell)
        seed_row = int((seed_y - y0) / cell)
        interior = flood_fill(interior, seed_row, seed_col)
        print(f"interior cells after obstacle carve-out + re-flood-fill: {interior.sum()}")

    radius_cells = args.capsule_radius / cell
    walkable = erode(interior, radius_cells)
    print(f"walkable cells after erosion (radius {args.capsule_radius}): {walkable.sum()}")

    overrides = []
    if args.overrides_json:
        with open(args.overrides_json) as f:
            overrides = json.load(f)
        walkable = apply_manual_overrides(walkable, (x0, y0), cell, overrides)
        print(f"walkable cells after {len(overrides)} manual override(s): {walkable.sum()}")

    seed_x, seed_y = args.seed if args.seed else (
        x0 + (x1 - x0) / 2, y0 + (y1 - y0) / 2)
    seed_col = int((seed_x - x0) / cell)
    seed_row = int((seed_y - y0) / cell)
    walkable = flood_fill(walkable, seed_row, seed_col)
    print(f"walkable cells connected to navigation seed: {walkable.sum()}")

    nav_points = sample_nav_points(walkable, (x0, y0), cell, args.marker_spacing)
    print(f"sampled {len(nav_points)} nav markers at >= {args.marker_spacing} spacing")

    out = {
        "modelId": args.model_id or "",
        "floorZ": args.floor_z,
        "eyeHeightMin": args.eye_height_min,
        "eyeHeightMax": args.eye_height_max,
        "cellSize": cell,
        "origin": [x0, y0],
        "cols": cols,
        "rows": rows,
        "walkableBits": pack_bits(walkable),
        "manualOverrides": overrides,
        "navPoints": nav_points,
        "derivation": {
            "mode": "interior-rect" if args.interior_rect else "wall-density-flood-fill",
            "wallZRange": [zlo, zhi],
            "opacityThreshold": args.opacity_threshold,
            "wallDensityThreshold": args.wall_density_threshold,
            "capsuleRadius": args.capsule_radius,
            "seed": list(args.seed) if args.seed else None,
            "obstacleZRange": list(args.obstacle_z_range) if args.obstacle_z_range else None,
            "obstacleDensityThreshold": (
                args.obstacle_density_threshold if args.obstacle_density_threshold is not None
                else args.wall_density_threshold
            ) if args.obstacle_z_range else None,
            "sourcePly": args.ply,
        },
    }
    with open(args.out_json, "w") as f:
        json.dump(out, f, indent=2)
    print(f"wrote {args.out_json}")


if __name__ == "__main__":
    main()

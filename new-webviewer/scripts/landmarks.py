# Build a room's ORB landmark map (camera localisation) from its splat PLY and walkable grid.
#   python scripts/landmarks.py splat.ply boundaries/<model>.json out.bin [--eye 1.3] [--step 30]
# Views are rendered from the splat itself at spots on the walkable floor, eight headings each; every ORB
# corner keeps the 3D point under it. The phone's camera is matched to these in the browser (locate.mjs).
import argparse, base64, json, sys
import cv2 as cv, numpy as np
cv.setNumThreads(2)
ap = argparse.ArgumentParser()
ap.add_argument('ply'); ap.add_argument('grid'); ap.add_argument('out')
ap.add_argument('--eye', type=float, default=1.3, help='camera height above the floor, metres')
ap.add_argument('--step', type=int, default=30, help='cells between sampled spots')
ap.add_argument('--headings', type=int, default=8)
ap.add_argument('--agent-eye', type=float, default=1.6, help='the viewer assumes this eye height when it works out the scale')
ap.add_argument('--image', help='write one test view here and stop (x,z,yaw via --at)')
ap.add_argument('--at', type=float, nargs=3)
a = ap.parse_args()
g = json.load(open(a.grid))
upm = (g['eyeHeightMin'] + g['eyeHeightMax']) / 2 / a.agent_eye   # model units per metre
with open(a.ply, 'rb') as f:
    fields = []
    for line in f:
        if line.startswith(b'property'): fields.append(line.split()[-1])
        if line.startswith(b'end_header'): break
    data = np.fromfile(f, '<f4').reshape(-1, len(fields))
data = data[data[:, fields.index(b'opacity')] > -1]
xyz = data[:, [0, 2, 1]].copy(); xyz[:, 2] *= -1          # file Z-up -> viewer Y-up
gray = np.clip(128 + 72 * (data[:, 6:9] @ [.299, .587, .114]), 0, 255).astype('uint8')
shape = g['rows'], g['cols']
walk = np.unpackbits(np.frombuffer(base64.b64decode(g['walkableBits']), np.uint8))[:np.prod(shape)].reshape(shape)
h = np.frombuffer(base64.b64decode(g['heights']), '<i2').reshape(shape) if g.get('heights') else np.zeros(shape, int)
step_h = g.get('heightStep', 0)
near = .04 * upm
orb = cv.ORB_create(650, fastThreshold=10)
out = None
def render(pos, yaw, write=True):
    x, y, z = (xyz - pos).T
    c, s = np.cos(yaw), np.sin(yaw)
    d = -s * x - c * z
    ix = np.flatnonzero(d > near)
    u = np.rint(320 + 445 * (c * x[ix] - s * z[ix]) / d[ix]).astype(int)
    v = np.rint(240 - 445 * y[ix] / d[ix]).astype(int)
    keep = (u >= 0) & (u < 640) & (v >= 0) & (v < 480)
    ix = ix[keep]; pix = v[keep] * 640 + u[keep]
    buf = np.full(480 * 640, np.inf, np.float32)
    np.minimum.at(buf, pix, d[ix])
    front = d[ix] <= buf[pix]
    ids = np.zeros(len(buf), np.int32)
    ids[pix[front]] = ix[front]
    dist, labels = cv.distanceTransformWithLabels(np.isinf(buf).astype('uint8').reshape(480, 640), cv.DIST_L2, 5, labelType=cv.DIST_LABEL_PIXEL)
    if not labels.max(): return 0
    ids = ids[np.isfinite(buf)][labels - 1]
    image = cv.GaussianBlur(gray[ids], (5, 5), 1.15)
    if not write:
        return image
    keys, desc = orb.detectAndCompute(image, (dist < 3).astype('uint8') * 255)
    if desc is None: return 0
    uv = np.rint([k.pt for k in keys]).astype(int)
    points = xyz[ids[uv[:, 1], uv[:, 0]]]
    out.write(np.uint32(len(keys)).tobytes() + points.tobytes() + desc.tobytes())
    return len(keys)
def floor_y(i, j): return g['floorZ'] + h[i, j] * step_h
if a.image:
    x, y, yaw = a.at
    pos = np.float32([x, g['floorZ'] + a.eye * upm, -y])
    cv.imwrite(a.image, render(pos, np.float32(np.radians(yaw)), write=False)); sys.exit()
views = 0
with open(a.out, 'wb') as out:
    candidates = np.column_stack(np.where(walk))
    for r in range(a.step // 2, shape[0], a.step):
        for col in range(a.step // 2, shape[1], a.step):
            i, j = candidates[np.argmin(((candidates - [r, col]) ** 2).sum(1))]
            if np.hypot(i - r, j - col) > a.step * .4: continue
            x, y = np.array(g['origin']) + g['cellSize'] * np.array([j + .5, i + .5])
            pos = np.float32([x, floor_y(i, j) + a.eye * upm, -y])
            for angle in range(0, 360, 360 // a.headings):
                views += bool(render(pos, np.float32(np.radians(angle))))
print(f'{views} views, {out.tell() if not out.closed else __import__("os").path.getsize(a.out)} bytes, {upm:.4f} units per metre')

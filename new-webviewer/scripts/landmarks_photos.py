# Landmark map from the REAL photos a model was trained on (much closer to a phone's camera than renders).
#   python scripts/landmarks_photos.py work_dir splat.ply out.bin [--every 4]
# work_dir holds transforms.json (nerfstudio), dp.json (dataparser_transforms.json), images_4/ (frames).
# Pose: nerfstudio frame -> splat frame is fitted against the splat (rotation search + similarity ICP).
# 3D: each ORB corner of a real photo gets the position of the splat point drawn at that pixel.
import argparse, itertools, json, sys
from pathlib import Path
import cv2 as cv, numpy as np
from scipy.spatial import cKDTree
cv.setNumThreads(2)
ap = argparse.ArgumentParser()
ap.add_argument('work'); ap.add_argument('ply'); ap.add_argument('out')
ap.add_argument('--every', type=int, default=4); ap.add_argument('--width', type=int, default=640)
ap.add_argument('--test', type=int, default=0, help='held-out real photos to localise afterwards')
ap.add_argument('--exclude-m', type=float, default=0.8, help='metres around a test photo whose references are removed')
a = ap.parse_args()
W = Path(a.work)
tf = json.load(open(W / 'transforms.json')); dp = json.load(open(W / 'dp.json'))
T = np.array(dp['transform']); sc_dp = dp['scale']
with open(a.ply, 'rb') as f:
    fields = []
    for line in f:
        if line.startswith(b'property'): fields.append(line.split()[-1])
        if line.startswith(b'end_header'): break
    data = np.fromfile(f, '<f4').reshape(-1, len(fields))
data = data[data[:, fields.index(b'opacity')] > -1]
xyz = data[:, [0, 2, 1]].astype(np.float64); xyz[:, 2] *= -1      # splat file (Z up) -> viewer (Y up)
gray = np.clip(128 + 72 * (data[:, 6:9] @ [.299, .587, .114]), 0, 255).astype('uint8')
S = np.loadtxt(W / 'sparse_pc.ply', skiprows=10, usecols=(0, 1, 2)) if False else None
# ---- fit: nerfstudio scene (after dataparser) -> viewer frame -------------------------------------------------
def ns_to_scene(p): return (T[:3, :3] @ p.T).T * sc_dp + T[:3, 3] * sc_dp
frames = tf['frames']; C0 = np.array([np.array(f['transform_matrix'])[:3, 3] for f in frames])
# sparse points are the best stand-in for the splat geometry
hdr = 0
with open(W / 'sparse_pc.ply', 'rb') as f:
    for i, line in enumerate(f):
        if line.startswith(b'end_header'): hdr = i + 1; break
P = np.loadtxt(W / 'sparse_pc.ply', skiprows=hdr, usecols=(0, 1, 2))
A = ns_to_scene(P); tree = cKDTree(xyz[::7]); B = xyz[::7]
best = None
rots = []
for perm in itertools.permutations(range(3)):
    for sg in itertools.product([1, -1], repeat=3):
        R = np.zeros((3, 3))
        for i, (p, sgn) in enumerate(zip(perm, sg)): R[i, p] = sgn
        if np.linalg.det(R) > 0: rots.append(R)
ca, cb = np.median(A, 0), np.median(B, 0)
for R in rots:
    X = (R @ (A - ca).T).T
    k = np.median(np.abs(B - cb)) / np.median(np.abs(X))
    d, _ = tree.query((X * k + cb)[::4]); score = np.median(d)
    if best is None or score < best[0]: best = (score, R, k)
_, R, k = best
M = lambda Q: (R @ (Q - ca).T).T * k + cb
# similarity ICP refinement (Umeyama)
for it in range(12):
    X = M(A); d, i = tree.query(X[::3]); keep = d < np.percentile(d, 60)
    src = X[::3][keep]; dst = B[i[keep]]
    mu_s, mu_d = src.mean(0), dst.mean(0)
    U, D, Vt = np.linalg.svd(((dst - mu_d).T @ (src - mu_s)) / len(src))
    Sg = np.eye(3); Sg[2, 2] = np.sign(np.linalg.det(U @ Vt))
    dR = U @ Sg @ Vt; ds = (D * np.diag(Sg)).sum() / ((src - mu_s) ** 2).sum(1).mean()
    R0, k0, ca0, cb0 = R, k, ca, cb
    # compose: new(M(p)) = ds*dR*(M(p)-mu_s)+mu_d
    Rn = dR @ R; kn = ds * k
    cb = ds * dR @ (cb - mu_s) + mu_d; R, k = Rn, kn
    M = lambda Q, R=R, k=k, ca=ca, cb=cb: (R @ (Q - ca).T).T * k + cb
d, _ = tree.query(M(A)[::3]); print(f'alignment: median distance to the splat {np.median(d):.4f} units, scale {k:.3f}', flush=True)
Rview = None
# ---- per frame -------------------------------------------------------------------------------------------------
w0, h0 = tf['w'], tf['h']; wd = a.width; hd = round(h0 * wd / w0); s = wd / w0
K = np.array([[tf['fl_x'] * s, 0, tf['cx'] * s], [0, tf['fl_y'] * s, tf['cy'] * s], [0, 0, 1.0]])
dist = np.array([tf.get('k1', 0), tf.get('k2', 0), tf.get('p1', 0), tf.get('p2', 0)])
def pose(f):
    Mx = np.array(f['transform_matrix']); Cc = M(ns_to_scene(Mx[None, :3, 3]))[0]
    Rg = (T[:3, :3] @ Mx[:3, :3]); Rg = R @ Rg                   # camera axes in the viewer frame (rotation part)
    right, up, back = Rg[:, 0], Rg[:, 1], Rg[:, 2]
    return Cc, np.stack([right, -up, -back])                      # rows: OpenCV x right, y down, z forward
def project(Cc, Rcw):
    pc = (xyz - Cc) @ Rcw.T
    ok = pc[:, 2] > 0.02 * k
    idx = np.flatnonzero(ok); z = pc[idx, 2]
    u = np.rint(K[0, 0] * pc[idx, 0] / z + K[0, 2]).astype(int); v = np.rint(K[1, 1] * pc[idx, 1] / z + K[1, 2]).astype(int)
    inside = (u >= 0) & (u < wd) & (v >= 0) & (v < hd)
    idx, z, u, v = idx[inside], z[inside], u[inside], v[inside]
    pix = v * wd + u; buf = np.full(wd * hd, np.inf, np.float32); np.minimum.at(buf, pix, z)
    front = z <= buf[pix] * 1.02
    ids = np.zeros(wd * hd, np.int32); ids[pix[front]] = idx[front]
    holes = np.isinf(buf).astype('uint8').reshape(hd, wd)
    dist_t, labels = cv.distanceTransformWithLabels(holes, cv.DIST_L2, 5, labelType=cv.DIST_LABEL_PIXEL)
    if not labels.max(): return None
    ids = ids[np.isfinite(buf)][labels - 1]
    return ids, dist_t
orb = cv.ORB_create(650, fastThreshold=10)
def image_of(f):
    path = W / 'images_4' / Path(f['file_path']).name
    im = cv.imread(str(path), cv.IMREAD_GRAYSCALE)
    if im is None: return None
    sx = im.shape[1] / w0
    K4 = np.array([[tf['fl_x'] * sx, 0, tf['cx'] * sx], [0, tf['fl_y'] * sx, tf['cy'] * sx], [0, 0, 1.0]])
    im = cv.undistort(im, K4, dist)
    return cv.resize(im, (wd, hd), interpolation=cv.INTER_AREA)
def block(f):
    im = image_of(f)
    if im is None: return None
    Cc, Rcw = pose(f); r = project(Cc, Rcw)
    if r is None: return None
    ids, dist_t = r
    keys, desc = orb.detectAndCompute(im, (dist_t < 2).astype('uint8') * 255)
    if desc is None or len(keys) < 30: return None
    uv = np.rint([q.pt for q in keys]).astype(int); uv[:, 0] = uv[:, 0].clip(0, wd - 1); uv[:, 1] = uv[:, 1].clip(0, hd - 1)
    pts = xyz[ids[uv[:, 1], uv[:, 0]]]
    return pts.astype(np.float32), desc, Cc, Rcw, im
refs = []
order = list(range(0, len(frames), a.every))
for n in order:
    b = block(frames[n])
    if b: refs.append((n, *b))
print(f'{len(refs)} reference photos of {len(frames)}', flush=True)
with open(a.out, 'wb') as out:
    for n, pts, desc, *_ in refs:
        out.write(np.uint32(len(pts)).tobytes() + pts.tobytes() + desc.tobytes())
print(f'wrote {Path(a.out).stat().st_size} bytes; {k:.3f} viewer units per ns unit')
# ---- test with held-out real photos -----------------------------------------------------------------------------
if a.test:
    bf = cv.BFMatcher(cv.NORM_HAMMING)
    rng = np.random.default_rng(5); cand = [n for n in range(len(frames)) if n not in order]
    picks = rng.choice(cand, min(a.test, len(cand)), replace=False)
    upm = float(np.median([1.0]))  # filled below from the grid when known
    found = []; allq = 0
    for n in picks:
        q = block(frames[n])
        if not q: continue
        allq += 1
        _, _, Cq, Rq, imq = q
        keys, desc = orb.detectAndCompute(imq, None)
        if desc is None: continue
        votes = {}
        use = [r for r in refs if np.linalg.norm(r[3] - Cq) * 1.0 > a.exclude_m * 0.0594]  # metres -> units (0.0594 units per metre)
        for _, pts, des, *_ in use:
            for i, m in enumerate(bf.knnMatch(desc, des, k=2)):
                if len(m) < 2: continue
                x, y = m
                if x.distance > 54 or x.distance >= y.distance * .78 or x.distance >= votes.get(i, (1e9,))[0]: continue
                votes[i] = (x.distance, pts[x.trainIdx], keys[i].pt)
        best_m = sorted(votes.values(), key=lambda v: v[0])[:90]
        if len(best_m) < 16: continue
        Pm = np.array([b[1] for b in best_m], np.float32); Um = np.array([b[2] for b in best_m], np.float32)
        ok, rv, tv, inl = cv.solvePnPRansac(Pm, Um, K, None, iterationsCount=1200, reprojectionError=5, confidence=.999, flags=cv.SOLVEPNP_EPNP)
        if not ok or inl is None or len(inl) < 14 or len(inl) < len(best_m) * .32: continue
        Rr, _ = cv.Rodrigues(rv); pos = (-Rr.T @ tv).ravel()
        found.append(np.hypot(*(pos - Cq)[[0, 2]]) / 0.0594)
    found = np.array(found)
    print(f'real held-out photos (references within {a.exclude_m} m removed): {len(found)}/{allq} located ({100*len(found)/max(allq,1):.0f}%); ' +
          (f'median error {np.median(found):.2f} m, 90th percentile {np.percentile(found,90):.2f} m' if len(found) else 'none located'))

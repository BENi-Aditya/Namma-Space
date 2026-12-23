# Does the landmark map find a camera again? Renders fresh views (other spots, heights and headings than the map's),
# matches them the way locate.mjs does and reports how far off the recovered position is.
import sys, json, numpy as np, cv2 as cv
ply, grid, binf, n = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
ns = {'__name__': 'lm'}
sys.argv = ['landmarks.py', ply, grid, binf + '.tmp', '--image', binf + '.png', '--at', '0', '0', '0']
try:
    exec(compile(open('scripts/landmarks.py').read(), 'landmarks.py', 'exec'), ns)
except SystemExit:
    pass
render, upm, g, walk, xyz = ns['render'], ns['upm'], ns['g'], ns['walk'], ns['xyz']
data = open(binf, 'rb').read(); refs = []; o = 0
while o < len(data):
    k = int(np.frombuffer(data, '<u4', 1, o)[0]); o += 4
    pts = np.frombuffer(data, '<f4', k * 3, o).reshape(k, 3); o += k * 12
    des = np.frombuffer(data, np.uint8, k * 32, o).reshape(k, 32); o += k * 32
    refs.append((pts, des))
orb = cv.ORB_create(650, fastThreshold=10); bf = cv.BFMatcher(cv.NORM_HAMMING)
K = np.array([[445, 0, 320], [0, 445, 240], [0, 0, 1.0]])
def locate(img):
    keys, desc = orb.detectAndCompute(img, None)
    if desc is None or len(desc) < 20: return None
    votes = {}
    for pts, des in refs:
        if len(des) < 2: continue
        for i, m in enumerate(bf.knnMatch(desc, des, k=2)):
            if len(m) < 2: continue
            a, b = m
            if a.distance > 54 or a.distance >= b.distance * .78 or a.distance >= votes.get(i, (1e9,))[0]: continue
            votes[i] = (a.distance, pts[a.trainIdx], keys[i].pt)
    best = sorted(votes.values(), key=lambda v: v[0])[:90]
    if len(best) < 16: return None
    P = np.array([b[1] for b in best], np.float32); U = np.array([b[2] for b in best], np.float32)
    ok, r, t, inl = cv.solvePnPRansac(P, U, K, None, iterationsCount=1200, reprojectionError=5, confidence=.999, flags=cv.SOLVEPNP_EPNP)
    if not ok or inl is None or len(inl) < 14 or len(inl) < len(best) * .32: return None
    R, _ = cv.Rodrigues(r); pos = -R.T @ t
    if R[1, 1] > -.55: return None
    return pos.ravel(), len(inl)
rng = np.random.default_rng(3); cells = np.column_stack(np.where(walk)); found = errs = 0; err = []
for _ in range(n):
    i, j = cells[rng.integers(len(cells))]
    x, y = np.array(g['origin']) + g['cellSize'] * np.array([j + rng.random(), i + rng.random()])
    eye = rng.uniform(1.1, 1.5) * upm
    pos = np.float32([x, g['floorZ'] + eye, -y]); yaw = rng.uniform(0, 2 * np.pi)
    img = render(pos, np.float32(yaw), write=False)
    if isinstance(img, int): continue
    img = cv.add(img, rng.integers(-10, 10, img.shape, dtype=np.int16).astype(np.uint8)) if False else img
    res = locate(img)
    if res is None: continue
    found += 1
    err.append(np.hypot(res[0][0] - pos[0], res[0][2] - pos[2]) / upm)
err = np.array(err)
print(f'{n} queries: {found} located ({100*found/n:.0f}%); median error {np.median(err):.2f} m, 90th percentile {np.percentile(err,90):.2f} m, within 1 m: {(err<1).mean()*100:.0f}% of the located')

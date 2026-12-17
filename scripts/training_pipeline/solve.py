"""solve.py match|map <scene>.  Learned features + two solvers; keeps the more consistent camera track."""
import sys, os, json, shutil, time
from pathlib import Path
import numpy as np
stage, scene = sys.argv[1:3]
B = Path(os.environ['JOBS']) / scene; IMG = B / 'images'; H = B / 'hloc'; H.mkdir(parents=True, exist_ok=True)
names = sorted(p.name for p in IMG.glob('*.jpg')); pairs = H / 'pairs.txt'
def log(*a): print(time.strftime('%H:%M:%S'), scene, *a, flush=True)

if stage == 'match':
    import copy
    from hloc import extract_features as ef, match_features as mf, pairs_from_retrieval as pr
    c = copy.deepcopy(ef.confs['aliked-n16']); c['preprocessing']['resize_max'] = 1600; c['model'].update(max_num_keypoints=4096, detection_threshold=0.05)
    feats = ef.main(c, IMG, H); glob = ef.main(ef.confs['netvlad'], IMG, H)
    pr.main(glob, H / 'retr.txt', 30)
    P = set()
    for i in range(len(names)):
        for d in (*range(1, 11), 12, 16, 24, 32):
            if i + d < len(names): P.add((names[i], names[i + d]))
    for l in open(H / 'retr.txt'):
        a, b = sorted(l.split()); P.add((a, b))
    pairs.write_text('\n'.join(' '.join(p) for p in sorted(P))); log(len(names), 'frames', len(P), 'pairs')
    m = mf.main(mf.confs['aliked+lightglue'], pairs, c['output'], H)
    (H / 'paths.json').write_text(json.dumps([str(feats), str(m)])); log('MATCHED'); sys.exit()

import pycolmap
from hloc import reconstruction as R
feats, matches = map(Path, json.loads((H / 'paths.json').read_text()))
db = H / 'database.db'
if not (H / 'db.ok').exists():
    db.unlink(missing_ok=True)
    R.create_empty_db(db); R.import_images(IMG, db, pycolmap.CameraMode.SINGLE, names, {'camera_model': 'RADIAL'})
    ids = R.get_image_ids(db)
    with pycolmap.Database.open(db) as d:
        R.import_features(ids, d, feats); R.import_matches(ids, d, pairs, matches, None, False)
    R.estimation_and_geometric_verification(db, pairs, False); (H / 'db.ok').write_text('ok'); log('matches verified')

def track(rec):
    c = {}
    for im in rec.images.values():
        if im.has_pose: c[names.index(im.name)] = np.asarray(im.projection_center())
    return c
def judge(rec):
    """Registered share, and share of neighbouring frames whose step is implausibly long."""
    c = track(rec); k = sorted(c); st = np.array([np.linalg.norm(c[a] - c[b]) / (b - a) for a, b in zip(k, k[1:]) if b - a <= 3])
    med = np.median(st[st > 0]) if len(st) else 1; jumps = float((st > 8 * med).mean()) if len(st) else 1
    reg = len(c) / len(names)
    return dict(registered=round(100 * reg, 1), jumps_pct=round(100 * jumps, 2), reproj=round(rec.compute_mean_reprojection_error(), 3), points=rec.num_points3D(), track_len=round(rec.compute_mean_track_length(), 2), score=round(reg - 3 * jumps, 4), cam=[round(float(x), 4) for x in list(rec.cameras.values())[0].params])
cands = {}
def run(tag, fn, dbp):
    out = H / tag
    if out.exists(): shutil.rmtree(out)
    out.mkdir(); t = time.time()
    try:
        recs = fn(dbp, out)
        if not recs: raise RuntimeError('no model')
        rec = max(recs.values(), key=lambda r: r.num_reg_images()); q = judge(rec); q['submodels'] = [r.num_reg_images() for r in recs.values()][:10]
        cands[tag] = (q['score'], rec); log(tag, f'{(time.time()-t)/60:.0f} min', json.dumps(q)); (H / f'{tag}.json').write_text(json.dumps(q)); return rec
    except Exception as e: log(tag, 'FAILED', repr(e)[:400])
def inc(dbp, out):
    o = pycolmap.IncrementalPipelineOptions(); o.ba_global_frames_ratio = 1.2; o.ba_global_points_ratio = 1.2; o.max_num_models = 10; o.max_runtime_seconds = 3 * 3600; o.mapper.abs_pose_min_num_inliers = 40
    return pycolmap.incremental_mapping(dbp, IMG, out, options=o)
first = run('incremental', inc, db)
if first is not None:   # second solver starts from the focal length the first one measured
    db2 = H / 'database_global.db'; shutil.copy(db, db2)
    with pycolmap.Database.open(db2) as d:
        cam = d.read_all_cameras()[0]; cam.params = list(first.cameras.values())[0].params; cam.has_prior_focal_length = True; d.update_camera(cam)
    run('global', lambda dbp, out: pycolmap.global_mapping(dbp, IMG, out, options=pycolmap.GlobalPipelineOptions()), db2)
if not cands: log('NO SOLVE'); sys.exit(4)
tag = max(cands, key=lambda t: cands[t][0]); rec = cands[tag][1]
# drop frames that are badly supported or sit off the path of their neighbours
c = track(rec); k = sorted(c); st = [np.linalg.norm(c[a] - c[b]) / (b - a) for a, b in zip(k, k[1:]) if b - a <= 3]; med = np.median(st); bad = set()
byname = {im.name: im for im in rec.images.values()}
for j, i in enumerate(k):
    nb = [n for n in k[max(0, j-3):j] + k[j+1:j+4] if abs(n - i) <= 6]
    if not nb or np.linalg.norm(c[i] - np.median([c[n] for n in nb], 0)) > 10 * med * max(1, np.median([abs(n - i) for n in nb])): bad.add(i)
    if byname[names[i]].num_points3D < 40: bad.add(i)
for i in bad: rec.deregister_frame(byname[names[i]].frame_id)
q = judge(rec); q.update(solver=tag, dropped=len(bad), kept=rec.num_reg_images()); log('CHOSEN', json.dumps(q)); (B / 'solve.json').write_text(json.dumps(q))
D = B / 'data'
if D.exists(): shutil.rmtree(D)
(D / 'colmap/sparse/0').mkdir(parents=True); (D / 'images').symlink_to(IMG); rec.write(D / 'colmap/sparse/0'); log('SOLVED')

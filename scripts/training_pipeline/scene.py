"""scene.py <levelled undistorted folder>: pack cameras (one or several lenses) and points into scene.npz"""
import sys, numpy as np, pycolmap
d = sys.argv[1]; r = pycolmap.Reconstruction(d + '/sparse'); im = sorted((i for i in r.images.values() if i.has_pose), key=lambda i: i.name); assert all(c.model.name == 'PINHOLE' for c in r.cameras.values())
M = np.tile(np.eye(4), (len(im), 1, 1)); M[:, :3] = [i.cam_from_world().matrix() for i in im]; cc = np.array([i.projection_center() for i in im]); mid = np.median(cc, 0); far = 4 * np.percentile(np.linalg.norm(cc - mid, axis=1), 98)
pose = {i.image_id: (i, r.cameras[i.camera_id]) for i in im}
def fine(p):
    if p.track.length() < 3 or not np.isfinite(p.xyz).all() or np.linalg.norm(p.xyz - mid) > far: return False
    e = []
    for t in p.track.elements[:6]:
        if t.image_id not in pose: continue
        i, c = pose[t.image_id]; z = i.cam_from_world() * p.xyz
        if z[2] <= 0: return False
        e.append(np.hypot(*(z[:2] / z[2] * [c.focal_length_x, c.focal_length_y] + [c.principal_point_x, c.principal_point_y] - i.points2D[t.point2D_idx].xy)))
    return len(e) >= 2 and np.median(e) < 3
pt = [p for p in r.points3D.values() if fine(p)]; print('points kept', len(pt), 'of', r.num_points3D())
np.savez(d + '/scene.npz', names=np.array([i.name for i in im]), w2c=M, K=np.array([r.cameras[i.camera_id].calibration_matrix() for i in im]), xyz=np.array([p.xyz for p in pt]), rgb=np.array([p.color for p in pt])); print(len(im), 'photos', len(r.cameras), 'cameras', len(pt), 'points')

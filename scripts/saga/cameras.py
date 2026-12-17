"""Cameras in the form SAGA reads (a COLMAP text model), made from Nerfstudio's.

Nerfstudio keeps camera-to-world poses with OpenGL axes (x right, y up, the camera looks down
-z) in the same coordinates as the exported Gaussians. COLMAP keeps world-to-camera poses with
OpenCV axes (x right, y down, looking down +z). Writing the cameras in the Gaussians' own
coordinates means SAGA loads the exported .ply unchanged: no transform of the splats, and the
feature rows keep the file's order. numpy only.
"""
from pathlib import Path

import numpy as np

GL_TO_CV = np.diag([1.0, -1.0, -1.0])


def qvec_from_rotmat(R):
    """COLMAP quaternion (w, x, y, z) of a rotation matrix."""
    R = np.asarray(R, np.float64)
    trace = R[0, 0] + R[1, 1] + R[2, 2]
    if trace > 0:
        s = 2.0 * np.sqrt(trace + 1.0)
        q = [0.25 * s, (R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s]
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = 2.0 * np.sqrt(1.0 + R[0, 0] - R[1, 1] - R[2, 2])
        q = [(R[2, 1] - R[1, 2]) / s, 0.25 * s, (R[0, 1] + R[1, 0]) / s, (R[0, 2] + R[2, 0]) / s]
    elif R[1, 1] > R[2, 2]:
        s = 2.0 * np.sqrt(1.0 + R[1, 1] - R[0, 0] - R[2, 2])
        q = [(R[0, 2] - R[2, 0]) / s, (R[0, 1] + R[1, 0]) / s, 0.25 * s, (R[1, 2] + R[2, 1]) / s]
    else:
        s = 2.0 * np.sqrt(1.0 + R[2, 2] - R[0, 0] - R[1, 1])
        q = [(R[1, 0] - R[0, 1]) / s, (R[0, 2] + R[2, 0]) / s, (R[1, 2] + R[2, 1]) / s, 0.25 * s]
    q = np.array(q)
    return q / np.linalg.norm(q) if q[0] >= 0 else -q / np.linalg.norm(q)


def rotmat_from_qvec(q):
    w, x, y, z = np.asarray(q, np.float64) / np.linalg.norm(q)
    return np.array([
        [1 - 2 * y * y - 2 * z * z, 2 * x * y - 2 * w * z, 2 * x * z + 2 * w * y],
        [2 * x * y + 2 * w * z, 1 - 2 * x * x - 2 * z * z, 2 * y * z - 2 * w * x],
        [2 * x * z - 2 * w * y, 2 * y * z + 2 * w * x, 1 - 2 * x * x - 2 * y * y]])


def colmap_pose(c2w_gl):
    """(qvec, tvec) world-to-camera, OpenCV axes, from a Nerfstudio camera-to-world matrix
    (3x4 or 4x4)."""
    c2w = np.asarray(c2w_gl, np.float64)[:3, :4]
    rotation = c2w[:, :3] @ GL_TO_CV          # camera axes expressed in the world, OpenCV order
    centre = c2w[:, 3]
    R = rotation.T                              # world -> camera
    return qvec_from_rotmat(R), -R @ centre


def write_colmap_text(directory, cameras, names, points=None):
    """Write sparse/0 as text.

    cameras: list of dicts with fx, fy, cx, cy, width, height and c2w (Nerfstudio pose)
    names:   file name of each camera's image, in the same order
    points:  optional (n, 3) world points; SAGA wants a few, only to size the scene
    """
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / 'cameras.txt').open('w', encoding='utf-8') as out:
        out.write('# CAMERA_ID, MODEL, WIDTH, HEIGHT, PARAMS[fx, fy, cx, cy]\n')
        for i, cam in enumerate(cameras, 1):
            out.write(f'{i} PINHOLE {int(cam["width"])} {int(cam["height"])} '
                      f'{cam["fx"]:.9g} {cam["fy"]:.9g} {cam["cx"]:.9g} {cam["cy"]:.9g}\n')
    with (directory / 'images.txt').open('w', encoding='utf-8') as out:
        out.write('# IMAGE_ID, QW, QX, QY, QZ, TX, TY, TZ, CAMERA_ID, NAME\n# (second line of each image is empty)\n')
        for i, (cam, name) in enumerate(zip(cameras, names), 1):
            q, t = colmap_pose(cam['c2w'])
            out.write(f'{i} {" ".join(f"{v:.12g}" for v in q)} {" ".join(f"{v:.12g}" for v in t)} {i} {name}\n\n')
    points = np.zeros((0, 3)) if points is None else np.asarray(points, np.float64)
    with (directory / 'points3D.txt').open('w', encoding='utf-8') as out:
        out.write('# POINT3D_ID, X, Y, Z, R, G, B, ERROR, TRACK[]\n')
        for i, p in enumerate(points, 1):
            out.write(f'{i} {p[0]:.9g} {p[1]:.9g} {p[2]:.9g} 128 128 128 0\n')

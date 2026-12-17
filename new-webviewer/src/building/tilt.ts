/**
 * Tilting a placed model. The plan and the 3D building get this from `tilted` in model.ts; here
 * the full model is opened the same way, with its walkable floor and saved camera turned along.
 */
import { Mat4, Quat, Vec3 } from 'playcanvas';
import { orientationOf, xyzFromQuat } from '../library/convert';
import type { LibraryScene } from '../library/loadModel';
import { orientationQuat } from '../scene/orientation';
import { tilted, tiltQuat, type Instance, type Space } from './model';

export function tiltScene(scene: LibraryScene, space: Space, instance: Pick<Instance, 'tiltX' | 'tiltZ'>): LibraryScene {
  if (!instance.tiltX && !instance.tiltZ) return scene;
  const { model } = scene;
  const t = tiltQuat(instance);
  const turn = (q: Quat, p: ArrayLike<number>) => q.transformVector(new Vec3(p[0], p[1], p[2]));

  // the viewer draws U * rotation, with U from cameraUp: solve for the rotation that tilts it
  const up = orientationQuat({ ...orientationOf(model), model: undefined });
  const down = up.clone().invert();
  const f = tilted(space, instance).frame;
  const frame = new Quat().setFromMat4(new Mat4().set([f[0], f[3], f[6], 0, f[1], f[4], f[7], 0, f[2], f[5], f[8], 0, 0, 0, 0, 1]));
  // the same tilt in the coordinates of the saved camera and the navigation points
  const inside = new Quat().mul2(down, t).mul(up);
  const at = model.viewState?.position ?? { x: 0, y: 0, z: 0 };
  const move = (p: ArrayLike<number>): [number, number, number] => {
    const v = turn(inside, [p[0] - at.x, p[1] - at.y, p[2] - at.z]);
    return [v.x + at.x, v.y + at.y, v.z + at.z];
  };
  const camera = model.viewState?.camera;

  let { geometry } = scene;
  if (geometry) {
    const positions = new Float32Array(geometry.mesh.positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const v = turn(t, geometry.mesh.positions.subarray(i, i + 3));
      positions.set([v.x, v.y, v.z], i);
    }
    geometry = { ...geometry, mesh: { ...geometry.mesh, positions } };
  }
  return {
    ...scene,
    geometry,
    navPoints: scene.navPoints.map(move),
    model: {
      ...model,
      viewState: {
        ...model.viewState,
        rotation: xyzFromQuat(new Quat().mul2(down, frame)),
        ...(camera ? { camera: { ...camera, position: move(camera.position), target: move(camera.target) } } : {}),
      },
    },
  };
}

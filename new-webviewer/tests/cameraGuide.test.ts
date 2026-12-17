import { expect, it } from 'vitest';
import { markers, project } from '../src/live/cameraGuide';
import type { Vec3Tuple } from '../src/utils/math';

const eye = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,-1.5,0,1]);
const lens = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,-1,-1, 0,0,-.2,0]);
it('places the floor below the horizon and rejects points behind the camera', () => {
  expect(project([0,0,-3],eye,lens,400,800)).toEqual({x:200,y:600,depth:3});
  expect(project([0,0,3],eye,lens,400,800)).toBeNull();
  expect(project([0,0,-.01],eye,lens,400,800)).toBeNull();
});
it('uses the tracked phone rotation', () => {
  const roll = new Float32Array([0,1,0,0, -1,0,0,0, 0,0,1,0, 0,0,0,1]);
  expect(project([1,0,-2],roll,lens,400,800)?.y).toBe(200);
});
it('keeps arrows fixed across short edges and drops passed markers', () => {
  const route: Vec3Tuple[] = [[0,0,0],[0,0,-2],[0,0,-8]];
  const start = markers(route,0,route[0],2);
  expect(start).toHaveLength(4);
  expect(markers(route,1,route[1],2)).toEqual(start.slice(1));
  expect(markers(route,1,route[2],2)).toEqual([]);
});

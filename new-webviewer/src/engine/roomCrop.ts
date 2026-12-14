/**
 * Hide splats on the GPU with the engine's work-buffer modifier hook: outside the room
 * rectangle (world space) and / or outside a model's saved crop box (file space).
 * Nothing is deleted or reloaded; switching it off restores every splat.
 */
import { WORKBUFFER_UPDATE_ONCE, type Entity } from 'playcanvas';
import type { RoomBox } from '../scene/roomBox';

export interface RoomCrop {
  box: RoomBox;
  /** World units. */
  margin: number;
  below: number;
  above: number;
  /** Also hide splats whose largest axis exceeds this; 0 keeps all sizes. */
  maxSize: number;
}

export interface FileCrop {
  min: [number, number, number];
  max: [number, number, number];
  /** World -> file rotation (x, y, z, w). */
  toFile: [number, number, number, number];
}

const glsl = /* glsl */ `
uniform vec4 uRoomFrame;  // centre x, centre z, cos, sin
uniform vec4 uRoomLimits; // half x, half z, min y, max y
uniform float uRoomMaxSize;
uniform float uRoomOn;
uniform vec4 uToFile;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uBoxOn;

bool outsideBox(vec3 p) {
  if (uBoxOn < 0.5) return false;
  vec3 f = p + 2.0 * cross(uToFile.xyz, cross(uToFile.xyz, p) + uToFile.w * p);
  return any(lessThan(f, uBoxMin)) || any(greaterThan(f, uBoxMax));
}
bool outsideRoom(vec3 p) {
  if (outsideBox(p)) return true;
  if (uRoomOn < 0.5) return false;
  vec2 d = p.xz - uRoomFrame.xy;
  float u = d.x * uRoomFrame.z + d.y * uRoomFrame.w;
  float v = -d.x * uRoomFrame.w + d.y * uRoomFrame.z;
  return abs(u) > uRoomLimits.x || abs(v) > uRoomLimits.y || p.y < uRoomLimits.z || p.y > uRoomLimits.w;
}
void modifySplatCenter(inout vec3 center) {}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {
  if (outsideRoom(modifiedCenter) || (uRoomMaxSize > 0.0 && max(scale.x, max(scale.y, scale.z)) > uRoomMaxSize)) {
    scale = vec3(0.0);
  }
}
void modifySplatColor(vec3 center, inout vec4 color) {
  if (outsideRoom(center)) color.a = 0.0;
}
`;

const wgsl = /* wgsl */ `
uniform uRoomFrame: vec4f;
uniform uRoomLimits: vec4f;
uniform uRoomMaxSize: f32;
uniform uRoomOn: f32;
uniform uToFile: vec4f;
uniform uBoxMin: vec3f;
uniform uBoxMax: vec3f;
uniform uBoxOn: f32;

fn outsideBox(p: vec3f) -> bool {
  if (uniform.uBoxOn < 0.5) { return false; }
  let q = uniform.uToFile;
  let f = p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
  return any(f < uniform.uBoxMin) || any(f > uniform.uBoxMax);
}
fn outsideRoom(p: vec3f) -> bool {
  if (outsideBox(p)) { return true; }
  if (uniform.uRoomOn < 0.5) { return false; }
  let d = p.xz - uniform.uRoomFrame.xy;
  let u = d.x * uniform.uRoomFrame.z + d.y * uniform.uRoomFrame.w;
  let v = -d.x * uniform.uRoomFrame.w + d.y * uniform.uRoomFrame.z;
  return abs(u) > uniform.uRoomLimits.x || abs(v) > uniform.uRoomLimits.y || p.y < uniform.uRoomLimits.z || p.y > uniform.uRoomLimits.w;
}
fn modifySplatCenter(center: ptr<function, vec3f>) {}
fn modifySplatRotationScale(originalCenter: vec3f, modifiedCenter: vec3f, rotation: ptr<function, vec4f>, scale: ptr<function, vec3f>) {
  let s = *scale;
  if (outsideRoom(modifiedCenter) || (uniform.uRoomMaxSize > 0.0 && max(s.x, max(s.y, s.z)) > uniform.uRoomMaxSize)) {
    *scale = vec3f(0.0);
  }
}
fn modifySplatColor(center: vec3f, color: ptr<function, vec4f>) {
  if (outsideRoom(center)) {
    (*color).a = 0.0;
  }
}
`;

export function applyRoomCrop(splat: Entity, room: RoomCrop | null, file: FileCrop | null) {
  const component = splat.gsplat as any;
  if (!component) return;
  if (room || file) {
    const box = room?.box;
    component.setParameter('uRoomOn', room ? 1 : 0);
    component.setParameter('uRoomFrame', box ? [box.centerX, box.centerZ, Math.cos(box.yaw), Math.sin(box.yaw)] : [0, 0, 1, 0]);
    component.setParameter(
      'uRoomLimits',
      room && box ? [box.halfX + room.margin, box.halfZ + room.margin, box.floorY - room.below, box.ceilingY + room.above] : [0, 0, 0, 0],
    );
    component.setParameter('uRoomMaxSize', room?.maxSize ?? 0);
    component.setParameter('uBoxOn', file ? 1 : 0);
    component.setParameter('uToFile', file?.toFile ?? [0, 0, 0, 1]);
    component.setParameter('uBoxMin', file?.min ?? [0, 0, 0]);
    component.setParameter('uBoxMax', file?.max ?? [0, 0, 0]);
    component.setWorkBufferModifier({ glsl, wgsl });
  } else {
    component.setWorkBufferModifier(null);
  }
  // re-copy the splats once with the new settings
  component.workBufferUpdate = WORKBUFFER_UPDATE_ONCE;
}

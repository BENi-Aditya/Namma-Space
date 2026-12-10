/**
 * Hide splats outside the room on the GPU, using the engine's work-buffer modifier hook.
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

const glsl = /* glsl */ `
uniform vec4 uRoomFrame;  // centre x, centre z, cos, sin
uniform vec4 uRoomLimits; // half x, half z, min y, max y
uniform float uRoomMaxSize;

bool outsideRoom(vec3 p) {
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

fn outsideRoom(p: vec3f) -> bool {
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

export function applyRoomCrop(splat: Entity, crop: RoomCrop | null) {
  const component = splat.gsplat as any;
  if (!component) return;
  if (crop) {
    const { box } = crop;
    component.setParameter('uRoomFrame', [box.centerX, box.centerZ, Math.cos(box.yaw), Math.sin(box.yaw)]);
    component.setParameter('uRoomLimits', [box.halfX + crop.margin, box.halfZ + crop.margin, box.floorY - crop.below, box.ceilingY + crop.above]);
    component.setParameter('uRoomMaxSize', crop.maxSize);
    component.setWorkBufferModifier({ glsl, wgsl });
  } else {
    component.setWorkBufferModifier(null);
  }
  // re-copy the splats once with the new settings
  component.workBufferUpdate = WORKBUFFER_UPDATE_ONCE;
}

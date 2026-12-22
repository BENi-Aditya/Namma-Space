import {rooms,walkZone} from './route'
import {CameraController} from '../camera/CameraController'
import assert from 'node:assert/strict'
for(const [id,room] of Object.entries(rooms)){
 const zone=walkZone(id)
 for(const [name,[x,z,yaw,pitch]] of Object.entries(room.views)){
  const cam=new CameraController()
  cam.jumpTo({position:[x,1.51,z],yaw,pitch,fov:66})
  cam.setConstraint(zone,true)
  console.log(name,zone.inside(x,z))
  assert(zone.inside(x,z))
  cam.walk([15,0,15])
  for(let i=0;i<120;i++){
   cam.update(1/60)
   const [a,,b]=cam.getPose().position
   assert(zone.inside(a,b))
  }
 }
}

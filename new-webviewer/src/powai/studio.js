import * as T from 'three'
import {unpack} from '../../../Juspay-AR/Architectural-Reconstruction/V4/package.js'
import {cameraPass} from '../../../Juspay-AR/Architectural-Reconstruction/V4/camera.js'
import {loadPowai} from '../../../Juspay-AR/Architectural-Reconstruction/V4/load.js'

// The studio uses centred Z-up files. V4 lights and reflections need original world coordinates.
let packagePromise
function getPackage(){
 return packagePromise ??= fetch('./models/powai-v4/Powai.ply').then(r=>{
  if(!r.ok)throw Error('Powai textures unavailable')
  return r.blob()
 }).then(unpack).catch(e=>{packagePromise=null;throw e})
}
function attach(session,stage){
 let current,stop,frame
 function change(){
  const state=session.getSnapshot()
  const id=state.library?.id
  const config=session.library?.model?.powai
  if(state.status!=='ready'||!config||!['powai-lifts','powai-corridors'].includes(id)){
   stop?.();stop=null;current=null;return
  }
  if(current===id)return
  current=id;stop?.()
  const host=stage.querySelector('.engine-host')
  if(!host)return
  let disposed=false,renderer,post,model,line,mask
  stop=()=>{
   disposed=true;cancelAnimationFrame(frame)
   mask?.remove();line?.geometry.dispose();line?.material.dispose()
   post?.dispose();model?.dispose();renderer?.domElement.remove();renderer?.dispose()
  }
  async function start(){
   mask=document.createElement('div')
   mask.style.cssText='position:absolute;inset:0;background:#0b0d10;color:#fff;display:grid;place-items:center;pointer-events:none'
   mask.textContent='Loading textures…';host.append(mask)
   const pack=await getPackage()
   if(disposed)return
   const world=new T.Scene(),cam=new T.PerspectiveCamera(66,1,.018,150)
   renderer=new T.WebGLRenderer({antialias:true})
   renderer.setPixelRatio(Math.min(devicePixelRatio,1.5))
   const canvas=renderer.domElement
   canvas.style.cssText='position:absolute;inset:0;pointer-events:none;width:100%;height:100%'
   canvas.className='powai-textures'
   model=await loadPowai(pack.assets[config.file],world,cam,renderer,pack)
   if(disposed){model.dispose();return}
   world.add(model.root)
   post=cameraPass(renderer,cam,pack.settings,pack.fields)
   host.append(canvas)
   const offset=new T.Vector3(...config.offset)
   const roof=new T.Plane(new T.Vector3(0,-1,0),2.12)
   const dark=new T.Color(0x0b0d10)
   let last='',film=0,routeKey='',size=''
   function draw(now){
    if(disposed)return
    const state=session.getSnapshot(),o=state.orientation
    const raw=state.live||state.eraser.erased||state.cleanup.applied||session.ai.hasRemovals||session.refinements.count||
      stage.parentElement.querySelector('.ns-eraser')||o?.up!=='+z'||o.tiltX||o.tiltZ||o.model?.slice(0,3).some(v=>Math.abs(v)>1e-6)||
      Object.entries(state.crop).some(([key,v])=>Number(v)!==(key.endsWith('Min')?0:100))
    canvas.style.display=raw?'none':'block'
    if(raw){mask.remove();last='';return}
    const w=host.clientWidth,h=host.clientHeight
    if(!w||!h)return
    if(size!==w+','+h){
     size=w+','+h;renderer.setSize(w,h,false);cam.aspect=w/h
    }
    const orbit=session.camera.mode==='orbit'
    const p=session.camera.getPose()
    const focal=2*Math.atan(18/pack.settings.focalMM)*180/Math.PI
    if(!orbit&&Math.abs(p.fov-focal)>.001){
     session.camera.fov.reset(focal);p.fov=focal
    }
    const path=session.routeLayer?session.navigator.plannedPath:[]
    const next=JSON.stringify(path)
    if(next!==routeKey){
     routeKey=next
     if(line){world.remove(line);line.geometry.dispose();line.material.dispose();line=null}
     if(path.length>1){
      const points=path.map(v=>new T.Vector3(...v).add(offset).setY(.045))
      line=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points,false,'catmullrom',.05),Math.max(32,points.length*5),.033,8),new T.MeshBasicMaterial({color:0x329cff}))
      world.add(line)
     }
    }
    const key=[size,...p.position,p.yaw,p.pitch,p.fov,orbit,state.roomOnly,next].join()
    if(last!==key){
     cam.position.fromArray(p.position).add(offset)
     cam.rotation.set(p.pitch*Math.PI/180,p.yaw*Math.PI/180,0,'YXZ')
     cam.fov=2*Math.atan(Math.tan(p.fov*Math.PI/360)/Math.max(1,cam.aspect))*180/Math.PI
     cam.updateProjectionMatrix();cam.updateMatrixWorld()
     world.background=orbit?dark:null
     renderer.clippingPlanes=[]
     model.update()
     if(orbit){
      renderer.clippingPlanes=state.roomOnly?[roof]:[]
      renderer.render(world,cam)
     }else post.render(world,now,true)
     mask.remove();last=key;film=now
    }else if(!orbit&&now-film>=66){post.render(world,now,false);film=now}
   }
   function loop(now){
    try{draw(now);if(!disposed)frame=requestAnimationFrame(loop)}
    catch(e){console.error('Powai render',e);stop?.()}
   }
   loop(performance.now())
  }
  start().catch(e=>{if(!disposed){console.error(e);stop?.()}})
 }
 const off=session.subscribe(change)
 return ()=>{off();stop?.()}
}
window.mountPowaiStudio=attach

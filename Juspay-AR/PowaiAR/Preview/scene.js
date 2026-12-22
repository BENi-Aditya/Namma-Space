import * as T from 'three'
import {loadPowai} from '../../Architectural-Reconstruction/V4/load.js'
import {cameraPass} from '../../Architectural-Reconstruction/V4/camera.js'
import lights from '../../Architectural-Reconstruction/V3/lights.json'
const status=document.querySelector('output')
const notify=s=>window.webkit?.messageHandlers?.viewer?.postMessage(s)
function fail(error){status.textContent='Preview unavailable · '+error.message;notify('error')}
function bytes(s){
 const raw=atob(s),a=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)a[i]=raw.charCodeAt(i)
 return a
}
async function boot(){
 const renderer=new T.WebGLRenderer({antialias:false,powerPreference:'high-performance'})
 renderer.setPixelRatio(Math.min(1.25,devicePixelRatio))
 document.body.prepend(renderer.domElement)
 const cam=new T.PerspectiveCamera(83,1,.025,70)
 const pack={settings:{lights,volume:.041,bloom:.155,grain:.024,dust:120},fields:bytes(window.fields)}
 delete window.fields
 const rooms={}
 for(const name of ['Lifts','Office']){
   const world=new T.Scene()
   const blob=new Blob([bytes(window[name])],{type:'model/gltf-binary'})
   delete window[name]
   const model=await loadPowai(blob,world,cam,renderer,pack)
   world.add(model.root)
   rooms[name]={world,model}
 }
 const post=cameraPass(renderer,cam,pack.settings,pack.fields)
 const arrows=[0,1].map(()=>{
   const parent=new T.Group()
   for(const side of [-1,1]){
     const bar=new T.Mesh(new T.BoxGeometry(.1,.025,.345),new T.MeshBasicMaterial({color:0xff9f43}))
     bar.rotation.y=side*.73;bar.position.x=side*.096;parent.add(bar)
     const edge=new T.Mesh(new T.BoxGeometry(.145,.018,.39),new T.MeshBasicMaterial({color:0x120a03}))
     edge.rotation.y=bar.rotation.y;edge.position.set(bar.position.x,-.013,0);parent.add(edge)
   }
   return parent
 })
 let frame,dirty=true,requested=false
 function draw(now){
   requested=false
   if(!frame||!dirty)return
   dirty=false
   const [x,y,hx,hy,pitch,height,cues]=frame
   const {world,model}=rooms[x>=2.12?'Lifts':'Office']
   cam.position.set(x,height,-y)
   cam.rotation.set(pitch,Math.atan2(-hx,hy),0,'YXZ')
   cam.updateMatrixWorld()
   arrows.forEach((a,i)=>{
     a.visible=!!cues[i]
     if(!a.visible)return
     if(a.parent!==world)world.add(a)
     const [u,v,dx,dy]=cues[i]
     a.position.set(u,.047,-v)
     a.rotation.y=Math.atan2(-dx,dy)
   })
   model.update();post.render(world,now,true)
   status.hidden=true
 }
 function refresh(){dirty=true;if(!requested){requested=true;requestAnimationFrame(draw)}}
 window.showPose=p=>{frame=p;refresh()}
 function resize(){
   cam.aspect=innerWidth/Math.max(1,innerHeight)
   cam.fov=cam.aspect<1?83:65
   cam.updateProjectionMatrix()
   renderer.setSize(innerWidth,innerHeight);refresh()
 }
 addEventListener('resize',resize);resize()
 renderer.domElement.addEventListener('webglcontextlost',()=>fail(Error('Reopen Preview')))
 window.showPose([8.13,6.6,0,-1,-.32,1.51,[[8.13,5.35,0,-1],[8.13,4.1,0,-1]]])
 notify('ready')
}
boot().catch(fail)

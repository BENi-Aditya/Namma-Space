import {unpack} from '../../../Juspay-AR/Architectural-Reconstruction/V4/package.js'
import {cameraPass} from '../../../Juspay-AR/Architectural-Reconstruction/V4/camera.js'
import {useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import * as THREE from 'three'
import {ViewerToolbar} from '../components/ViewerToolbar'
import {LoadingScreen} from '../components/LoadingScreen'
import {CameraController,forwardOf,rightOf} from '../camera/CameraController'
import {attachInput} from '../camera/InputController'
import {attachKeys} from '../camera/KeyboardMove'
import {rooms,walkZone} from './route'
import {loadPowai} from '../../../Juspay-AR/Architectural-Reconstruction/V4/load.js'
import '../styles/app.css'
import '../styles/viewer.css'

const offline=location.protocol==='file:'
const fromLibrary=new URLSearchParams(location.search).get('model')
const localFile=window.terraFile

function current(){
 const key=new URLSearchParams(location.search).get('model')||location.hash.slice(1)
 return Object.hasOwn(rooms,key)?key:'powai-lifts'
}
function PowaiViewer(){
 const [id,choose]=useState(current),[mode,setMode]=useState('look'),[panel,setPanel]=useState(null)
 const [full,setFull]=useState(false),[stats,ready]=useState(null),[error,fail]=useState('')
 const stage=useRef(),surface=useRef(),actions=useRef({})
 const [pack,setPack]=useState(null),fileRef=useRef(),[loading,busy]=useState(false)
 const room=rooms[id]
 async function openFile(file,preferred){
  busy(true);fail('')
  try{
   const pkg=await unpack(file)
   const next=pkg.assets[rooms[preferred]?.file]?preferred:pkg.assets['Lifts.glb']?'powai-lifts':'powai-corridors'
   choose(next);setPack(pkg)
  }catch(e){fail(e.message)}finally{busy(false)}
 }
 useEffect(()=>{
  if(localFile)openFile(localFile,current())
  else if(!offline&&Object.hasOwn(rooms,fromLibrary)){
   busy(true)
   fetch('./models/powai-v4/Powai.ply').then(r=>{if(!r.ok)throw Error('Model unavailable');return r.blob()}).then(b=>openFile(b,fromLibrary)).catch(e=>{fail(e.message);busy(false)})
  }
 },[])

 useEffect(()=>{
  const change=()=>{if(pack?.assets[rooms[current()].file])choose(current())},screen=()=>setFull(!!document.fullscreenElement)
  window.addEventListener('popstate',change);document.addEventListener('fullscreenchange',screen)
  return ()=>{window.removeEventListener('popstate',change);document.removeEventListener('fullscreenchange',screen)}
 },[pack])
 useEffect(()=>{
  if(!pack)return
  let post,lastFilm=0
  let gone=false,raf,model,renderer,stopKeys,stopInput,resize,stopHotkeys
  ready(null);fail('');setMode('look');setPanel(null);actions.current={}
  document.title='Powai · '+room.title+' — Reality Reconstructed'
  async function start(){
   const world=new THREE.Scene(),cam=new THREE.PerspectiveCamera(66,1,.018,90)
   renderer=new THREE.WebGLRenderer({antialias:true})
   renderer.setPixelRatio(Math.min(1.5,devicePixelRatio))
   stage.current.replaceChildren(renderer.domElement)
   const url=pack.assets[room.file]
   model=await loadPowai(url,world,cam,renderer,pack)
   if(gone){model.dispose();return}
   world.add(model.root);post=cameraPass(renderer,cam,pack.settings,pack.fields)
   const ctl=new CameraController(),zone=walkZone(id),el=surface.current
   ctl.sceneScale=4
   let last='',time=performance.now(),keys={forward:0,right:0},walkPose
   function jump(name=Object.keys(room.views)[0]){
    const [x,z,yaw,pitch]=room.views[name]
    ctl.jumpTo({position:[x,1.51,z],yaw,pitch,fov:66});ctl.setConstraint(zone,true)
    walkPose=ctl.getPose();setMode('look');el.focus({preventScroll:true})
   }
   function switchMode(next){
    if(next===ctl.mode)return
    if(next==='orbit'){walkPose=ctl.getPose();ctl.setMode('orbit',1.6)}
    else ctl.jumpTo(walkPose)
    setMode(next);el.focus({preventScroll:true})
   }
   function fullscreen(){if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen?.()}
   function info(){setPanel(p=>p?null:'info')}
   actions.current={jump,switchMode,fullscreen,info}
   const hot=e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||e.repeat||e.target.closest?.('select,input'))return
    const k=e.key.toLowerCase()
    if(k==='r')jump()
    if(k==='o')switchMode(ctl.mode==='orbit'?'look':'orbit')
    if(k==='f')fullscreen()
    if(k==='i')info()
    if(k==='escape')setPanel(null)
   }
   window.addEventListener('keydown',hot);stopHotkeys=()=>window.removeEventListener('keydown',hot)
   jump()
   stopKeys=attachKeys(v=>keys=v)
   stopInput=attachInput(el,ctl,(x,y)=>{
    if(ctl.mode!=='look')return
    const ray=new THREE.Raycaster()
    ray.setFromCamera({x:2*x/el.clientWidth-1,y:1-2*y/el.clientHeight},cam)
    const floor=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),new THREE.Vector3())
    if(!floor||floor.distanceTo(cam.position)>8||!zone.inside(floor.x,floor.z))return
    const [a,b,c]=ctl.getPose().position
    const end=zone.constrainMove([a,b,c],[floor.x,b,floor.z])
    if(Math.hypot(end[0]-floor.x,end[2]-floor.z)<.05)ctl.transitionTo({...ctl.getPose(),position:end})
   })
   resize=()=>{ctl.viewportWidth=el.clientWidth;ctl.viewportHeight=el.clientHeight
    cam.aspect=el.clientWidth/Math.max(1,el.clientHeight);renderer.setSize(el.clientWidth,el.clientHeight);last=''}
   resize();window.addEventListener('resize',resize)
   function frame(now){
    if(gone)return
    const dt=Math.min(.06,(now-time)/1000);time=now
    if(ctl.mode==='look'&&(keys.forward||keys.right)){
     const yaw=ctl.getPose().yaw,r=rightOf(yaw)
     ctl.walk(forwardOf(yaw,0).map((f,i)=>(f*keys.forward+r[i]*keys.right)*dt*(keys.run?2.6:1.48)))
    }
    ctl.update(dt)
    const p=ctl.getPose(),key=[...p.position,p.yaw,p.pitch,p.fov].map(v=>v.toFixed(5)).join()
    if(key!==last){
     last=key;cam.position.fromArray(p.position);cam.rotation.set(p.pitch*Math.PI/180,p.yaw*Math.PI/180,0,'YXZ')
     cam.fov=2*Math.atan(18/(pack.settings.focalMM*Math.max(1,cam.aspect)))*180/Math.PI;cam.updateProjectionMatrix();cam.updateMatrixWorld()
     model.update();post.render(world,now,true);lastFilm=now
    }else if(now-lastFilm>=66){post.render(world,now,false);lastFilm=now}
    raf=requestAnimationFrame(frame)
   }
   frame(performance.now())
   ready({count:model.root.children.filter(o=>o.isMesh).length,triangles:model.vertices/3})
  }
  start().catch(e=>{if(!gone)fail(String(e.message||e))})
  return ()=>{gone=true;cancelAnimationFrame(raf);stopInput?.();stopKeys?.();stopHotkeys?.()
   if(resize)window.removeEventListener('resize',resize)
   post?.dispose();model?.dispose();renderer?.dispose();renderer?.domElement.remove()}
 },[id,pack])
 return <div className="ns-viewer ns-view" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(e.dataTransfer.files[0])openFile(e.dataTransfer.files[0])}}>
  <div className="ns-stage engine-host" ref={stage}/>
  <div className="ns-surface" tabIndex={0} ref={surface} aria-label="3D scene. Drag to look around, click the floor or use W A S D to walk."/>
  <header className="ns-brand"><strong>REALITY RECONSTRUCTED</strong>
   {!offline&&<a href="models.html">← Library</a>}
   <input hidden type="file" accept=".ply" ref={fileRef} onChange={e=>{const f=e.target.files[0];e.target.value='';if(f)openFile(f)}}/>
   <button className="ns-live-open" disabled={loading} onClick={()=>fileRef.current.click()}>Import models</button>
   {pack&&<select aria-label="Powai space" value={id} style={{pointerEvents:'auto'}} onChange={e=>{
    const next=e.target.value
    if(offline)location.hash=next
    else history.pushState(null,'','?textured=1&model='+next)
    choose(next)
   }}>{Object.entries(rooms).filter(([,v])=>pack.assets[v.file]).map(([k,v])=><option key={k} value={k}>Powai · {v.title}</option>)}</select>}
   {pack&&<select className="ns-places" aria-label="Locations" disabled={!stats} value="" onChange={e=>actions.current.jump(e.target.value)}>
    <option disabled value="">Locations</option>{Object.keys(room.views).map(n=><option key={n}>{n}</option>)}
   </select>}
  </header>
  {!pack&&!loading&&!error&&<div className="ns-center"><div className="ns-empty"><h1>Explore Powai</h1><p>Open a Terra Space PLY file from this laptop.</p><button className="ns-primary" onClick={()=>fileRef.current.click()}>Choose PLY file</button></div></div>}
  {error?<div role="alert" className="ns-error">{error}</div>:(loading||pack&&!stats)&&<LoadingScreen stage={'Opening '+room.title} progress={35}/>}
  {panel&&stats&&<aside className="ns-panel"><h2>{room.title}</h2><p>26 mm · {stats.count} meshes · {stats.triangles.toLocaleString()} triangles</p><p>Estimated dimensions from footage. Drag to look, click the floor or use WASD to move. O toggles inspection. R resets the camera.</p></aside>}
  <ViewerToolbar ready={!!stats} viewOnly mode={mode} panel={panel} fullscreen={full} onMode={m=>actions.current.switchMode(m)} onReset={()=>actions.current.jump()} onPanel={()=>actions.current.info()} onFullscreen={()=>actions.current.fullscreen?.()}/>
 </div>
}
createRoot(document.getElementById('root')).render(<PowaiViewer/>)

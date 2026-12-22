const poses=__POSES__
function frameCamera(camera,name){
 const [p,t,lens]=poses[name]
 camera.position.set(p[0],p[2],-p[1])
 camera.lookAt(t[0],t[2],-t[1])
 camera.aspect=16/9
 camera.fov=2*Math.atan(18/camera.aspect/lens)*180/Math.PI
 camera.updateProjectionMatrix()
 camera.updateMatrixWorld()
}
function compareFrame(){
 const save=cam.clone(),oldMode=mode,ratio=renderer.getPixelRatio()
 const visibility=objs.map(o=>o.visible),pins=marks.visible,bounds=coll.visible
 try{
  mode='walk';marks.visible=coll.visible=false
  for(const o of objs)o.visible=true
  renderer.setPixelRatio(1);renderer.setSize(800,450,false)
  frameCamera(cam,sel.value.split(' · ')[0])
  relight();reflections();renderer.render(world,cam)
  $('liveFrame').src=el.toDataURL('image/png')
 }finally{
  cam.copy(save);mode=oldMode;marks.visible=pins;coll.visible=bounds
  objs.forEach((o,i)=>o.visible=visibility[i])
  renderer.setPixelRatio(ratio);size()
  relight();reflections();renderer.render(world,cam)
 }
}
$('split').oninput=()=>{
 $('liveFrame').style.clipPath='inset(0 '+(100-$('split').value)+'% 0 0)'
}
$('match').onclick=()=>{
 stillMode=true;$('compare').hidden=false;show(sel.selectedIndex);$('opts').style.display='none'
}

from pathlib import Path
import json,base64,cv2 as cv,numpy as np
d=Path('V3');web=Path('07_Web_Viewer')
s=(web/'template.html').read_text()
s=s.replace('</style>','footer{max-width:96vw;overflow-x:auto}@media(max-width:480px){footer button{font-size:11px;padding:8px 5px}nav{font-size:10px}}</style>').replace('</footer>','<button id="iris">Iris</button><button id="booths">Booths</button><button id="lift">Lifts</button></footer>')
s=s.replace('function look()', (d/'furniture.js').read_text()+(d/'mirrors.js').read_text()+(d/'field.js').read_text().replace('__FIELD__',base64.b64encode(np.stack([np.fromfile(d/i,np.uint8) for i in ['contact.bin','shadow.bin']],axis=1).tobytes()).decode())+'\nfunction look()').replace('if(dirty){renderer','if(dirty){reflections();renderer').replace('go(-4.98,-.43,.82)','go(-4.49,-.38,.44)').replace("function toggle(id", """$('iris').onclick=()=>go(-1.18,-1.14,-2.63)
$('booths').onclick=()=>go(6.78,-.93,-1.69)
$('lift').onclick=()=>go(8.08,-1.99,.012)
function toggle(id""").replace('0,1.52,5.87','-4.49,1.5,-.38').replace('yaw=0;pitch=-.045','yaw=.44;pitch=-.115').replace('-3.8,Math.max(25,20/cam.aspect),6.5','0,Math.max(33,33/cam.aspect),3.34').replace("o.name!=='Return'","(o.name!=='Return'||o.position.y<0)")
s=s.replace('lamps.filter(a=>a[3]<40)','lamps').replace('0xf4e6d9,1.94','0xddd5cb,1.39').replace('for(const [x,y,z] of lights){const l=new PointLight(x<-.7?0xe3f8ff:0xffe9cc,2.22,4.6,1.65);l.position.set(x,z,-y);world.add(l)}',"""const bulbs=Array.from({length:8},()=>{const l=new PointLight();world.add(l);return l})
function relight(){
 const near=lights.map(([x,y,z,w])=>({x,y,z,w,d:Math.hypot(x-cam.position.x,y+cam.position.z)})).sort((a,b)=>a.d-b.d)
 bulbs.forEach((l,i)=>{const {x,y,z,w}=near[i];l.position.set(x,z-.13,-y);l.color.set(x<-2||y<-5?0xe0f5ff:0xffe5c7);l.intensity=mode==='walk'?(w>=46?1.48:2.08):0;l.distance=3.8;l.decay=1.76})
}""").replace('if(dirty){reflections','if(dirty){relight();reflections')
s=s.replace("if(m.name==='steel')","if(m.name==='opal')a.emissive.multiplyScalar(2);if(m.name==='steel')").replace("setMode('walk');requestAnimationFrame(loop)","setMode('walk');requestAnimationFrame(loop)")
refs={};stills={}
for name,t,lift in [('PS9',171,0),('ExitDetail',393,0),('Cylinder',282,0),('Iris',120,0),('Gate',264,0),('South',350,0),('Gallery',3,0),('Lift',0,1),('Booths',378,1),('Entry',294,1),('Steel',120,1)]:
 src=Path('V2/Lift/frames') if lift else Path('01_Source_Analysis')
 a=cv.imread(str(src/f'{t}.0_640.jpg'));b=cv.imread(str(d/(name+'.jpg')))
 if b is None:continue
 im=np.hstack([a,cv.resize(b,(640,360),interpolation=cv.INTER_AREA)])
 cv.imwrite(str(d/('Lift' if lift else 'Office')/'comparisons'/(name+'.jpg')),im)
 stills[name+' · '+str(t)]=base64.b64encode((d/(name+'.jpg')).read_bytes()).decode()
 refs[name+' · '+str(t)]=base64.b64encode(cv.imencode('.jpg',im)[1]).decode()
s=s.replace('POWAI &nbsp; / &nbsp; PS-9','POWAI &nbsp; / &nbsp; V3').replace('<div id="opts">','<div id="opts">'+(d/'ui.inc').read_text()).replace('</style>',"""
#opts{width:198px;max-height:74vh;overflow:auto;padding:11px}
#opts label{font-size:12px;color:#cce8e6;display:block;padding:5px 6px}output{float:right}input[type=range]{width:100%;accent-color:#abe2d7}
#compare{top:50%;transform:translate(-50%,-50%);max-height:92vh;overflow:auto}
#compare img{max-height:68vh;object-fit:contain}
</style>""")
s=s.replace('Video &nbsp; / &nbsp; Mesh','<span id="caption">Video / Cycles</span>').replace('let times=', 'let stillMode=false;const stills='+json.dumps(stills)+';let times=').replace("function show(i){","function show(i){$('caption').textContent=stillMode?'Blender Cycles · Rendered still':'Video / Cycles · Approximate angle';").replace('+refs[sel.value]','+(stillMode?stills:refs)[sel.value]').replace("$('refs').onclick=()=>{","$('refs').onclick=()=>{stillMode=false;").replace('onkeydown=e=>',(d/'ui.js').read_text()+'onkeydown=e=>')
s=s.replace('0xddd5cb,1.39','0xeddbc8,1.65').replace('x<-2||y<-5?0xe0f5ff:0xffe5c7','x>7&&y>1.71?0xfff7ed:w>=46?0xfff1de:0xffdfbb').replace('length:8','length:12').replace('1.48:2.08','1.76:2.56').replace('l.distance=3.8','l.distance=4.25')
import ast
views=ast.literal_eval(next(line.strip()[6:] for line in (d/'isolated.py').read_text().splitlines() if line.strip().startswith('views=')))
poses={name:[pos,target,lens] for name,pos,target,lens in views}
assert set(poses)=={key.split(' · ')[0] for key in refs}
rgb=np.load(d/'bounce.npy')
assert rgb.shape==(16,128,128,3) and np.isfinite(rgb).all()
rgba=np.full((*rgb.shape[:3],4),255,np.uint8)
rgba[...,:3]=np.rint(255*np.sqrt(np.clip(rgb/.08,0,1)))
s=s.replace('__BOUNCE__',base64.b64encode(rgba.tobytes()).decode())
s=s.replace('</style>',"""
#matchFrame{position:relative;margin:10px auto;width:min(100%,800px,100vh)}
#matchFrame img{width:100%;height:auto;margin:0;display:block}
#matchFrame #liveFrame{position:absolute;inset:0;clip-path:inset(0 50% 0 0)}
#split{width:min(95%,800px);accent-color:#abe2d7}
#compare [hidden]{display:none!important}
</style>""").replace('<img id="pair"', '<div id="matchFrame"><img id="pair"').replace('<button id="prev">','<img id="liveFrame" alt="WebGL"></div><input id="split" aria-label="WebGL share of image" type="range" value="50"><br><button id="prev">')
s=s.replace('function show(i){', (d/'match.js').read_text().replace('__POSES__',json.dumps(poses))+'function show(i){').replace('Blender Cycles · Rendered still','WebGL on left · Cycles on right').replace('+(stillMode?stills:refs)[sel.value]}',"""+(stillMode?stills:refs)[sel.value]
 $('liveFrame').hidden=$('split').hidden=!stillMode
 if(stillMode)compareFrame()
}""")
s=s.replace('0xeddbc8,1.65','0xeddbc8,1.48')
s=s.replace('__THREE__'  ,(web/'three.module.js').read_text().split('export {')[0]).replace('__ORBIT__',(web/'OrbitControls.js').read_text().split("from 'three';")[1].split('export {')[0]).replace('__NAV__',(d/'navigation.json').read_text()).replace('__LIGHTS__',(d/'lights.json').read_text()).replace('__GLB__',base64.b64encode((d/'walkthrough.glb').read_bytes()).decode()).replace('__REFS__',json.dumps(refs))
(d/'Powai.html').write_text(s)
test=Path('06_Validation/test.mjs').read_text().replace('07_Web_Viewer/','V3/').replace('06_Validation/','V3/').replace('808','1746').replace('times.length,29','times.length,11').replace("keys.w=true","$('reset').onclick();keys.w=true").replace("'back','reset'","'back','reset','lift','booths','iris'").replace('setSize(){},render(){}','setSize(){},getPixelRatio(){return 1},getDrawingBufferSize(v){v.set(1280,720)},setRenderTarget(){},render(){}')
test=test.replace("assert.equal(objs.length,1746)", """assert.equal(objs.length,1746)
assert.equal(fieldTex.image.data.length,4194304)
assert.equal(bounceTex.image.data.length,1048576)
assert(bounceTex.image.data.some((v,i)=>i%4!==3&&v>10))
for(const [name,[p,t,lens]] of Object.entries(poses)){
 const c=cam.clone();frameCamera(c,name)
 const target=new Vector3(t[0],t[2],-t[1]).project(c)
 assert(Math.hypot(target.x,target.y)<1e-6)
 assert(Math.abs(c.projectionMatrix.elements[0]-lens/18)<1e-6)
}
assert(!objs.some(o=>o.material.name==='glass'))
assert(objs.filter(o=>o.material.name==='mist').length>=40)
for(const o of objs){
 let shader={vertexShader:ShaderLib.standard.vertexShader,fragmentShader:ShaderLib.standard.fragmentShader,uniforms:{}}
 o.material.onBeforeCompile(shader)
 if(o.material.name==='mist')assert(shader.fragmentShader.includes('behindTex'))
 if(o.material.name==='sand')assert(shader.fragmentShader.includes('proximityField'))
}
$('frost').oninput({target:{value:140}});assert.equal(frost.value,1.4)
$('ev').oninput({target:{value:1}});assert.equal(renderer.toneMappingExposure,2.56)
$('cylinder').onclick();assert(legal(cam.position.x,cam.position.z))
$('detail').onclick();assert(legal(cam.position.x,cam.position.z))
assert.equal(Object.keys(stills).length,11)
assert.equal(objs.filter(o=>o.geometry===keyRow).length,30)
assert(cushions.size>=4)
el.toDataURL=()=>'mock'
for(const view of times){
 sel.value=view
 const pos=cam.position.clone(),rot=cam.quaternion.clone(),fov=cam.fov
 $('match').onclick()
 assert.equal($('liveFrame').src,'mock')
 assert(cam.position.equals(pos)&&cam.quaternion.equals(rot)&&cam.fov===fov)
 $('closeRef').onclick()
}
$('split').value=25;$('split').oninput()
assert.equal($('liveFrame').style.clipPath,'inset(0 75% 0 0)')
""")
(d/'test.mjs').write_text(test)

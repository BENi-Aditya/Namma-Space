const grainBytes=new Uint8Array(512*512*4)
let seed=107
function randomUnit(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
for(let j=0;j<512;j++)for(let i=0;i<512;i++){
 const offset=4*(j*512+i)
 grainBytes[offset]=255*randomUnit();grainBytes[offset+1]=255*randomUnit()
 grainBytes[offset+2]=128+38*Math.sin(i*.0245437+Math.cos(j*.0613592))+31*Math.cos(j*.0368155+Math.sin(i*.0859029))+48*(randomUnit()-.5);grainBytes[offset+3]=255
}
const grainTex=new DataTexture(grainBytes,512,512,RGBAFormat)
grainTex.wrapS=grainTex.wrapT=RepeatWrapping;grainTex.minFilter=LinearMipmapLinearFilter;grainTex.magFilter=LinearFilter;grainTex.generateMipmaps=true;grainTex.needsUpdate=true
const transmitted=new WebGLRenderTarget(960,540,{generateMipmaps:true,minFilter:LinearMipmapLinearFilter})
const frost={value:1.0},canRefract={value:0}
renderer.toneMapping=AgXToneMapping;renderer.toneMappingExposure=1.28
// Mirror the view across the two nearest visible partitions. Skip secondary bounces.
const planes=new Map(),reflectors=[],screenSize=new Vector2(),eye=new PerspectiveCamera()
const passes=[0,1].map(()=>new WebGLRenderTarget(640,368,{generateMipmaps:true,minFilter:LinearMipmapLinearFilter}))
for(const o of objs){
 const name=o.material.name
 if(!['glass','mist','metal'].includes(name))continue
 const normal=new Vector3(0,1,0).applyQuaternion(o.quaternion),axis=Math.abs(normal.x)>.9?'x':'z'
 const pos=o.position[axis],id=axis+pos.toFixed(2)
 if(!planes.has(id))planes.set(id,{axis,pos,objects:[],shaders:new Map()})
 const plane=planes.get(id)
 plane.objects.push(o);reflectors.push(o)
 if(!plane.shaders.has(name)){
  const m=o.material.clone(),mirror={value:null},active={value:0},kind=name==='glass'?0:name==='mist'?1:2
  m.userData.map=m.map;m.side=FrontSide;m.transparent=kind!==2;m.depthWrite=kind===2;m.opacity=kind===2?1:.73;m.metalness=kind===2?.37:0;m.forceSinglePass=true
  m.onBeforeCompile=s=>{
   Object.assign(s.uniforms,{reflectionTex:mirror,screenRes:{value:screenSize},useMirror:active,surfaceType:{value:kind},behindTex:{value:transmitted.texture},frostAmount:frost,glassGrain:{value:grainTex},canRefract})
   s.vertexShader='varying vec3 panePoint;\n'+s.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\npanePoint=(modelMatrix*vec4(transformed,1.)).xyz;')
   s.fragmentShader='varying vec3 panePoint;uniform sampler2D reflectionTex,behindTex,glassGrain;uniform vec2 screenRes;uniform float useMirror,surfaceType,frostAmount,canRefract;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
    vec2 screenUV=gl_FragCoord.xy/max(screenRes,vec2(1.));
    float grazing=pow(1.-clamp(abs(dot(normalize(vViewPosition),normal)),0.,1.),5.);
    vec2 glassUV=vec2(panePoint.x+panePoint.z,panePoint.y);
    vec3 fleck=texture2D(glassGrain,glassUV*1.65).rgb-.5;
    float patchiness=texture2D(glassGrain,glassUV*.082).b-.5;
    vec3 bounce=vec3(.44,.425,.39);
    if(useMirror>.5)bounce=textureLod(reflectionTex,vec2(1.-screenUV.x,screenUV.y)+fleck.xy*.0019,surfaceType>1.5?5.6:1.85).rgb;
    if(surfaceType<1.5 && canRefract>.5){
      vec2 px=1./vec2(textureSize(behindTex,0));
      float f=frostAmount;
      float lod=clamp(3.86+log2(f)+patchiness*.48-.49*log2(max(.42,length(vViewPosition))),1.3,5.25);
      vec2 spread=px*exp2(lod)*.82;
      vec2 q=screenUV+fleck.rg*spread*.43;
      vec3 room=textureLod(behindTex,q,lod).rgb*.32;
      room+=.17*(textureLod(behindTex,q+spread*vec2(.81,.41),lod).rgb+textureLod(behindTex,q-spread*vec2(.81,.41),lod).rgb+textureLod(behindTex,q+spread*vec2(-.41,.81),lod).rgb+textureLod(behindTex,q-spread*vec2(-.41,.81),lod).rgb);
      vec3 scattered=mix(room*vec3(.84,.949,.975),outgoingLight*.56+vec3(.15,.20,.21),clamp(.26*f,.13,.51));
      outgoingLight=mix(scattered,bounce,.085+.59*grazing)+fleck.b*.033+fleck.r*.028;
      diffuseColor.a=1.;
    }else if(surfaceType>1.5){
      vec3 brush=texture2D(glassGrain,glassUV*vec2(.27,5.)).rgb-.5;
      outgoingLight=mix(outgoingLight,bounce*vec3(.86,.84,.78),useMirror*.105)+.032*brush.r+.016*patchiness;
    }
    #include <opaque_fragment>`)
  }
  plane.shaders.set(name,{m,mirror,active});materials.push(m)
 }
 o.material=plane.shaders.get(name).m
}
const clipPlane=new Plane(new Vector3(0,1,0),500)
function reflections(){
 if(!renderer.setRenderTarget)return
 renderer.getDrawingBufferSize(screenSize)
 const dir=cam.getWorldDirection(new Vector3()),candidates=[]
 for(const p of planes.values()){
  for(const s of p.shaders.values()){s.active.value=0;s.mirror.value=null}
  if(mode!=='walk')continue
  p.score=Infinity
  for(const o of p.objects){
   const delta=o.position.clone().sub(cam.position),len=delta.length(),front=delta.dot(dir)
   if(front>-.48&&len<8)p.score=Math.min(p.score,len-.42*front)
  }
  if(isFinite(p.score))candidates.push(p)
 }
 canRefract.value=0
 if(mode!=='walk')return
 const selected=candidates.sort((a,b)=>a.score-b.score).slice(0,2)
 const cm=marks.visible,cc=coll.visible;marks.visible=coll.visible=false
 for(const o of reflectors)o.visible=false
 const film=objs.filter(o=>o.material.name==='etch')
 for(const o of film)o.visible=false
 const aspect=cam.aspect
 const tw=Math.round(Math.min(screenSize.x,1100)),th=Math.round(Math.min(1100,tw/aspect))
 transmitted.setSize(tw,th)
 renderer.setRenderTarget(transmitted);renderer.render(world,cam)
 for(const o of film)o.visible=true
 canRefract.value=1
 renderer.clippingPlanes=[clipPlane]
 selected.forEach(({axis,pos},i)=>{
  eye.copy(cam);eye.position[axis]=2*pos-cam.position[axis]
  const reflected=dir.clone();reflected[axis]*=-1
  eye.lookAt(eye.position.clone().add(reflected))
  const sign=Math.sign(cam.position[axis]-pos)
  clipPlane.normal.set(0,0,0);clipPlane.normal[axis]=sign;clipPlane.constant=-sign*pos-.025
  renderer.setRenderTarget(passes[i]);renderer.render(world,eye)
 })
 renderer.setRenderTarget(null);clipPlane.normal.set(0,1,0);clipPlane.constant=500
 for(const o of reflectors)o.visible=true
 selected.forEach((p,i)=>{for(const s of p.shaders.values()){s.active.value=1;s.mirror.value=passes[i].texture}})
 marks.visible=cm;coll.visible=cc
}

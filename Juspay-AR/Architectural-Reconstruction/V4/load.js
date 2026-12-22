// The V3 exporter writes unindexed triangles, embedded textures and rigid transforms.
import * as THREE from 'three'
export async function loadPowai(path,world,cam,renderer,pack){
 const {Color,DoubleSide,FrontSide,Vector2,Vector3,Plane,PerspectiveCamera,WebGLRenderTarget,
 DataTexture,Data3DTexture,LinearFilter,LinearMipmapLinearFilter,RGBAFormat,RGFormat,
 RepeatWrapping,AgXToneMapping,BoxGeometry,BufferGeometry,Float32BufferAttribute,
 Mesh,MeshStandardMaterial,BufferAttribute,TextureLoader,SRGBColorSpace,MirroredRepeatWrapping}=THREE
 const response=path instanceof Blob?new Response(path):await fetch(path)
 if(!response.ok)throw Error('GLB HTTP '+response.status)
 const data=new Uint8Array(await response.arrayBuffer()),dview=new DataView(data.buffer)
 if(dview.getUint32(0,true)!==0x46546c67)throw Error('Expected a binary glTF file.')
 const len=dview.getUint32(12,true),gltf=JSON.parse(new TextDecoder().decode(data.subarray(20,20+len))),offset=28+len
 if(gltf.asset.generator!=='Powai local architectural study')throw Error('Unsupported GLB layout')
 const root=new THREE.Group(),marks=new THREE.Group(),coll=new THREE.Group()
 const mode='walk',lights=pack.settings.lights
 const getView=i=>{const b=gltf.bufferViews[i];return data.subarray(offset+b.byteOffset,offset+b.byteOffset+b.byteLength)}
 const maps=await Promise.all(gltf.images.map(async im=>{
  const url=URL.createObjectURL(new Blob([getView(im.bufferView)],{type:im.mimeType}))
  try{
   const tex=await new TextureLoader().loadAsync(url)
   tex.flipY=false;tex.wrapS=tex.wrapT=MirroredRepeatWrapping
   tex.colorSpace=SRGBColorSpace;tex.anisotropy=4
   return tex
  }finally{URL.revokeObjectURL(url)}
 }))
 let materials=gltf.materials.map(m=>{let p=m.pbrMetallicRoughness,c=p.baseColorFactor,transparent=m.alphaMode==='BLEND',map=maps[p.baseColorTexture?.index]||null
let a=new MeshStandardMaterial({color:new Color(...c.slice(0,3)),map,metalness:p.metallicFactor,roughness:p.roughnessFactor,side:DoubleSide,transparent,opacity:c[3],depthWrite:!transparent,emissive:new Color(...(m.emissiveFactor||[0,0,0]))})
a.name=m.name;a.userData.map=map;if(m.name==='Juspay'){a.alphaTest=.39;a.transparent=false;a.depthWrite=true}
if(m.name==='opal')a.emissive.multiplyScalar(2);if(m.name==='steel'){a.metalness=.39}
return a})
function attrib(i,n){let v=getView(gltf.accessors[i].bufferView);return new BufferAttribute(new Float32Array(v.buffer,v.byteOffset,v.length/4),n)}
const geo=gltf.meshes.map(m=>{let a=m.primitives[0].attributes;return new BufferGeometry().setAttribute('position',attrib(a.POSITION,3)).setAttribute('normal',attrib(a.NORMAL,3)).setAttribute('uv',attrib(a.TEXCOORD_0,2))})
const objs=[]
for(let n of gltf.nodes){if(n.mesh===undefined)continue
let m=materials[gltf.meshes[n.mesh].primitives[0].material],o=new Mesh(geo[n.mesh],m);o.name=n.name;o.position.fromArray(n.translation);o.quaternion.fromArray(n.rotation);if(m.transparent)o.renderOrder=m.name==='glass'?1:2;root.add(o);objs.push(o)}

 // Reuse existing local bounds, materials and transforms. Local Z is up.
function upholstery(size, radius, back, task) {
 const geo=new BoxGeometry(size.x,size.y,size.z,32,16,16)
 const p=geo.attributes.position,n=geo.attributes.normal
 const core=size.clone().multiplyScalar(.5).addScalar(-radius)
 const lower=core.clone().negate(),v=new Vector3(),q=new Vector3(),dir=new Vector3()
 for(let i=0;i<p.count;i++){
  v.fromBufferAttribute(p,i)
  q.copy(v)
  q.clamp(lower,core)
  dir.subVectors(v,q).normalize()
  v.copy(q).addScaledVector(dir,radius)
  const x=2*v.x/size.x,b=2*(back?v.z:v.y)/(back?size.z:size.y)
  const crown=(1-x*x)*(1-b*b)
  const rise=task?.007:.014
  v.addScaledVector(dir,rise*crown)
  dir.x+=4*rise*x*(1-b*b)/size.x
  dir[back?'z':'y']+=4*rise*b*(1-x*x)/(back?size.z:size.y)
  if(task)v.x*=1-.08*(b+1)*.5
  dir.normalize()
  p.setXYZ(i,v.x,v.y,v.z);n.setXYZ(i,dir.x,dir.y,dir.z)
 }
 return geo
}
const keyRow=new BufferGeometry()
const cap=new BoxGeometry(.019,.018,.008).toNonIndexed()
for(const name of ['position','normal','uv']){
 const a=cap.attributes[name],values=[]
 for(let i=0;i<16;i++){
  const copy=a.clone()
  if(name==='position')for(let j=0;j<a.count;j++){
   copy.setX(j,a.getX(j)*(a.getZ(j)>0?.91:1)+(i-7.5)*.0215)
  }
  values.push(...copy.array)
 }
 keyRow.setAttribute(name,new Float32BufferAttribute(values,a.itemSize))
}
const cushions=new Map()
for(const o of objs){
 if(o.name==='Keys'){o.geometry=keyRow;continue}
 if(!['Padded back','Task seat','Seat cushion','Back pillow','Cushion'].includes(o.name))continue
 o.geometry.computeBoundingBox()
 const dims=o.geometry.boundingBox.getSize(new Vector3())
 const key=o.name+dims.toArray().join(',')
 if(!cushions.has(key)){
  const radius=.43*Math.min(dims.x,dims.y,dims.z)
  cushions.set(key,upholstery(dims,radius,/back/i.test(o.name),o.name==='Task seat'))
 }
 o.geometry=cushions.get(key)
}

 const old=[renderer.toneMapping,renderer.toneMappingExposure,renderer.clippingPlanes]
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

 // Offline light visibility and ambient contact, packed in the same trilinear grid.
const fieldTex=new Data3DTexture(pack.fields.subarray(0,4194304),256,256,32)
fieldTex.format=RGFormat;fieldTex.minFilter=fieldTex.magFilter=LinearFilter;fieldTex.unpackAlignment=1;fieldTex.needsUpdate=true
const bounceTex=new Data3DTexture(pack.fields.subarray(4194304,5242880),128,128,16)
bounceTex.format=RGBAFormat
bounceTex.minFilter=bounceTex.magFilter=LinearFilter
bounceTex.needsUpdate=true
const paint=new Set(['sand','chalk','ivory','trim','enamel','black','graphite','paper','rubber'])
const woven=new Set(['Carpet','Cross','taupe','linen','Jacquard','meshcloth','canvas','webbing'])
const timber=new Set(['Veneer','walnut','honey','Oak','wood','larch'])
const brushed=new Set(['steel','satin','chrome','brass'])
for(const mat of materials){
 const name=mat.name
 if(['glass','mist','etch','opal','Juspay','tube','metal','aqua','led'].includes(name))continue
 const k=paint.has(name)?1:woven.has(name)?2:timber.has(name)?3:brushed.has(name)?4:5
 if(k===4){mat.metalness=.63;mat.roughness=.29}
 if(name==='lcd'){mat.roughness=.14;mat.metalness=.32}
 mat.onBeforeCompile=shader=>{
  shader.uniforms.proximityField={value:fieldTex}
  shader.uniforms.diffuseBounce={value:bounceTex}
  shader.uniforms.finishClass={value:k}
  shader.uniforms.grainTex={value:grainTex}
  shader.vertexShader='varying vec3 roomPosition;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nroomPosition=(modelMatrix*vec4(transformed,1.)).xyz;')
  shader.fragmentShader='varying vec3 roomPosition;uniform highp sampler3D proximityField,diffuseBounce;uniform sampler2D grainTex;uniform float finishClass;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
   #include <roughnessmap_fragment>
   vec3 surfaceN = inverseTransformDirection(normalize(vNormal),viewMatrix);
   vec3 absN=abs(surfaceN);
   vec2 localP=absN.y>max(absN.x,absN.z)?roomPosition.xz:absN.x>absN.z?roomPosition.zy:roomPosition.xy;
   vec2 fq=vec2(1.4);
   if(finishClass==2.)fq=vec2(1.8);
   if(finishClass==3.)fq=vec2(.29,2.85);
   if(finishClass==4.)fq=vec2(.24,4.3);
   if(finishClass==5.)fq=vec2(.8);
   vec3 grain=texture2D(grainTex,localP*fq).rgb-.5;
   float drift=texture2D(grainTex,localP*.107).b-.5;
   float grainAmp=finishClass==2.?.38:finishClass==4.?.25:finishClass==5.?.12:.21;
   diffuseColor.rgb*=1.+grainAmp*(grain.r+grain.b*.5)+drift*.095;
   if(finishClass==2.){
     vec2 weave=localP*vec2(235.,310.);
     vec2 fade=1.-smoothstep(vec2(.18),vec2(.5),fwidth(weave));
     vec2 yarn=cos(6.2831853*weave)*fade;
     diffuseColor.rgb*=1.+.065*(yarn.x+yarn.y);
     grain.rg+=.24*yarn;
   }
   roughnessFactor=clamp(roughnessFactor+grain.g*.19+drift*.16,.08,1.);
  `).replace('#include <normal_fragment_maps>',`
   #include <normal_fragment_maps>
   vec3 dpX=dFdx(vViewPosition),dpY=dFdy(vViewPosition);
   normal=normalize(normal+(grain.r*normalize(dpX+vec3(1e-8))+grain.g*normalize(dpY+vec3(1e-8)))*(finishClass==4.?.088:.124));
  `).replace('#include <opaque_fragment>',`
   vec3 roomN=inverseTransformDirection(normal,viewMatrix);
   vec3 lookupPoint=(roomPosition+.115*roomN).xzy;
   vec3 fieldUV=(lookupPoint+vec3(13.,9.,0.))/vec3(25.6,25.6,3.2);
   vec2 litField=texture(proximityField,fieldUV).rg;
   vec3 indirectRGB=texture(diffuseBounce,fieldUV).rgb;
   indirectRGB=indirectRGB*indirectRGB*.62;
   vec3 directTerm=reflectedLight.directDiffuse+reflectedLight.directSpecular;
   outgoingLight=max(vec3(0.),(outgoingLight-directTerm)*litField.r+directTerm*litField.g);
   outgoingLight+=diffuseColor.rgb*(vec3(.035,.030,.025)+indirectRGB)*litField.r*(1.-metalnessFactor);
   #include <opaque_fragment>`)
 }
}

 const bulbs=Array.from({length:10},()=>new THREE.PointLight(0xffe7cc,2,4.25,1.76))
 root.add(...bulbs,new THREE.HemisphereLight(0xfff8ec,0xeddbc8,1.48))
 let last=''
 return {root,vertices:objs.reduce((n,o)=>n+(o.geometry.index?.count??o.geometry.attributes.position.count),0),
 update(){
  const key=[...cam.position.toArray(),...cam.quaternion.toArray(),cam.fov,cam.aspect,renderer.domElement.width,renderer.domElement.height].join(',')
  if(key===last)return
  last=key
  const near=lights.map(([x,y,z,w])=>({x,y,z,w,d:Math.hypot(x-cam.position.x,y+cam.position.z)})).sort((a,b)=>a.d-b.d)
  bulbs.forEach((l,i)=>{const {x,y,z,w}=near[i];l.position.set(x,z-.13,-y);l.color.set(x>7&&y>1.71?0xfff7ed:w>=46?0xfff1de:0xffdfbb);l.intensity=w>=46?1.76:2.56})
  reflections()
 },
 dispose(){
  for(const resource of new Set([...maps,...materials,...geo,...objs.map(o=>o.geometry),grainTex,fieldTex,bounceTex,transmitted,...passes]))resource.dispose()
  ;[renderer.toneMapping,renderer.toneMappingExposure,renderer.clippingPlanes]=old
 }}
}

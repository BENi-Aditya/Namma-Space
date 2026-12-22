// The V3 exporter writes unindexed triangles, embedded textures and rigid transforms.
import * as THREE from 'three'
export async function loadPowai(path,world,cam,renderer){
 const {Color,DoubleSide,FrontSide,Vector2,Vector3,Plane,PerspectiveCamera,WebGLRenderTarget,
 DataTexture,Data3DTexture,LinearFilter,LinearMipmapLinearFilter,RGBAFormat,RGFormat,
 RepeatWrapping,AgXToneMapping,BoxGeometry,BufferGeometry,Float32BufferAttribute,
 Mesh,MeshStandardMaterial,BufferAttribute,TextureLoader,SRGBColorSpace,MirroredRepeatWrapping}=THREE
 const response=await fetch(path)
 if(!response.ok)throw Error('GLB HTTP '+response.status)
 const data=new Uint8Array(await response.arrayBuffer()),dview=new DataView(data.buffer)
 if(dview.getUint32(0,true)!==0x46546c67)throw Error('Expected a binary glTF file.')
 const len=dview.getUint32(12,true),gltf=JSON.parse(new TextDecoder().decode(data.subarray(20,20+len))),offset=28+len
 if(gltf.asset.generator!=='Powai local architectural study')throw Error('Unsupported GLB layout')
 const root=new THREE.Group(),marks=new THREE.Group(),coll=new THREE.Group()
 const mode='walk',lights=__LIGHTS__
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
 __GEOMETRY__
 __FURNITURE__
 const old=[renderer.toneMapping,renderer.toneMappingExposure,renderer.clippingPlanes]
 __REFLECTIONS__
 __FIELDS__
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

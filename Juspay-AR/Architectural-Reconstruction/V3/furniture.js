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

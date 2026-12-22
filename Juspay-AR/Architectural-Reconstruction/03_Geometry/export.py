import json,numpy as np,trimesh as tr,io,os,struct,math
from PIL import Image
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation
from pathlib import Path
code=Path('03_Geometry/build.py').read_text()
exec(next(x for x in code.splitlines() if x.startswith('colors=')))
P=json.load(open('02_Floor_Plan/layout.json'))
exec(code[code.index('walls=['):code.index('for x,y,u,v in walls:')])
P.update(bounds=walls,restricted=[],scale=1)
json.dump(P,open('08_Navigation_Data/navigation.json','w'),indent=2)
def box(n,x,y,z,w,d,h):return dict(name=n,group='Spatial',center=[x,y,z],size=[w,d,h],material='blue',shape='box',yaw=0,edge=0)
nav=[box('Walkable',(x+u)/2,(y+v)/2,-.01,u-x,v-y,.02) for x,y,u,v in P['areas'].values()]
bound=[box('Wall boundary',(x+u)/2,(y+v)/2,1.3,max(abs(x-u),.04),max(abs(y-v),.04),2.6) for x,y,u,v in walls]
S=json.load(open('01_Source_Analysis/inventory.json'))
def save(name,items,small=False):
 D=dict(asset=dict(version='2.0',generator='Powai local architectural study'),scene=0,scenes=[dict(nodes=[])],nodes=[],meshes=[],materials=[],bufferViews=[],accessors=[],textures=[],images=[])
 buf=bytearray();mats={};cache={};groups={}
 def view(a):
  k=len(D['bufferViews']);D['bufferViews'].append(dict(buffer=0,byteOffset=len(buf),byteLength=len(a)));buf.extend(a);buf.extend(bytes(-len(buf)%4));return k
 def acc(a):
  a=np.ascontiguousarray(a,dtype='<f4');k=len(D['accessors']);D['accessors'].append(dict(bufferView=view(a.tobytes()),componentType=5126,count=len(a),type='VEC'+str(a.shape[1]),min=a.min(0).tolist(),max=a.max(0).tolist()));return k
 def mat(m):
  if m in mats:return mats[m]
  clr=[round((i/255)**2.2,5) for i in bytes.fromhex(colors.get(m,'ffffff'))];alpha=dict(glass=.11,mist=.81,etch=.46).get(m,1)
  p=dict(baseColorFactor=clr+[alpha],metallicFactor=.73 if m=='steel' else 0,roughnessFactor=dict(steel=.23,black=.32,glass=.09,mist=.45,Carpet=.98,Cross=.98).get(m,.76))
  a=dict(name=m,pbrMetallicRoughness=p,doubleSided=True)
  if alpha<1 or m=='Juspay':a['alphaMode']='BLEND'
  if m in ['opal','aqua']:a['emissiveFactor']=clr
  if m not in colors:
   ext='png' if m=='Juspay' else 'jpg';raw=Path('04_Textures/'+m+'.'+ext).read_bytes()
   if small and ext=='jpg':
    im=Image.open(io.BytesIO(raw));im.thumbnail((896,896));f=io.BytesIO();im.save(f,'JPEG',quality=87);raw=f.getvalue()
   j=len(D['images']);D['images'].append(dict(bufferView=view(raw),mimeType='image/png' if ext=='png' else 'image/jpeg'));D['textures'].append(dict(source=j));p['baseColorTexture']=dict(index=j)
  mats[m]=len(D['materials']);D['materials'].append(a);return mats[m]
 for i in items:
  s=i['shape'];m=i['material'];g=i['group'];w,d,h=i['size'];r=min(i['edge'],min(w,d,h)*.36)
  key=(s,m,w,d,h,r)
  if key not in cache:
   if s=='box':
    if r and (not small or r>=.003):
     v=tr.creation.box([w-2*r,d-2*r,h-2*r]).vertices
     pts=np.vstack([v+off*r for off in np.vstack([np.eye(3),-np.eye(3)])])
     hull=ConvexHull(pts);faces=pts[hull.simplices];bad=(np.cross(faces[:,1]-faces[:,0],faces[:,2]-faces[:,0])*hull.equations[:,:3]).sum(1)<0;faces[bad]=faces[bad,::-1]
     xyz=faces.reshape(-1,3);N=np.repeat(hull.equations[:,:3],3,0)
    else:
     mesh=tr.creation.box([w,d,h]);xyz=mesh.triangles.reshape(-1,3);N=np.repeat(mesh.face_normals,3,0)
   else:
    mesh=tr.creation.icosphere(subdivisions=2 if small else 3,radius=.5) if s=='sphere' else tr.creation.cylinder(.5,1,sections=12 if small else 24)
    mesh.apply_scale([w,d,h]);xyz=mesh.triangles.reshape(-1,3);N=np.repeat(mesh.face_normals,3,0)
    if s=='sphere':N=mesh.vertex_normals[mesh.faces].reshape(-1,3)
   x,y,z=xyz.T;u=np.where(abs(N[:,0])>.8,y/d,x/w);v=np.where(abs(N[:,2])>.8,y/d,z/h)
   if m=='Carpet':u,v=x/1.26,y/1.16
   if m=='Cross':u,v=y/1.42,x/1.9
   if m=='Oak':u,v=x/.96,z/1.36
   uv=np.column_stack([u+.5,.5-v])
   if m in ['Carpet','Cross']:uv=1-abs(uv%2-1)
   if m in ['Carpet','Cross']:
    uv=np.column_stack([u+.5,.5-v])
   cache[key]=len(D['meshes']);D['meshes'].append(dict(name=i['name'],primitives=[dict(attributes=dict(POSITION=acc(xyz),NORMAL=acc(N),TEXCOORD_0=acc(uv)),material=mat(m))]))
  if g not in groups:
   groups[g]=len(D['nodes']);D['scenes'][0]['nodes'].append(groups[g]);D['nodes'].append(dict(name=g,children=[]))
  rot=Rotation.from_euler('x',-90,degrees=True)*Rotation.from_euler('z',i['yaw'],degrees=True)*Rotation.from_euler('xy',[90 if s=='y' else 0,90 if s=='x' else 0],degrees=True)
  x,y,z=i['center'];D['nodes'][groups[g]]['children'].append(len(D['nodes']));D['nodes'].append(dict(name=i['name'],mesh=cache[key],translation=[x,z,-y],rotation=rot.as_quat().tolist(),extras=dict(seconds=i.get('seconds',[]))))
 D['buffers']=[dict(byteLength=len(buf))]
 if not D['images']:del D['images'],D['textures']
 else:
  D['samplers']=[dict(wrapS=33648,wrapT=33648)]
  for t in D['textures']:t['sampler']=0
 a=json.dumps(D,separators=(',',':')).encode();a+=b' '*(-len(a)%4)
 Path('05_Final_Model/'+name+'.glb').write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(a)+len(buf),len(a),b'JSON')+a+struct.pack('<I4s',len(buf),b'BIN\0')+buf)
 print(name,len(items),len(cache),len(buf))
save('walk',nav);save('boundaries',nav+bound);save('Powai',S);save('walkthrough',S,True)

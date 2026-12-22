"""Build native studio assets from the two V4 textured meshes, without replacing user edits."""
import base64,json,struct,sys
from pathlib import Path
import cv2,numpy as np
from scipy.spatial.transform import Rotation
root=Path(__file__).resolve().parents[2]
app=root/'apps/viewer'
src=root.parent/'Juspay-AR/Architectural-Reconstruction/V4'
sys.path.insert(0,str(root/'scripts'))
import buildings
nav=json.loads((src.parent/'V3/navigation.json').read_text())
manifest=app/'models.json'
data=json.loads(manifest.read_text())
def save(path,obj):
 path.parent.mkdir(parents=True,exist_ok=True)
 path.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n')

def surfaces(name):
 raw=(src/(name+'.glb')).read_bytes()
 size=struct.unpack_from('<I',raw,12)[0]
 g=json.loads(raw[20:20+size])
 def view(i):
  v=g['bufferViews'][i]
  return memoryview(raw)[size+28+v.get('byteOffset',0):][:v['byteLength']]
 def read(i):
  a=g['accessors'][i]
  return np.frombuffer(view(a['bufferView']),'<f4').reshape(a['count'],-1)
 images=[cv2.imdecode(np.frombuffer(view(im['bufferView']),np.uint8),1)[:,:,::-1] for im in g['images']]
 rng=np.random.default_rng(196)
 groups={}
 for node in g['nodes']:
  if 'mesh' not in node: continue
  p=g['meshes'][node['mesh']]['primitives'][0]
  a=p['attributes']
  world=Rotation.from_quat(node['rotation']).apply(read(a['POSITION']))+node['translation']
  plan=world[:,[0,2,1]]*[1,-1,1]
  groups.setdefault(p['material'],[]).append(np.c_[plan,read(a['TEXCOORD_0'])])
 chunks=[]
 for i,parts in groups.items():
  mat=g['materials'][i]; m=mat['pbrMetallicRoughness']
  tri=np.concatenate(parts).reshape(-1,3,5)
  a,b,c=tri.transpose(1,0,2)
  normal=np.cross((b-a)[:,:3],(c-a)[:,:3])
  area=np.linalg.norm(normal,axis=1)*.5
  if area.sum()<1e-9:continue
  glass='KHR_materials_transmission' in mat.get('extensions',{})
  step=.009 if 'baseColorTexture' in m and area.sum()<5 else .031
  if glass:step=.052
  # Stratify over triangle area, then use a low discrepancy sequence on each face.
  n=max(8,int(area.sum()/step**2))
  ids=np.searchsorted(area.cumsum(),(np.arange(n)+.5)*area.sum()/n)
  seq=np.arange(n)[:,None]
  u,v=((seq*[.754877666,.569840291]+rng.random(2))%1).T
  s=np.sqrt(u)[:,None]; t=v[:,None]
  pt=(1-s)*a[ids]+s*((1-t)*b[ids]+t*c[ids])
  rgb=np.broadcast_to(np.array(m['baseColorFactor'][:3])**(1/2.2),(n,3)).copy()
  if 'baseColorTexture' in m:
   im=images[g['textures'][m['baseColorTexture']['index']]['source']]
   x,y=np.int32((1-abs(pt[:,3:]%2-1))*[im.shape[1]-1,im.shape[0]-1]).T
   rgb*=im[y,x]/255
  norm=normal[ids]/(2*area[ids,None])
  norm[norm[:,2]<0]*=-1
  q=np.c_[1+norm[:,2],-norm[:,1],norm[:,0],np.zeros(n)]
  q/=np.linalg.norm(q,axis=1)[:,None]
  rgb*= (.84+.16*abs(norm[:,2:]))
  row=np.empty((n,14),'<f4')
  row[:,:3]=pt[:,:3];row[:,3:6]=(rgb-.5)/.28209479
  row[:,6]=-4 if glass else 5
  row[:,7:10]=np.log([step*.85,step*.85,.002])
  row[:,10:]=q
  chunks.append(row)
 return np.concatenate(chunks)

def generate(m):
 key=m['id']; lift=key=='powai-lifts'
 rows=surfaces('Lifts' if lift else 'Office')
 xyz=rows[:,:3]
 lo,hi=xyz.min(0),xyz.max(0)
 center=(lo+hi)/2
 xyz-=center
 out=app/'models'/key/'splat.ply'
 out.parent.mkdir(exist_ok=True)
 fields='x y z f_dc_0 f_dc_1 f_dc_2 opacity scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3'
 with out.open('wb') as f:
  f.write(('ply\nformat binary_little_endian 1.0\ncomment Vertical Axis: z\nelement vertex %s\n'%len(rows)+''.join('property float '+k+'\n' for k in fields.split())+'end_header\n').encode())
  rows.tofile(f)
 areas=[v for k,v in nav['areas'].items() if (k in ['lifts','booths'])==lift]
 cell=.05
 left,bottom=np.min(areas,0)[:2]-cell
 right,top=np.max(areas,0)[2:]+cell
 y,x=np.mgrid[bottom+cell/2:top:cell,left+cell/2:right:cell]
 walk=np.zeros(x.shape,bool)
 for a,b,c,d in areas:walk|=(x>=a)&(x<c)&(y>=b)&(y<d)
 for a,b,c,d in nav['bounds']:
  if a<c and b<d:walk&=~((x>=a)&(x<c)&(y>=b)&(y<d))
 grid=dict(origin=[left-center[0],bottom-center[1]],rows=len(y),cols=len(x[0]),cellSize=cell,floorZ=-float(center[2]),eyeHeightMin=1.51,eyeHeightMax=1.69,bodyRadius=.21,walkableBits=base64.b64encode(np.packbits(walk)).decode())
 boundary=app/'boundaries'/(key+'.json')
 if not boundary.exists():save(boundary,grid)
 pins={'Lift P1':(8.1,2.81),'Lift P2':(8.1,5.01),'Lift P3':(8.1,7.21),'COWRKS':(8.81,5.01),'Booths':(3.58,.78),'Corridor entrance':(2.65,.76)} if lift else {'Juspay PS-9':(-3.88,.94),'Iris':(-1.25,.44),'Exit door':(.08,.98),'Glazed gate':(1.55,.7),'PS-8':(-9.87,.7),'Main hall':(0,-4.84),'South corridor':(0,-11),'Boxers':(-.24,-2.07),'Fans':(.24,-2.07)}
 pois=[]
 for j,(label,(px,py)) in enumerate(pins.items()):
  assert walk[int((py-bottom)/cell),int((px-left)/cell)]
  pois.append(dict(id=key+'-'+str(j),name=label,position=dict(zip('xyz',([px,py,1.35]-center).tolist())),category='Other',description='',info='',floorId='',hidden=False,thumbnail=None,createdAt='',updatedAt=''))
 path=app/'pois'/(key+'.json')
 if not path.exists():save(path,dict(modelId=key,version=2,frame='model',pois=pois))
 eye=([8.11,1.97,1.55] if lift else [0,-4.04,1.55])-center
 m['powai']=dict(file='Lifts.glb' if lift else 'Office.glb',offset=[float(center[0]),float(center[2]),-float(center[1])])
 m.update(defaultAsset='gaussian',splat=str(out.relative_to(app)),cameraUp=[0,0,1],bounds=(hi-lo).tolist(),splatCount=len(rows),units='estimated metres',boundaryConfig=str(boundary.relative_to(app)))
 m.setdefault('viewState',dict(camera=dict(position=eye.tolist(),target=(eye+[0,1,-.04]).tolist(),quaternion=Rotation.from_euler('x',np.pi/2-.04).as_quat().tolist(),fov=50,near=.01,far=1000,zoom=1)))
 print(key,len(rows),hi-lo,flush=True)
models=[m for m in data['models'] if m['id'] in ('powai-lifts','powai-corridors')]
for m in models:generate(m)
save(manifest,data)
for m in models:
 s=buildings.space(app,m['id'])
 print(s['modelId'],s['width'],s['depth'],s['points'])

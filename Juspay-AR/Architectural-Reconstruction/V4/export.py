from pathlib import Path
import numpy as np,cv2 as cv,struct,json,zlib,hashlib
from scipy.spatial.transform import Rotation
from scipy.ndimage import gaussian_filter
r=Path(__file__).resolve().parent
src=r.parent/'V3'
out=r/'Share'
out.mkdir(exist_ok=True)
rng=np.random.default_rng(196)
def chunk(tag,data):
 data+= (b' ' if tag==b'JSON' else b'\0')*(-len(data)%4)
 return struct.pack('<I',len(data))+tag+data
def glb(name):
 raw=(src/(name+'.glb')).read_bytes()
 size=struct.unpack_from('<I',raw,12)[0]
 g=json.loads(raw[20:20+size]);buf=bytearray(raw[size+28:])
 def view(i):
  b=g['bufferViews'][i];j=b.get('byteOffset',0)
  return bytes(buf[j:j+b['byteLength']])
 def add(data):
  buf.extend(b'\0'*(-len(buf)%4))
  g['bufferViews'].append(dict(buffer=0,byteOffset=len(buf),byteLength=len(data)))
  buf.extend(data);return len(g['bufferViews'])-1
 def read(i):
  a=g['accessors'][i]
  return np.frombuffer(view(a['bufferView']),'<f4').reshape(a['count'],-1)
 def attr(x):
  x=x.astype('<f4')
  g['accessors'].append(dict(bufferView=add(x.tobytes()),componentType=5126,count=len(x),type='VEC'+str(x.shape[1]),min=x.min(0).tolist(),max=x.max(0).tolist()))
  return len(g['accessors'])-1
 # Height samples are in millimetres. Fade to zero at seams.
 tile=name=='Lifts'
 h=rng.normal(size=(256,256))
 height=gaussian_filter(h,2.4 if tile else .65,mode='wrap')
 height=np.clip(height/height.std()/3,-1,1)
 hmap=np.uint8(127.5+127.5*height)
 g['images'].append(dict(bufferView=add(cv.imencode('.png',hmap)[1].tobytes()),mimeType='image/png',name='Relief'))
 g['textures'].append(dict(source=len(g['images'])-1))
 for mesh in g['meshes']:
  p=mesh['primitives'][0];mat=g['materials'][p['material']]
  if not(mesh['name']=='Porcelain' or mat['name']=='Carpet'):continue
  a=p['attributes'];pos,nor,uv=[read(a[k]) for k in ('POSITION','NORMAL','TEXCOORD_0')]
  top=(nor[:,2]>.999)&(pos[:,2]>0)
  if top.sum()!=6:raise ValueError(mesh['name'])
  lo=pos[top].min(0);hi=pos[top].max(0);w,d=(hi-lo)[:2]
  pitch=.045 if tile else .036
  nx,ny=int(w/pitch)+2,int(d/pitch)+2
  x,y=np.meshgrid(np.linspace(0,w,nx),np.linspace(0,d,ny))
  edge=np.minimum.reduce([x,w-x,y,d-y])
  z=cv.resize(height,(nx,ny),interpolation=cv.INTER_CUBIC)*(.00034 if tile else .0018)*np.clip(edge/.055,0,1)
  dy,dx=np.gradient(z,d/(ny-1),w/(nx-1))
  ns=np.stack([-dx,-dy,np.ones_like(x)],-1);ns/=np.linalg.norm(ns,axis=-1,keepdims=True)
  pts=np.stack([x,y,z],-1)+lo
  t=np.linalg.lstsq(np.c_[pos[top,:2],np.ones(6)],uv[top],rcond=None)[0]
  tex=np.dstack((pts[:,:,:2],np.ones_like(x)))@t
  i=np.arange(nx*ny).reshape(ny,nx)[:-1,:-1].ravel()
  ids=(i[:,None]+[0,1,nx+1,0,nx+1,nx]).ravel()
  for k,old,new in [('POSITION',pos,pts),('NORMAL',nor,ns),('TEXCOORD_0',uv,tex)]:
   a[k]=attr(np.vstack([old[~top],new.reshape(-1,old.shape[1])[ids]]))
  p['extras']=dict(displacementBaked=True,heightTexture=len(g['textures'])-1,amplitudeMM=.34 if tile else 1.8)
 g['buffers'][0]['byteLength']=len(buf)
 body=chunk(b'JSON',json.dumps(g,separators=(',',':')).encode())+chunk(b'BIN\0',bytes(buf))
 data=b'glTF'+struct.pack('<II',2,len(body)+12)+body
 (r/(name+'.glb')).write_bytes(data)
 images=[cv.imdecode(np.frombuffer(view(im['bufferView']),np.uint8),1)[:,:,::-1] for im in g['images']]
 vertices=[]
 for node in g['nodes']:
  if 'mesh' not in node:continue
  p=g['meshes'][node['mesh']]['primitives'][0];a=p['attributes']
  rot=Rotation.from_quat(node['rotation'])
  xyz=rot.apply(read(a['POSITION']))+node['translation']
  m=g['materials'][p['material']]['pbrMetallicRoughness']
  c=np.broadcast_to(np.array(m['baseColorFactor'][:3])**(1/2.2)*255,xyz.shape).copy()
  if 'baseColorTexture' in m:
   im=images[g['textures'][m['baseColorTexture']['index']]['source']]
   u,v=np.int32((1-abs(read(a['TEXCOORD_0'])%2-1))*[im.shape[1]-1,im.shape[0]-1]).T
   c*=im[v,u]/255
  v=np.empty(len(xyz),dtype=[('xyz','<3f4'),('rgb','3u1')]);v['xyz']=xyz;v['rgb']=np.clip(c,0,255)
  vertices.append(v)
 return data,np.concatenate(vertices)
def write(name,parts):
 n=sum(len(v) for b,v in parts.values())
 assert n%3==0
 settings=dict(version=4,focalMM=26,volume=.041,bloom=.155,grain=.027,dust=430,lights=json.loads((src/'lights.json').read_text()),rooms={k:len(b) for k,(b,v) in parts.items()})
 meta=json.dumps(settings,separators=(',',':')).encode()
 payload=zlib.compress(struct.pack('<I',len(meta))+meta+b''.join(b for b,v in parts.values())+(r/'fields.bin').read_bytes(),5)
 header=f"""ply
format binary_little_endian 1.0
comment TerraSpace Powai 4
comment Textured GLB and light fields in terra_scene
element vertex {n}
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face {n//3}
property list uchar int vertex_indices
element terra_scene 1
property list uint uchar deflate
end_header
"""
 faces=np.empty(n//3,dtype=[('n','u1'),('ids','<3i4')]);faces['n']=3;faces['ids']=np.arange(n).reshape(-1,3)
 path=out/(name+'.ply')
 with path.open('wb') as f:
  f.write(header.encode())
  for b,v in parts.values():f.write(v.tobytes())
  f.write(faces.tobytes());f.write(struct.pack('<I',len(payload)));f.write(payload)
 print(path.name,n//3,path.stat().st_size)
 return hashlib.sha256(payload).hexdigest()
# Light density in free space, with soft penumbrae from the V3 occlusion bake.
z,v,u=np.indices((32,256,256),dtype='f4')
x=u*.1-12.95;y=8.95-v*.1;z=z*.1+.05
volume=np.zeros_like(x)
for X,Y,Z,w in json.loads((src/'lights.json').read_text()):
 dz=Z-z;rad=(x-X)**2+(y-Y)**2
 volume+=(w/40)*np.exp(-rad/(.095+.32*dz**2))/(.5+dz**2)*np.clip(1+dz*4,0,1)
shadow=np.fromfile(src/'shadow.bin','u1').reshape(x.shape)/255
ao=np.fromfile(src/'contact.bin','u1').reshape(x.shape)/255
vol=np.uint8(255*np.sqrt(np.clip(volume*shadow*ao/2.6,0,1)))
bounce=np.load(src/'bounce.npy')
rgba=np.full((*bounce.shape[:3],4),255,np.uint8);rgba[...,:3]=np.rint(255*np.sqrt(np.clip(bounce/.08,0,1)))
(r/'fields.bin').write_bytes(np.uint8(np.stack([ao,shadow],-1)*255).tobytes()+rgba.tobytes()+vol.tobytes())
a={'Lifts.glb':glb('Lifts')};b={'Office.glb':glb('Office')}
(r/'hashes.json').write_text(json.dumps([write('Powai-Lifts',a),write('Powai-Corridors',b),write('Powai',a|b)]))

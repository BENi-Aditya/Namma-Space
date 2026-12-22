# Local proximity field for contact shadows in the offline renderer. Grid axes x, -y, height.
import numpy as np,json
from scipy.ndimage import gaussian_filter
A=np.zeros((32,256,256),np.float32)
for ob in json.load(open('V3/inventory.json')):
 if ob['material'] in ('glass','mist','etch','opal') or ob['name'] in ('Soffit','Lobby ceiling','Lift soffit') or ob['group']=='Floor':continue
 x,y,z=ob['center'];w,d,h=ob['size']
 if ob['yaw']%180==90:w,d=d,w
 if w*d*h<.0005 or z<0 or z>2.66 or ob['name'] in ('Folded leaves','Arched pinnae','Stay Electric tubing'):continue
 a=np.array([z,9-y,x+13])*10;v=np.array([h,d,w])*5
 l=np.maximum(0,np.floor(a-v).astype(int));r=np.maximum(l+1,np.ceil(a+v).astype(int))
 A[l[0]:r[0],l[1]:r[1],l[2]:r[2]]=1
field=np.clip(1.02-gaussian_filter(A,1)*.84-gaussian_filter(A,3.3)*.45,.33,1)
np.uint8(field*255).tofile('V3/contact.bin')
# Bake multi-sample visibility from real luminaire positions through transparent partitions.
from pathlib import Path
import struct,trimesh as tr
from trimesh.ray.ray_pyembree import RayMeshIntersector
from scipy.spatial.transform import Rotation
data=Path('V3/walkthrough.glb').read_bytes();n=struct.unpack_from('<I',data,12)[0];g=json.loads(data[20:20+n]);vs=[]
for node in g['nodes']:
 if 'mesh' not in node:continue
 p=g['meshes'][node['mesh']]['primitives'][0]
 if g['materials'][p['material']]['name'] in ('mist','glass','etch','opal','aqua','Juspay'):continue
 a=g['accessors'][p['attributes']['POSITION']];v=g['bufferViews'][a['bufferView']]
 xyz=Rotation.from_quat(node['rotation']).apply(np.frombuffer(data,'<f4',a['count']*3,n+28+v['byteOffset']).reshape(-1,3))+node['translation']
 vs.append(xyz[:,[0,2,1]]*[1,-1,1])
xyz=np.vstack(vs);m=tr.Trimesh(xyz,np.arange(len(xyz)).reshape(-1,3),process=False);ray=RayMeshIntersector(m)
tri=m.triangles[:,0];norm=m.face_normals
acc=np.zeros_like(A);direct=np.zeros_like(A);rnd=np.random.default_rng(36)
for x,y,z,w in json.load(open('V3/lights.json')):
 a=np.array([z,9-y,x+13])*10
 lo=np.maximum(0,(a-36).astype(int));hi=np.minimum([28,256,256],(a+36).astype(int))
 zi,yi,xi=np.indices(hi-lo).reshape(3,-1)+lo[:,None]
 pts=np.stack([xi*.1-12.95,8.95-yi*.1,zi*.1+.05],1);lamp=np.array([x,y,z])
 d2=((pts-lamp)**2).sum(1);power=np.maximum(0,1-d2/13)**2/(.48+d2)*(w/35)
 direct[zi,yi,xi]+=power
 for k in range(3):
  l=lamp+rnd.uniform(-1,1,3)*([.18,.2,.02] if w>=46 else [.075,.075,.075])
  dirs=l-pts
  ids=ray.intersects_first(pts,dirs)
  t=np.sum((tri[ids]-pts)*norm[ids],1)/(np.sum(dirs*norm[ids],1)+1e-12)
  acc[zi,yi,xi]+=power*((ids<0)|(t>1)|(t<0))/3
ratio=gaussian_filter(acc,.68)/(.01+gaussian_filter(direct,.68))
shade=np.clip((.67+.33*field)*(.37+.63*ratio),.18,1)
np.uint8(255*shade).tofile('V3/shadow.bin')
print('Baked',len(tri),np.percentile(shade,[10,50,90]))

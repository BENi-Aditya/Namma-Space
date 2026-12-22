"""Gather one diffuse bounce from the V3 fixtures into a 20 cm RGB probe volume."""
import json, struct
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation
from scipy.ndimage import gaussian_filter, map_coordinates
from trimesh import Trimesh
from trimesh.ray.ray_pyembree import RayMeshIntersector
import cv2
root=Path(__file__).resolve().parent
data=(root/'walkthrough.glb').read_bytes()
n=struct.unpack_from('<I',data,12)[0]
g=json.loads(data[20:20+n])
def view(i):
    v=g['bufferViews'][i]
    return np.frombuffer(data,np.uint8,v['byteLength'],n+28+v['byteOffset'])
palette=[]
for mat in g['materials']:
    p=mat['pbrMetallicRoughness']
    c=np.array(p['baseColorFactor'][:3])
    if 'baseColorTexture' in p:
        im=g['images'][g['textures'][p['baseColorTexture']['index']]['source']]
        pixels=cv2.imdecode(view(im['bufferView']),1)[::6,::6,::-1]
        c*=((pixels/255.)**2.2).mean((0,1))
    palette.append(c*(1-p['metallicFactor']))
vs=[];colors=[]
for node in g['nodes']:
    if 'mesh' not in node:continue
    p=g['meshes'][node['mesh']]['primitives'][0]
    i=p['material']
    if g['materials'][i]['name'] in ('mist','glass','etch','opal','aqua','Juspay'):continue
    a=g['accessors'][p['attributes']['POSITION']]
    v=view(a['bufferView']).view('<f4').reshape(-1,3)
    vs.append(Rotation.from_quat(node['rotation']).apply(v)+node['translation'])
    colors.append(np.tile(palette[i],(len(v)//3,1)))
v=np.vstack(vs)
m=Trimesh(v,np.arange(len(v)).reshape(-1,3),process=False)
ray=RayMeshIntersector(m)
albedo=np.vstack(colors)
def hit(o,d):
    ids=ray.intersects_first(o,d)
    norm=m.face_normals[ids]
    t=((m.triangles[ids,0]-o)*norm).sum(1)/((d*norm).sum(1)+1e-12)
    return ids,t
shape=(16,128,128)
origin=np.array([-12.9,.1,-8.9])
def grid(p):return ((p-origin)*5)[:,[1,2,0]].T
def points(i):return origin+.2*i[:,[2,0,1]]
rng=np.random.default_rng(73)
energy=np.zeros((*shape,3))
for x,y,z,w in json.loads((root/'lights.json').read_text()):
    d=rng.normal(size=(24000,3));d/=np.linalg.norm(d,axis=1)[:,None]
    d[:,1]=-abs(d[:,1])
    o=np.array([x,z-.13,-y])+rng.uniform(-1,1,d.shape)*[.08,.02,.08]
    ids,t=hit(o,d)
    ok=(ids>=0)&(t>0)&(t<5)
    idx=np.rint(grid(o[ok]+d[ok]*t[ok,None])).astype(int)
    color=np.array([1,.87,.71]) if w<46 else np.array([1,.94,.85])
    np.add.at(energy,tuple(idx.clip(0,np.array(shape)[:,None]-1)),albedo[ids[ok]]*color*w/len(d))
energy=gaussian_filter(energy,(.74,.74,.74,0))
active=np.argwhere(gaussian_filter(energy.sum(3),5)>.00005)
out=np.zeros_like(energy)
for chunk in np.array_split(active,48):
    o=np.repeat(points(chunk),48,axis=0)
    d=rng.normal(size=o.shape);d/=np.linalg.norm(d,axis=1)[:,None]
    ids,t=hit(o,d)
    ok=(ids>=0)&(t>0)&(t<4)
    idx=grid(o[ok]+d[ok]*t[ok,None])
    rgb=np.zeros_like(o)
    for j in range(3):rgb[ok,j]=map_coordinates(energy[...,j],idx,order=1)
    out[tuple(chunk.T)]=rgb.reshape(-1,48,3).mean(1)
out=gaussian_filter(out,(.65,.65,.65,0))
print(np.percentile(out[tuple(active.T)],[25,50,75,90,99,100]))
np.save(root/'bounce.npy',out.astype('f4'))

"""Export independent COLMAP zones for Terra's locate.mjs and run replay checks.
Coordinates are local, unscaled and approximately level. Never merge zones by origin.
"""
from pathlib import Path
import struct, json, subprocess, sys
import cv2 as cv
import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation
cv.setNumThreads(3)
root=Path(__file__).resolve().parent/'work'
out=root/'landmarks'
out.mkdir(exist_ok=True)
def rows(file):
    with file.open() as f:
        for line in f:
            if not line.startswith('#'): yield line.split()
def load(path):
    model=path.parent.parent
    subprocess.run(['colmap','model_converter','--input_path',str(path),'--output_path',str(path),'--output_type','TXT'],check=True)
    cam,=rows(path/'cameras.txt')
    assert cam[1]=='SIMPLE_RADIAL'
    w,h,f,cx,cy,k=map(float,cam[2:])
    scale=900/w
    K=np.array([[f,0,cx],[0,f,cy],[0,0,1.]])
    Kr=K.copy(); Kr[:2]*=scale
    distortion=np.array([k,0.,0.,0.])
    pts={int(r[0]):list(map(float,r[1:4])) for r in rows(path/'points3D.txt') if len(r)>=14 and float(r[7])<2}
    images=[]
    it=rows(path/'images.txt')
    for row in it:
        obs=np.array(next(it),dtype=float).reshape(-1,3)
        obs=obs[[int(i) in pts for i in obs[:,2]]]
        R=Rotation.from_quat([float(row[i]) for i in [2,3,4,1]]).as_matrix()
        center=-R.T@np.array(row[5:8],float)
        images.append((row[9],R,center,obs))
    images.sort(key=lambda x:x[0])
    up=-np.median([i[1][1] for i in images],axis=0);up/=np.linalg.norm(up)
    right=np.cross(images[0][1][2],up);right/=np.linalg.norm(right)
    basis=np.stack([right,up,np.cross(right,up)])
    origin=images[0][2]
    orb=cv.ORB_create(nfeatures=2000,fastThreshold=10)
    tests=[]; blocks=[]
    for idx,(name,R,center,obs) in enumerate(images):
        gray=cv.imread(str(model/'images'/name),0)
        gray=cv.resize(gray,(900,round(h*scale)),interpolation=cv.INTER_AREA)
        gray=cv.undistort(gray,Kr,distortion)
        if idx%4==2:
            tests.append((name,gray,Kr,basis@(center-origin),R@basis.T));continue
        if len(obs)<16:continue
        uv=cv.undistortPoints(obs[:,:2].copy()-.5,K,distortion,P=Kr).reshape(-1,2)
        keys,d=orb.detectAndCompute(gray,None)
        if d is None:continue
        dist,ids=cKDTree(uv).query([p.pt for p in keys])
        pick={}
        for j in np.argsort(dist):
            if dist[j]>2.5:break
            pick.setdefault(int(obs[ids[j],2]),j)
        if len(pick)<16:continue
        xyz=(np.array([pts[i] for i in pick])-origin)@basis.T
        blocks.append((xyz.astype('<f4'),d[list(pick.values())]))
    return blocks, tests,dict(basis=basis.tolist(),origin=origin.tolist(),units='arbitrary',registered=len(images))
def save(name,blocks,meta):
    with (out/(name+'.bin')).open('wb') as f:
        for xyz,desc in blocks:
            f.write(struct.pack('<I',len(xyz))); f.write(xyz.tobytes());f.write(desc.tobytes())
    (out/(name+'.json')).write_text(json.dumps(meta,indent=2))
def read(name):
    data=(out/(name+'.bin')).read_bytes();off=0;blocks=[]
    while off<len(data):
        n,=struct.unpack_from('<I',data,off);off+=4
        xyz=np.frombuffer(data,'<f4',3*n,off).reshape(n,3);off+=12*n
        desc=np.frombuffer(data,np.uint8,32*n,off).reshape(n,32);off+=32*n
        blocks.append((xyz,desc))
    assert off==len(data)
    return blocks
orb=cv.ORB_create(nfeatures=650,fastThreshold=10)
bf=cv.BFMatcher(cv.NORM_HAMMING)
def locate(blocks,img,K):
    keys,d=orb.detectAndCompute(img,None)
    if d is None or len(d)<20:return
    votes={}
    for xyz,ref in blocks:
        for p,q in bf.knnMatch(d,ref,k=2):
            j=p.queryIdx
            if p.distance<=54 and p.distance<q.distance*.78 and (j not in votes or votes[j][0]>p.distance):
                votes[j]=(p.distance,xyz[p.trainIdx],keys[j].pt)
    top=sorted(votes.values(),key=lambda t:t[0])[:90]
    if len(top)<16:return
    _,X,u=zip(*top);u=np.float32(u)
    ok,r,t,ids=cv.solvePnPRansac(np.float32(X),u,K,None,iterationsCount=1200,reprojectionError=5,confidence=.999,flags=cv.SOLVEPNP_EPNP)
    if not ok or len(ids)<max(14,len(top)*.32):return
    cells=(4*u[ids.ravel()]/img.shape[::-1]).astype(int)
    R=cv.Rodrigues(r)[0]
    if len(np.unique(cells,axis=0))<4 or R[1,1]>-.55:return
    return -R.T@t.ravel(),R,len(ids)
if __name__=='__main__':
    zones={'lift':'pilot/sparse/0','glass':'corridor/sparse/0','art':'hallway2/sparse/0','gate':'gate/sparse/1'}
    if sys.argv[1:]:
        zones={s.replace('/','-'):s for s in sys.argv[1:]}
    refs={};queries={}
    for zone,path in zones.items():
        blocks,queries[zone],meta=load(root/path)
        save(zone,blocks,meta);refs[zone]=read(zone)
        print(zone,len(blocks),sum(len(d) for x,d in blocks),flush=True)
    records=[]
    for zone,tests in queries.items():
        for fname,img,K,ctr,rot in tests:
            hits={}
            for target,blocks in refs.items():
                result=locate(blocks,img,K)
                if result is None:continue
                center,R,n=result
                hits[target]={'inliers':n}
                if zone==target:
                    hits[target].update(angle_deg=float(np.degrees(Rotation.from_matrix(R@rot.T).magnitude())),error_local=float(np.linalg.norm(center-ctr)))
            records.append(dict(zone=zone,frame=fname,hits=hits))
        print(zone,len(tests),sum(zone in r['hits'] for r in records if r['zone']==zone),flush=True)
    (out/('custom-replay.json' if sys.argv[1:] else 'replay.json')).write_text(json.dumps(records,indent=2))

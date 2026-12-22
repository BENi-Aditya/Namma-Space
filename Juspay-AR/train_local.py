"""Local section trainer. Uses the existing CPU Gaussian backend, never C6206 geometry."""
import os, sys, subprocess,json
from pathlib import Path
import numpy as np, cv2 as cv
from scipy.spatial import cKDTree, Delaunay
from scipy.spatial.transform import Rotation
base=Path(__file__).resolve().parent
sys.path.insert(0,str(base.parent/'output/C6206/upstream/scripts/pipeline/cpu_splat'))
import fit
def rows(p):
    with p.open() as f:
        for line in f:
            if not line.startswith('#'):yield line.split()
folder,component,name,steps=sys.argv[1:5]
src=base/'work'/folder; model=src/'sparse'/component
dest=base/'work/finals/sections'/name
dest.mkdir(parents=True,exist_ok=True)
os.chdir(dest)
subprocess.run(['colmap','model_converter','--input_path',str(model),'--output_path','.','--output_type','TXT'],check=True)
cam,=rows(Path('cameras.txt'))
assert cam[1] in ['SIMPLE_RADIAL','RADIAL']
W,H,f,cx,cy,*k=map(float,cam[2:]);K=np.array([[f,0,cx],[0,f,cy],[0,0,1]])
dist=np.array((k+[0.]*4)[:4]); k2=K.copy();k2[:2]*=960/W
mapping=cv.initUndistortRectifyMap(K,dist,None,k2,(960,540),cv.CV_32FC1)
pts={int(x[0]):np.array(x[1:7],float) for x in rows(Path('points3D.txt')) if float(x[7])<2.5 and len(x)>=14}
assert len(pts)>100
it=rows(Path('images.txt'));cams=[]
for row in it:
    obs=np.array(next(it),float).reshape(-1,3)
    R=Rotation.from_quat(np.array(row[1:5],float)[[1,2,3,0]]).as_matrix()
    cams.append((row[9],R,-R.T@np.array(row[5:8],float),[int(i) for i in obs[:,2] if int(i) in pts]))
cams.sort(key=lambda c:c[0])
up=-np.mean([r[1] for _,r,_,_ in cams],axis=0);up/=np.linalg.norm(up)
X=np.stack([r[0] for _,r,_,_ in cams]);u=np.linalg.eigh(X.T@X)[1][:,0]
if abs(up@u)>.84:up=u*np.sign(up@u)
x=np.cross([0,1,0] if abs(up[1])<.9 else [1,0,0],up);x/=np.linalg.norm(x)
A=np.stack([x,np.cross(up,x),up])
center=np.median([c for _,_,c,_ in cams],axis=0)
s=10/np.median(np.linalg.norm(np.array(list(pts.values()))[:,:3]-center,axis=1))
seed=np.array(list(pts.values()));seed[:,:3]=np.einsum('ij,kj->ik',seed[:,:3]-center,A)*s;seed[:,3:]/=255
cloud=[seed];poses=[];rng=np.random.default_rng(27)
Path('room').mkdir(exist_ok=True)
for i,(file,R,C,ids) in enumerate(cams):
    rgb=cv.remap(cv.imread(str(src/'images'/file)),*mapping,cv.INTER_LINEAR)
    cv.imwrite('room/%05d.jpg'%i,rgb,[1,96])
    poses.append(dict(frame=i,source=file,f=f*640/W,rotation=(R@A.T).tolist(),center=(s*A@(C-center)).tolist()))
    if i%8==0 or len(ids)<16:continue
    # Seed additional Gaussians only between nearby triangulated features at similar depths.
    q=np.einsum('ij,kj->ik',np.array([pts[j][:3] for j in ids])-C,R)
    q=q[q[:,2]>.1]
    if len(q)<12:continue
    uv=q[:,:2]/q[:,2:]*k2[0,0]+k2[:2,2]
    tri=Delaunay(uv)
    y,x=rng.integers(0,540,16000),rng.integers(0,960,16000)
    xy=np.c_[x,y];t=tri.find_simplex(xy);idx=tri.simplices[t];z=q[idx,2]
    good=(t>=0)&(z.max(1)<1.22*z.min(1))&(np.ptp(uv[idx],axis=1).max(1)<135)
    j=np.where(good)[0][:min(8000,240000//len(cams))]
    T=tri.transform[t[j]]; b=np.einsum('nij,nj->ni',T[:,:2],xy[j]-T[:,2])
    depth=1/(np.c_[b,1-b.sum(1)]/z[j]).sum(1)
    P=np.c_[(xy[j]-k2[:2,2])/k2[0,0],np.ones(len(j))]*depth[:,None]
    cloud.append(np.c_[np.einsum('ij,kj->ik',np.einsum('ij,jk->ik',P,R)+C-center,A)*s,rgb[y[j],x[j],::-1]/255])
a=np.vstack(cloud);a=a[np.linalg.norm(a[:,:3],axis=1)<45]
a=a[np.unique(np.floor(a[:,:3]/.018),axis=0,return_index=True)[1]]
g=np.zeros((len(a),16),'f');g[:,:6]=a;g[:,6]=.46
g[:,[7,11,15]]=np.clip(cKDTree(a[:,:3]).query(a[:,:3],k=5)[0][:,1:].mean(1)*.95,.01,.19)[:,None]
assert np.isfinite(g).all() and len(g)>100
hold=poses[::8];train=[p for p in poses if p not in hold]
json.dump(dict(poses=poses,origin=center.tolist(),scale=s,basis=A.tolist()),open('room.json','w'))
print(name,len(cams),'cameras',len(g),'seeds',flush=True)
state=(np.zeros_like(g),np.zeros_like(g),np.zeros(len(g),'f'));batch=[];steps=int(steps)
for i in range(steps+1):
    if i in [0,100,steps] or i%500==0:
        scores=[];pairs=[]
        for d in hold:
            im=fit.get(d,640);pred,score=fit.render(g,d,640,im)
            scores.append(score)
            if len(pairs)<4:pairs.append(np.hstack([im,pred]))
        print(i,round(np.mean(scores),2),'dB',flush=True)
        fit.photo('comparison.jpg',np.vstack(pairs))
        if i>0:
            assert np.isfinite(g).all()
            fit.save(g,'splat.ply')
            json.dump(dict(steps=i,psnr=float(np.mean(scores)),images=len(poses)),open('stats.json','w'))
        if i==steps:break
    if steps>=2500 and i==steps//2:
        from refine_local import grow
        g=grow(g,train,fit,rng)
        assert np.isfinite(g).all()
        state=(np.zeros_like(g),np.zeros_like(g),np.zeros(len(g),'f'))
    if not batch:batch=list(rng.permutation(len(train)))
    d=train[batch.pop()];w=512 if i<steps*.55 else 800
    fit.render(g,d,w,fit.get(d,w),state,lr=.06+.94*(1-i/steps)**1.3,background=float(rng.uniform(.06,.27)))

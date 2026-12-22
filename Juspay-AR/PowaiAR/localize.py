"""Build an office 3D landmark index and test it on frames excluded from descriptor export.
COLMAP geometry is shared. Reference poses are NOT independently measured ground truth.
"""
import cv2 as cv,numpy as np,json
from pathlib import Path
from scipy.spatial.transform import Rotation
from scipy.spatial import cKDTree
cv.setNumThreads(3)
here=Path(__file__).resolve().parent
base=here.parent/'Architectural-Reconstruction/01_Source_Analysis'
images=here.parent/'work/finals/3598/images'
K=np.array([[1006.26,0,400],[0,1006.26,225],[0,0,1.]])
dist=np.array([.2305373,-.8567513,0.,0.])
detector=cv.SIFT_create(nfeatures=1300,contrastThreshold=.018)
def features(path):
    im=cv.resize(cv.imread(str(path),0),(800,450),interpolation=cv.INTER_AREA)
    p,d=detector.detectAndCompute(im,None)
    return np.float32([k.pt for k in p]),d
def build():
    basis=np.load(base/'basis.npy')
    pts={}
    for line in open(base/'sfm/points3D.txt'):
        if line.startswith('#'):continue
        row=line.split()
        if len(row)>=16 and float(row[7])<1.8:pts[int(row[0])]=.87*(basis@np.float64(row[1:4])-[.79,1.13,-1.71])
    rows=[]
    with open(base/'sfm/images.txt') as f:
        for line in f:
            if line.startswith('#'):continue
            row=line.split()
            obs=np.fromstring(next(f),sep=' ').reshape(-1,3)
            rows.append((row[-1],obs,row))
    desc=[];xyz=[];ids=[];queries=[]
    for i,(name,obs,row) in enumerate(sorted(rows)):
        if i%10==5:
            r=Rotation.from_quat(np.float64(row[2:5]+row[1:2])).as_matrix()
            queries.append((name,.87*(basis@(-r.T@np.float64(row[5:8]))-[.79,1.13,-1.71]),r@basis.T))
        if i%5 not in (0,2) or i%10==5:continue
        obs=obs[[int(v) in pts for v in obs[:,2]]]
        if len(obs)<12:continue
        p,d=features(images/name)
        if d is None:continue
        near,j=cKDTree((obs[:,:2]-.5)*.5).query(p)
        used=set()
        for k in near.argsort():
            if near[k]>1.7:break
            key=int(obs[j[k],2])
            if key in used:continue
            used.add(key)
            desc.append(d[k]);xyz.append(pts[key]);ids.append(key)
    out=here.parent/'work/powai-index.npz'
    np.savez(out,desc=np.uint8(desc),xyz=np.float32(xyz),ids=np.asarray(ids))
    print(len(desc),'descriptors',len(set(ids)),'3D landmarks',flush=True)
    return queries,out
class Localizer:
    def __init__(self,path):
        a=np.load(path)
        self.xyz,self.ids=a['xyz'],a['ids']
        self.data=np.float32(a['desc'])
        self.index=cv.flann_Index(self.data,dict(algorithm=1,trees=5))
    def pose(self,path):
        p,d=features(path)
        if d is None:return
        ids,ds=self.index.knnSearch(d,5,params={'checks':96})
        pairs={}
        for i in ds[:,0].argsort():
            j=ids[i,0];key=self.ids[j]
            other=ds[i][self.ids[ids[i]]!=key]
            if len(other) and ds[i,0]<.76**2*other[0]:pairs.setdefault(key,(j,i))
        if len(pairs)<15:return
        a,b=np.array(list(pairs.values())).T
        X,u=self.xyz[a],p[b]
        ok,r,t,ii=cv.solvePnPRansac(X,u,K,dist,iterationsCount=1200,reprojectionError=3.5,confidence=.999,flags=cv.SOLVEPNP_EPNP)
        if not ok or len(ii)<max(12,.35*len(X)):return
        X,u=X[ii.ravel()],u[ii.ravel()]
        if cv.contourArea(cv.convexHull(u))<800*450*.04:return
        r,t=cv.solvePnPRefineLM(X,u,K,dist,r,t)
        R=cv.Rodrigues(r)[0];eye=-R.T@t.ravel()
        if R[1,2]>-.65 or not .7<eye[2]<2.3 or (X@R.T+t.ravel())[:,2].min()<=0:return
        return eye,R,len(X)
if __name__=='__main__':
    queries,out=build()
    matcher=Localizer(out)
    results=[]
    for name,expected,rotation in queries:
        hit=matcher.pose(images/name)
        row=dict(frame=name)
        if hit:
            eye,R,n=hit
            row.update(eye=eye.tolist(),inliers=n,error=float(np.linalg.norm(eye-expected)),degrees=float(np.degrees(Rotation.from_matrix(R@rotation.T).magnitude())))
        results.append(row)
    negative=[f.name for f in sorted((base.parent/'V2/Lift/frames').glob('*_640.jpg')) if matcher.pose(f)]
    (here/'Tests/office.json').write_text(json.dumps(dict(results=results,liftMatches=negative),indent=1))
    errors=[q['error'] for q in results if 'eye' in q]
    print(len(errors),len(results),len(negative),np.percentile(errors,[50,90]) if errors else None)

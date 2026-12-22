"""Offline plan-referenced camera pose probe. These are source-video checks, not field accuracy."""
import json,cv2 as cv,numpy as np
from pathlib import Path
from collections import Counter
here=Path(__file__).resolve().parent
root=here.parent/'Architectural-Reconstruction'
plan=json.loads((here/'Resources/Plan.json').read_text())
cv.setNumThreads(2)
sift=cv.SIFT_create(nfeatures=1800)
def features(file):
    im=cv.imread(str(file),0)
    pts,d=sift.detectAndCompute(im,None)
    return np.float32([p.pt for p in pts]),d,im.shape[::-1]
refs=[(r,*features(here/'Resources'/(r['name']+('.png' if r['name']=='Pilot' else '.jpg')))) for r in plan['landmarks']]
matcher=cv.BFMatcher()
def estimate(file):
    q,d,(w,h)=features(file)
    if d is None or len(d)<2:return []
    hits=[]
    for ref,p,a,size in refs:
        if a is None or len(a)<12: continue
        good={}
        for m,n in matcher.knnMatch(a,d,k=2):
            if m.distance<.72*n.distance:good[m.trainIdx]=m.queryIdx
        if len(good)<12: continue
        src=p[list(good.values())];dst=q[list(good)]
        H,mask=cv.findHomography(src,dst,cv.RANSAC,2.5)
        if H is None or mask.sum()<10 or mask.mean()<.55:continue
        idx=mask.ravel()>0
        uv=(src[idx]/size-.5)*[ref['width'],ref['height']]
        coverage=cv.contourArea(cv.convexHull(np.float32(uv)))/(ref['width']*ref['height'])
        if coverage<.07:continue
        angle=np.deg2rad(ref['yaw'])
        X=np.array(ref['center'])+uv[:,0,None]*[np.cos(angle),np.sin(angle),0]-uv[:,1,None]*[0,0,1]
        K=np.array([[805.,0,320],[0,805.,180],[0,0,1.]])
        ok,r,t=cv.solvePnP(X,dst[idx],K,None,flags=cv.SOLVEPNP_IPPE)
        if not ok:continue
        R=cv.Rodrigues(r)[0];eye=-R.T@t.ravel()
        err=np.linalg.norm(cv.projectPoints(X,r,t,K,None)[0][:,0]-dst[idx],axis=1)
        if (X@R.T+t.ravel())[:,2].min()<=0 or np.median(err)>2.5 or not .8<eye[2]<2.2:continue
        if not any(x<=eye[0]<=u and y<=eye[1]<=v for x,y,u,v in plan['areas']):continue
        hits.append(dict(ref=ref['name'],inliers=int(mask.sum()),eye=eye.tolist(),heading=float(np.degrees(np.arctan2(R[2,0],R[2,1])))))
    return hits
if __name__=='__main__':
    records=[]
    for zone,path in [('office',root/'01_Source_Analysis'),('lift',root/'V2/Lift/frames')]:
        files=sorted(path.glob('*_640.jpg'))
        for file in files:
            hits=estimate(file)
            records.append(dict(zone=zone,file=file.name,hits=hits))
        print(zone,len(files),Counter(hit['ref'] for row in records if row['zone']==zone for hit in row['hits']),flush=True)
    (here/'Tests/replay.json').write_text(json.dumps(records,indent=1))

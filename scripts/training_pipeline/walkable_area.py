"""walk.py <scene.npz> <out.json> <radius m>: walkable area = where the phone really went, in the model's own coordinates"""
import sys,json,base64,numpy as np
from scipy.spatial import cKDTree
from scipy import ndimage as ni
z=np.load(sys.argv[1]); R=float(sys.argv[3]); W=z['w2c']; C=np.linalg.inv(W)[:,:3,3]; X=z['xyz']; names=[str(n) for n in z['names']]
t=cKDTree(X[:,:2]); ext=np.median(np.linalg.norm(C-np.median(C,0),axis=1))*2
drop=[]
for c in C[::2]:
    i=t.query_ball_point(c[:2],.06*ext); 
    if len(i)<40: continue
    q=X[i,2]; q=q[q<c[2]-.01*ext]
    if len(q)>=25: drop.append(c[2]-np.percentile(q,4))
drop=np.array(drop); h=float(np.median(drop)); upm=h/1.5   # the phone is held about 1.5 m above the floor
print('phone height above floor',round(h,3),'spread',np.percentile(drop,[20,80]).round(3),'units per metre',round(upm,3),'| room',(np.ptp(C[:,:2],axis=0)/upm).round(1),'m')
# smooth phone height -> local floor
tc=cKDTree(C[:,:2]); zs=np.array([np.median(C[tc.query_ball_point(c[:2],.5*upm),2]) for c in C]); cell=.1*upm; pad=1.0*upm; lo=C[:,:2].min(0)-pad; n=np.ceil((C[:,:2].max(0)+pad-lo)/cell).astype(int); cols,rows=int(n[0]),int(n[1])
gx,gy=np.meshgrid(lo[0]+(np.arange(cols)+.5)*cell,lo[1]+(np.arange(rows)+.5)*cell); d,i=tc.query(np.c_[gx.ravel(),gy.ravel()],k=6); wk=(d[:,0]<R*upm).reshape(rows,cols)
wk=ni.binary_closing(np.pad(wk,6),iterations=3)[6:-6,6:-6]; lab,m=ni.label(wk,np.ones((3,3))); size=ni.sum(wk,lab,range(1,m+1)); print('pieces (m2)',sorted((np.array(size)*.01).round(1).tolist())[::-1][:8])
w=1/(d+.1*upm); fl=((zs[i]*w).sum(1)/w.sum(1)).reshape(rows,cols)-h; fl=ni.gaussian_filter(fl,2); flat=float(np.percentile(fl[wk],95)-np.percentile(fl[wk],5))/upm; print('floor level range',round(flat,2),'m')
floor=float(np.median(fl[wk])); out=dict(modelId='',floorZ=round(floor,5),eyeHeightMin=round(1.45*upm,5),eyeHeightMax=round(1.75*upm,5),cellSize=round(cell,6),origin=[round(float(lo[0]),5),round(float(lo[1]),5)],cols=cols,rows=rows,walkableBits=base64.b64encode(np.packbits(wk.ravel()).tobytes()).decode(),bodyRadius=.12,navPoints=[],derivation={'method':'filmed camera path','radius_m':R,'photos':len(C)})
if flat>.25: step=.01*upm; out.update(heights=base64.b64encode(np.clip(np.round((fl-floor)/step),-32000,32000).astype('<i2').tobytes()).decode(),heightStep=round(step,7))
json.dump(out,open(sys.argv[2],'w')); import cv2; im=np.full((rows,cols,3),40,np.uint8); im[wk]=(90,200,90); im=cv2.resize(im,None,fx=4,fy=4,interpolation=0); [cv2.circle(im,tuple(((c[:2]-lo)/cell*4).astype(int)),1,(0,0,255),-1) for c in C]; cv2.imwrite(sys.argv[2].replace('.json','.png'),im[::-1]); print('walkable',round(wk.sum()*.01,1),'m2')

import sys,numpy as np,pycolmap as p
d=sys.argv[1]; r=p.Reconstruction(d+'/sparse')
R=np.array([im.cam_from_world().rotation.matrix() for im in r.images.values()]); C=np.array([im.projection_center() for im in r.images.values()])
up=-R[:,1].mean(0); up/=np.linalg.norm(up)          # mean camera-up
# refine: camera x axes should be horizontal -> up is their least-variance direction
w,v=np.linalg.eigh(R[:,0].T@R[:,0]); u=v[:,0]*np.sign(v[:,0]@up); print('tilt between estimates',np.degrees(np.arccos(np.clip(u@up,-1,1))),'eig',w)
up=u; x=np.cross([0,1,0] if abs(up[1])<.9 else [1,0,0],up); x/=np.linalg.norm(x); y=np.cross(up,x); M=np.stack([x,y,up])
c=np.median(C,0); r.transform(p.Sim3d(1.0,p.Rotation3d(M),-M@c)); C=np.array([im.projection_center() for im in r.images.values()])
print('cam span',np.percentile(C,[2,50,98],axis=0)); X=np.array([q.xyz for q in r.points3D.values()]); print('pts',np.percentile(X,[1,50,99],axis=0))
r.write(d+'/sparse')

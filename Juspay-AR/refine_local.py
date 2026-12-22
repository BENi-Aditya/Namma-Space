"""Refine the same local scene only. No auditorium-specific room bounds."""
import numpy as np
def grow(g,train,fit,rng):
    from depth import rz
    g=g[g[:,6]>.035]
    extra=[]
    subset=train[::max(1,len(train)//60)]
    for d in subset:
        z,a,s=rz(g,d,640)
        im=fit.get(d,640)
        err=abs(im-fit.render(g,d,640)[0]).mean(2)
        # New samples must have a measured depth with modest variance.
        weights=(err**1.5)*((a>.25)&(s<.09*z)&(z>.4)&(z<35))
        n=min(2200,np.count_nonzero(weights))
        if n<1:continue
        p=weights.ravel().astype(float)
        y,x=np.divmod(rng.choice(len(p),n,replace=False,p=p/p.sum()),640)
        f=d['f'];ray=np.einsum('ij,jk->ik',np.c_[(x+.5-320)/f,(y+.5-180)/f,np.ones(n)],d['rotation'])
        b=np.zeros((n,16),'f');b[:,:3]=d['center']+ray*z[y,x,None]
        b[:,3:6]=im[y,x];b[:,6]=.24;b[:,[7,11,15]]=z[y,x,None]/f
        extra.append(b)
    return np.vstack([g,*extra])

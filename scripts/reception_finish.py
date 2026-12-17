# Offline, scene-specific finishing pass. Run from repository root.
import os
os.environ['OPENBLAS_NUM_THREADS']='1'
from pathlib import Path
import numpy as np, cv2, sys, hashlib
from PIL import Image
root=Path('apps/viewer/models')
src=root/'reception-best-6ca146'
dst=root/'reception-refined'
dst.mkdir(exist_ok=True)
work=Path('namma-space-project/.work/reception-photo')
s=np.load(work/'scene.npz')
V,K,names=s['w2c'],s['K'],s['names']
C=np.linalg.inv(V)[:,:3,3]
def read(folder):
    path=folder/'splat.ply'
    head=path.open('rb').read(4096).split(b'end_header\n')[0]+b'end_header\n'
    return head,np.memmap(path,'<f4','r',offset=len(head)).reshape(-1,62)

# Sample calibrated rays through planar signs. Refit each plane to nearby
# sparse features, and feather its margin into the original wall.
def patch(a,i,box,axis,level):
    x0,y0,x1,y1=box
    P=K[i]@V[i,:3]
    def project(xyz):
        u,v,z=P[:,:3]@xyz.T+P[:,3,None]
        return u/z,v/z,z
    xyz=s['xyz']
    u,v,z=project(xyz)
    q=xyz[(u>x0)&(u<x1)&(v>y0)&(v<y1)&(z>0)&(abs(xyz[:,axis]-level)<.018)]
    normal=np.eye(3)[axis]
    if len(q)>25:
        n=np.linalg.svd(q-q.mean(0),full_matrices=False)[2][-1]
        if abs(n[axis])>.97:
            normal=n/n[axis]
            level=np.median(q@normal)
    print(i,len(q),normal,level,flush=True)
    u,v,z=project(a[:,:3])
    margin=np.minimum.reduce([u-x0,x1-u,v-y0,y1-v])
    hit=(margin>0)&(z>0)&(abs(a[:,:3]@normal-level)<.026)
    a[hit,54]-=np.clip(margin[hit]/5,0,1)*10
    im=cv2.imread(str(work/'laptop/images'/names[i]))[:,:,::-1]
    im=cv2.addWeighted(im,1.4,cv2.GaussianBlur(im,(0,0),1),-.4,0)
    step=2 if i==1717 else 1
    y,x=np.mgrid[y0:y1:step,x0:x1:step].reshape(2,-1)
    rays=(V[i,:3,:3].T@np.linalg.inv(K[i])@np.array([x+.5,y+.5,np.ones(len(x))])).T
    depth=(level-C[i]@normal)/(rays@normal)
    assert depth.min()>.05 and depth.max()<5
    b=np.zeros((len(x),62),'f')
    b[:,:3]=C[i]+rays*depth[:,None]
    b[:,6:9]=(im[y,x]/255-.5)/.28209479
    b[:,54]=np.clip(np.minimum.reduce([x-x0,x1-x,y-y0,y1-y])-3,-3,5)
    b[:,55:58]=np.log(.71*step*depth[:,None]/K[i,0,0])
    b[:,58]=1
    return b

def counter():
    im=cv2.imread(str(work/'laptop/images'/names[0]))[:,:,::-1]
    y,x=np.mgrid[0:898:2,0:1599:2].reshape(2,-1)
    u,v=x/2.5,y/2.5
    curve=((u-290)/151)**2
    top=(curve<1)&(v>38+20*curve)&(v<108+22*curve)
    rear=(curve<1)&(v>254-10*curve)&(v<288-8*curve)
    front=(u>35)&(u<537)&(v>285-.015*(u-290))&(v<358)
    wall=(u>166)&(u<413)&(v>=108+22*curve)&(v<=254-10*curve)
    mask=top|rear|front|wall
    d=np.select([front,top,rear],[1.32+.03*curve,2.13+.31*curve,2.14+.27*curve],2.87+.25*curve)[mask]
    x,y=x[mask],y[mask]
    rays=(V[0,:3,:3].T@np.linalg.inv(K[0])@np.array([x+.5,y+.5,np.ones(len(x))])).T
    b=np.zeros((len(x),62),'f')
    b[:,:3]=C[0]+rays*d[:,None]
    b[:,6:9]=(im[y,x]/255-.5)/.28209479
    b[:,54]=4
    b[:,55:58]=np.log(1.37*d[:,None]/K[0,0,0])
    b[:,58]=1
    return b

def finish():
    head,orig=read(src)
    a=orig.copy()
    with (src/'splat.detail').open('rb') as f:
        assert f.read(4)==b'NSD1' and f.read(32)==hashlib.sha256(a[:,:3].tobytes()).digest()
        detail=np.fromfile(f,'i1').reshape(-1,3)
    a[:,6:9]+=detail/(255*.28209479)
    # Tighten broad splats with partial opacity compensation for lost area.
    shrink=np.clip((a[:,55:58].max(1)+7)*.045,.025,.135)
    a[:,55:58]-=shrink[:,None]
    a[:,54]+=1.85*shrink
    parts=[patch(a,*args) for args in [
        (1722,(57,404,184,496),1,.516),
        (965,(285,504,534,866),0,-2.83),
        (1320,(460,370,885,474),0,-2.83),
        (1224,(1320,1,1460,235),1,-.11),
        (1717,(620,90,1310,845),1,-.2)]]
    parts.append(counter())
    count=len(a)+sum(map(len,parts))
    with (dst/'splat.tmp').open('wb') as out:
        out.write(head.replace(str(len(a)).encode(),str(count).encode()))
        a.tofile(out)
        for b in parts:b.tofile(out)
    (dst/'splat.tmp').replace(dst/'splat.ply')
    print(count)
if 'finish' in sys.argv: finish()

from numba import njit
from scipy.spatial.transform import Rotation
@njit
def splat(x,y,cov,rgb,alpha,w,h):
    frame=np.zeros((h,w,3),np.float32)
    for j in range(len(x)):
        a,b,c=cov[j,0,0],cov[j,0,1],cov[j,1,1]
        det=a*c-b*b
        if det<1.e-9:continue
        dx=min(800,3*np.sqrt(a));dy=min(800,3*np.sqrt(c))
        for v in range(max(0,int(y[j]-dy)),min(h,int(y[j]+dy)+1)):
            Y=v-y[j]
            for u in range(max(0,int(x[j]-dx)),min(w,int(x[j]+dx)+1)):
                X=u-x[j]
                q=(c*X*X-2*b*X*Y+a*Y*Y)/det
                if q>9:continue
                t=alpha[j]*np.exp(-.5*q)
                for k in range(3):frame[v,u,k]+=t*(rgb[j,k]-frame[v,u,k])
    return np.clip(frame*255,0,255).astype(np.uint8)

def render(folder,eye,target,focal):
    w,h=1280,720
    eye=np.array(eye)
    d=np.array(target)-eye;d=d/np.linalg.norm(d)
    r=np.cross(d,[0,0,1]);r/=np.linalg.norm(r)
    R=np.array([r,np.cross(d,r),d])
    head,data=read(folder)
    X,Y,Z=R@data[:,:3].T-(R@eye)[:,None]
    ids=np.where((Z>.04)&(abs(X)*focal<Z*790)&(abs(Y)*focal<Z*510)&(data[:,54]>-6))[0]
    ids=ids[np.argsort(-Z[ids])]
    a=data[ids];z=Z[ids];x=X[ids]/z;y=Y[ids]/z
    T=Rotation.from_quat(a[:,[59,60,61,58]]).as_matrix()*np.exp(a[:,None,55:58])
    B=R@T
    M=(B[:,:2]-np.stack([x,y],1)[:,:,None]*B[:,2:])*((focal/z)[:,None,None])
    cov=M@M.transpose(0,2,1)+np.eye(2)*.22
    dirs=a[:,:3]-eye
    l,m,n=(dirs/np.linalg.norm(dirs,axis=1)[:,None]).T
    sh=np.stack([-.488603*m,.488603*n,-.488603*l,1.092548*l*m,-1.092548*m*n,.315392*(3*n*n-1),-1.092548*l*n,.546274*(l*l-m*m),-.590044*m*(3*l*l-m*m),2.890611*l*m*n,-.457046*m*(5*n*n-1),.373176*n*(5*n*n-3),-.457046*l*(5*n*n-1),1.445306*n*(l*l-m*m),-.590044*l*(l*l-3*m*m)],1)
    rgb=.5+.28209479*a[:,6:9]+np.einsum('ijk,ik->ij',a[:,9:54].reshape(-1,3,15),sh)
    return splat(640+focal*x,360+focal*y,cov,rgb.clip(0,1),1/(1+np.exp(-a[:,54])),w,h)
shots=[
('Reception',C[0],[-.1,-2.32,-.22],925),
('Emergency exit',[4.61,-.18,-.1],[4.66,.516,-.077],2200),
('Staircase',C[1320],[-2.83,-1.94,-.33],885),
('Corridor',C[965],[-2.83,.88,-.13],780),
('Evacuation plan',C[1717],[3.89,-.2,-.054],720)]
if 'render' in sys.argv:
    out=Image.new('RGB',(800,225*len(shots)))
    for j,(label,eye,target,focal) in enumerate(shots):
        for k,folder in enumerate([src,dst]):
            im=Image.fromarray(render(folder,eye,target,focal))
            im.save(work/f'{j}-{k}.png')
            out.paste(im.resize((400,225)),(400*k,225*j))
        print(label,flush=True)
    out.save(work/'comparison.jpg',quality=94)

if 'video' in sys.argv:
    import subprocess,imageio_ffmpeg
    output=Path('output/Reception')
    output.mkdir(exist_ok=True,parents=True)
    cmd=[imageio_ffmpeg.get_ffmpeg_exe(),'-loglevel','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s','1280x720','-r','24','-i','-','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',str(output/'Reception.mp4')]
    proc=subprocess.Popen(cmd,stdin=subprocess.PIPE)
    for j in [1,2,3,4,0]:
        before,after=[cv2.imread(str(work/f'{j}-{k}.png')) for k in range(2)]
        mask=np.zeros((720,1280),np.uint8)
        prev=None
        for t in range(144):
            progress=np.clip((t-22)/88,0,1)
            phase=progress*5
            x=int(1280*progress)
            y=int(360-340*np.cos(phase*np.pi*2))
            if t>=22:
                cv2.line(mask,prev or (x,y),(x,y),255,292,cv2.LINE_AA)
                prev=(x,y)
            if t>=110:mask[:]=255
            alpha=cv2.blur(mask,(19,19))
            frame=cv2.blendLinear(before,after,(255-alpha).astype('f')/255,alpha.astype('f')/255)
            if 22<=t<110:
                cv2.circle(frame,(x,y),146,(37,36,54),4,cv2.LINE_AA)
                cv2.circle(frame,(x,y),146,(180,94,255),3,cv2.LINE_AA)
                cv2.circle(frame,(x,y),6,(255,255,255),-1,cv2.LINE_AA)
            frame[:66]=(frame[:66]*.16+[30,23,16]).astype('uint8')
            def text(label,x,y,size,color=(245,245,245)):
                cv2.putText(frame,label,(x,y),cv2.FONT_HERSHEY_SIMPLEX,size,color,1,cv2.LINE_AA)
            text('NAMMA SPACE    /    RECEPTION',30,40,.58,(249,203,116))
            text(shots[j][0],530,42,.78)
            text('ORIGINAL' if t<22 else 'BRUSH REPLAY' if t<110 else 'REFINED',1060,40,.65)
            proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    assert proc.wait()==0
    cap=cv2.VideoCapture(str(output/'Reception.mp4'))
    print(cap.get(cv2.CAP_PROP_FRAME_COUNT),cap.get(cv2.CAP_PROP_FPS))
    assert cap.get(cv2.CAP_PROP_FRAME_COUNT)==720 and cap.get(cv2.CAP_PROP_FPS)==24
    cap.set(cv2.CAP_PROP_POS_FRAMES,719)
    assert cap.read()[0]

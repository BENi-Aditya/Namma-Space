"""mono.py <data dir>: estimated (relative, inverse) depth for every photo -> mono.npy"""
import sys,numpy as np,cv2,torch; H='/workspace/video_to_model/'; sys.path.insert(0,H+'pydepth')
from transformers import AutoModelForDepthEstimation as A
d=sys.argv[1]; n=[str(x) for x in np.load(d+'/scene.npz')['names']]; m=A.from_pretrained(H+'depthmodel').cuda().eval().half(); me,sd=np.array([.485,.456,.406],np.float32),np.array([.229,.224,.225],np.float32); out=np.zeros((len(n),225,400),np.float16)
for i in range(0,len(n),8):
    x=np.stack([((cv2.resize(cv2.cvtColor(cv2.imread(d+'/images/'+k),cv2.COLOR_BGR2RGB),(924,518),interpolation=cv2.INTER_AREA).astype(np.float32)/255-me)/sd).transpose(2,0,1) for k in n[i:i+8]])
    with torch.no_grad(): y=m(torch.from_numpy(x).cuda().half()).predicted_depth.float(); y=torch.nn.functional.interpolate(y[:,None],(225,400),mode='area')[:,0]; y=(y-y.mean((1,2),keepdim=True))/y.std((1,2),keepdim=True).clamp_min(1e-3); out[i:i+8]=y.cpu().numpy().astype(np.float16)
np.save(d+'/mono.npy',out); print('depth for',len(n),'photos',flush=True)

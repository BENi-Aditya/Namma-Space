from align import *
import json,os
root='04_Textures/'
os.makedirs(root+'crops',exist_ok=True)
manifest={}
def bake(name,t,p,w,h,extra=[],gain=1):
 dst=np.float32([[0,0],[w-1,0],[w-1,h-1],[0,h-1]])
 H=c.getPerspectiveTransform(np.float32(p),dst)
 out=np.zeros((h,w,3),np.float32);weight=np.zeros((h,w,1),'f')
 manifest[name]=dict(primary=t,corners640=p,supplement=extra,size=[w,h],gain=gain)
 for i in [t]+extra:
  M=H@(np.eye(3) if i==t else match(i,t))
  im=read(i)
  q=c.perspectiveTransform(dst[None],np.linalg.inv(M))[0]*4.4
  x,y=np.maximum(q.min(0).astype(int),0);u,v=q.max(0).astype(int)
  if u>x and v>y:c.imwrite(root+'crops/%s-%s.jpg'%(name,i),im[y:v,x:u])
  R=M@np.diag([1/4.4,1/4.4,1])
  a=c.warpPerspective(im,R,(w,h))
  mask=c.warpPerspective(np.ones(im.shape[:2],'uint8'),R,(w,h))
  d=np.minimum(1,c.distanceTransform(mask,c.DIST_L2,3)/55)[:,:,None]
  if i!=t:
   ok=(weight*d)[:,:,0]>.35
   if ok.sum()>50:
    ratio=np.median((out[ok]/weight[ok]+8)/(a[ok].astype('f')+8),axis=0)
    a=a*ratio.clip(.8,1.25)
   d*=np.maximum(0,1-weight)
  out+=a*d;weight+=d
 out=np.clip(out/np.maximum(weight,1e-6)*gain,0,255).astype('uint8')
 if (weight==0).any():out=c.inpaint(out,(weight[:,:,0]==0).astype('uint8'),4,c.INPAINT_TELEA)
 if name=='Juspay':
  gray=c.cvtColor(out,c.COLOR_BGR2GRAY)
  alpha=np.clip((158-gray.astype(float))*3,0,255)
  out[:,:,0]=np.where(out[:,:,0]>out[:,:,2]*1.22,166,29)
  out[:,:,1]=np.where(out[:,:,0]>100,78,26);out[:,:,2]=np.where(out[:,:,0]>100,45,24)
  c.imwrite(root+name+'.png',np.dstack([out,alpha.astype('uint8')]))
 else:c.imwrite(root+name+'.jpg',out,[1,97])
bake('Boxers',33,[[157,51],[388,122],[386,371],[149,516]],1500,1200,[36,42])
bake('Fans',315,[[243,53],[437,131],[444,389],[248,507]],1370,1140,[327,312])
bake('Balcony',204,[[149,-54],[347,12],[363,444],[174,568]],826,1480,[201,207,219])
bake('Juspay',171,[[291,218],[409,221],[416,298],[296,318]],530,272)
bake('Plate',188,[[190,1],[308,31],[316,281],[199,301]],520,760)
bake('PS9',171,[[231,162],[286,168],[289,213],[233,211]],248,126)
bake('Iris',120,[[380,27],[415,22],[415,57],[380,61]],176,110)
bake('Wayfinding',144,[[494,103],[560,106],[560,205],[492,202]],280,404)
bake('Exit',249,[[240,89],[493,7],[497,89],[234,157]],870,212)
bake('Push',402,[[251,185],[474,178],[474,205],[252,211]],884,110)
bake('Fire',228,[[44,167],[124,173],[125,315],[45,328]],312,427)
bake('Alarm',393,[[394,6],[430,6],[429,60],[392,60]],165,240)
bake('Oak',405,[[205,17],[427,17],[427,212],[205,212]],870,760)
bake('Carpet',368,[[180,5],[472,5],[602,357],[41,357]],1856,1700,gain=.91)
bake('Cross',135,[[470,5],[553,5],[616,348],[294,348]],880,1300)
bake('Label',213,[[69,121],[273,57],[273,193],[91,269]],440,300)
bake('Reverse',297,[[92,67],[563,-10],[573,78],[53,155]],790,190)
json.dump(manifest,open(root+'manifest.json','w'),indent=2)

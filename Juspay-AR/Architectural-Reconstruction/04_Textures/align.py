import numpy as np,cv2 as c
c.setNumThreads(1)
def read(t):return c.imread('01_Source_Analysis/%s.0_2816.jpg'%t)
def match(t,u):
 def sift(i):
  im=c.resize(read(i),(1600,900))
  return c.SIFT_create(contrastThreshold=.016).detectAndCompute(c.cvtColor(im,c.COLOR_BGR2GRAY),None)
 a,d=sift(t);b,e=sift(u)
 pairs=[(a[m.queryIdx].pt,b[m.trainIdx].pt) for m,l in c.FlannBasedMatcher(dict(algorithm=1,trees=4),dict(checks=64)).knnMatch(d,e,k=2) if m.distance<.74*l.distance]
 x,y=np.float32(pairs).transpose(1,0,2)/2.5
 h,k=c.findHomography(x,y,c.USAC_MAGSAC,1.4)
 print(t,u,int(k.sum()),'of',len(x))
 return h
if __name__=='__main__':
 for a,b,pts in [(36,33,[[197,233],[419,117]]),(312,315,[[277,128],[401,63]]),(207,204,[[140,243],[338,127]]),(201,204,[[237,200],[359,231]]),(99,84,[[333,167],[469,155]]),(42,33,[[539,235]]),(327,315,[[604,139]])]:
  try:print(c.perspectiveTransform(np.float32([pts]),match(a,b)))
  except Exception as e:print(e)

from pathlib import Path
import numpy as np,cv2 as cv,random,math,json
from math import sin,cos,pi
from scipy.interpolate import CubicSpline
cv.setNumThreads(1)
rng=random.Random(212);rand=rng.uniform
src=Path('03_Geometry/scene.py').read_text()
exec(src[:src.index('frame(0,0,0,[0,11')])
ex=Path('03_Geometry/export.py').read_text()
exec(ex[:ex.index('P=json')])
colors.update(glass='f6fffa',mist='e5f0ef',etch='e9efed',steel='cececa',chrome='dfdcd7',brass='bd9154',tank='d5090b',rubber='191820',soil='3d2b1e',fern='437330',lime='78983b',forest='244c20',sage='92b59a',taupe='84786c',stone='b5aca3',linen='e1d5bd',ink='142640',amber='ff8a24',wood='95694a',silk='efeadf',tile='d2d0c8',slate='969799',larch='dcae79',tube='ffebe0',metal='b4b1ac',sand='e5b489',opal='fff4e6')
root=Path('V3');maps=root/'Lift/maps'
def crop(m,t,quad,w,h,office=False):
 p=Path('01_Source_Analysis') if office else Path('V2/Lift/frames')
 im=cv.imread(str(p/f'{t}.0_2816.jpg'))
 T=cv.getPerspectiveTransform(np.float32(quad)*4.4,np.float32([[0,0],[w,0],[w,h],[0,h]]))
 img=cv.warpPerspective(im,T,(w,h),flags=cv.INTER_CUBIC)
 cv.imwrite(str(maps/(m+'.jpg')),img);return img
crop('Travertine',60,[(278,73),(535,99),(568,351),(265,352)],1024,900)
crop('Breccia',60,[(82,52),(270,73),(258,350),(22,351)],768,1000)
crop('Marble',150,[(45,4),(114,3),(138,349),(60,350)],332,1232)
crop('Stairs',150,[(447,21),(498,22),(496,119),(446,126)],260,400)
crop('Mountains',216,[(69,1),(541,1),(542,321),(69,321)],1600,1200)
crop('Electric',312,[(374,1),(582,1),(581,127),(371,110)],904,512)
crop('Veneer',396,[(438,158),(592,178),(551,219),(384,193)],640,380)
crop('Jacquard',414,[(20,7),(141,15),(141,93),(20,92)],500,360)
crop('IrisPrint',120,[(131,9),(206,4),(210,144),(138,159)],360,544,True)
def pathmap(m):
 a=maps/(m+'.jpg')
 return a if a.exists() else Path('04_Textures/'+m+('.png' if m=='Juspay' else '.jpg'))
S=json.load(open('01_Source_Analysis/inventory.json'))
skip='Extinguisher|Tank cap|Foot|Valve|Lever|Hose|Nozzle|Hose elbow|Band|Stand|Caution|Foliage|Pot|Checker|Film|Etching|Iris motif|Coffee top|Leg'.split('|')
S=[o for o in S if o['name'] not in skip and not(o['center'][0]>2.08 and o['group']=='Inferred') and not(o['name'] in ['Base','Back','Cushion'] and o['center'][1]>1.42)]
lights=[l for l in json.load(open('03_Geometry/lights.json')) if l[0]<2.08]
wrap={};custom={};group='Fittings'
def mesh(n,m,f):
 xyz=np.array(f).reshape(-1,3,3);norm=np.cross(xyz[:,1]-xyz[:,0],xyz[:,2]-xyz[:,0]);length=np.linalg.norm(norm,axis=1);ok=length>1e-10
 xyz=xyz[ok].reshape(-1,3);N=np.repeat(norm[ok]/length[ok,None],3,0)
 center=(xyz.max(0)+xyz.min(0))/2;size=xyz.ptp(0) if hasattr(xyz,'ptp') else np.ptp(xyz,axis=0)
 key='M'+str(len(custom));custom[key]=(xyz-center,N)
 b(n,*center,*np.maximum(size,.0001),m,group,0,key)
def grid(p):
 p=np.array(p);a=p[:-1,:-1];c=p[1:,1:];return np.stack([a,p[:-1,1:],c,a,c,p[1:,:-1]],2).reshape(-1,3,3)
def tube(pts,r,k=7,steps=0):
 p=np.array(pts,float)
 if steps:p=CubicSpline(range(len(p)),p)(np.linspace(0,len(p)-1,steps))
 t=np.gradient(p,axis=0);t/=np.linalg.norm(t,axis=1)[:,None];u=np.eye(3)[np.argmin(abs(t[0]))];out=[]
 for h,v in zip(p,t):
  u=u-v*(u@v);u/=np.linalg.norm(u);w=np.cross(v,u);out.append([h+r*(u*cos(a)+w*sin(a)) for a in np.linspace(0,2*pi,k+1)])
 return grid(out)
def lathe(n,m,x,y,z,profile,k=40):
 mesh(n,m,grid([[(x+r*cos(a),y+r*sin(a),z+h) for a in np.linspace(0,2*pi,k+1)] for h,r in profile]))
def plant(x,y,z=0,s=1,palm=False):
 lathe('Glazed planter','silk' if s>.6 else 'sage',x,y,z,[(a*s,b*s) for a,b in [(0,.005),(0,.097),(.018,.109),(.09,.13),(.24,.146),(.267,.146),(.27,.142),(.269,.131),(.222,.128)]])
 rod('Soil',x,y,z+.231*s,.255*s,.023*s,'soil',group)
 F=[[],[],[]];stems=[]
 def blade(p,a,L,w,rise,droop):
  u=np.array([cos(a),sin(a),0]);v=np.array([-u[1],u[0],0]);q=[]
  for t in np.linspace(0,1,7):
   mid=p+u*L*t+[0,0,rise*t-droop*t*t];wid=w*(.002+sin(pi*t)**.72)*(1.4-.78*t)
   q.append([mid+v*wid*h+[0,0,abs(h)*wid*.34] for h in [-1,0,1]])
  F[rng.choice([0,0,1,2])].extend(grid(q))
 for j in range(11 if palm else 8):
  a=j*2.4;u=np.array([cos(a),sin(a),0]);p=np.array([x,y,z+.23*s])+u*.042*s
  L=s*rand(.18,.54) if palm else s*rand(.04,.16);H=s*rand(.35,.92)
  def stem(t):return p+L*t*t*u+[0,0,H*t*(1.78-.86*t)]
  stems.extend(tube([stem(t) for t in np.linspace(0,1,9)],s*.0045,5))
  for t in np.linspace(.32,1,14 if palm else 6):
   for signum in [-1,1]:
    blade(stem(t),a+signum*rand(.62,1.48),s*rand(.10,.21)*(1.3-.48*t),s*(.012 if palm else rand(.035,.068)),s*rand(.005,.11),s*rand(.08,.19))
 mesh('Branching stems','forest' if palm else 'wood',stems)
 for m,f in zip(['fern','forest','lime'],F):mesh('Arched pinnae' if palm else 'Folded leaves',m,f)
def fire(x,y,angle,ref):
 frame(x,y,angle,ref)
 lathe('Powder cylinder','tank',0,0,0,[(.025,.001),(.026,.059),(.032,.073),(.047,.081),(.055,.082),(.46,.082),(.481,.08),(.497,.074),(.512,.061),(.522,.041),(.525,.02),(.53,.019)])
 for z,d,h,m in [(.033,.169,.048,'rubber'),(.432,.165,.03,'ink'),(.535,.048,.024,'brass'),(.561,.031,.028,'chrome')]:rod('Collar',0,0,z,d,h,m,group)
 rod('Outlet',0,0,.55,.027,.092,'brass',group,'x')
 for z,m in [(.576,'rubber'),(.599,'tank')]:mesh('Squeeze lever',m,tube([(-.014,0,.57),(.018,0,z),(.122,0,z+.006)],.011,10))
 mesh('Braided hose','rubber',tube([(-.044,0,.55),(-.108,-.01,.539),(-.133,-.032,.45),(-.112,-.045,.29),(-.107,-.032,.16)],.011,12,26))
 lathe('Discharge tip','rubber',-.107,-.032,.069,[(0,.023),(.008,.023),(.068,.014),(.102,.014)])
 mesh('Pin ring','chrome',tube([(.037+.016*cos(a),-.019,.566+.016*sin(a)) for a in np.linspace(0,2*pi,28)],.0017))
 for y,d,m in [(-.032,.043,'brass'),(-.039,.036,'paper')]:rod('Manometer',0,y,.554,d,.009,m,group,'y')
 mesh('Indicator','red',tube([(0,-.044,.554),(.007,-.044,.565)],.001))
 for z,dia,h,m in [(.08,.174,.016,'rubber'),(.41,.165,.012,'ink'),(.022,.19,.022,'steel'),(.06,.179,.011,'chrome'),(.498,.134,.005,'tank')]:rod('Retaining hoop',0,0,z,dia,h,m,group)
 for signum in [-1,1]:
  mesh('Cradle','graphite',tube([(signum*.086,.03,.012),(signum*.087,.03,.169),(signum*.084,.014,.247)],.006,8))
  for u in [-.087,.087]:
   b('Safety chevron',u,.11*signum,.014,.079,.044,.002,'yellow',group,0)
   S[-1]['yaw']=angle+signum*33
 for j in range(12):
  a=2*pi*j/12;rod('Dial tick',.014*cos(a),-.044,.554+.014*sin(a),.0018,.0015,'ink',group,'y')
 rod('Ferrule',-.056,0,.55,.025,.031,'chrome',group,'x')
 mesh('Inspection seal','yellow',tube([(.044,-.018,.563),(.072,-.043,.508),(.08,-.024,.433)],.0017,6,12))
 # Independent cylindrical UVs for the real printed label
 ang=np.linspace(-1.16,1.21,45);h0=.109;h1=.401
 mesh('Cylinder wrap','CylinderLabel',grid([[(.0833*sin(a),-.0833*cos(a),v) for a in ang] for v in [h0,h1]]))
 wrap[S[-1]['shape']]=grid([[(t,1-v,0) for t in np.linspace(0,1,45)] for v in [0,1]]).reshape(-1,3)[:,:2]
 b('Stand',0,0,.006,.29,.28,.012,'rubber',group)
fire(1.87,1.23,-22,[270,282]);fire(.605,-7.14,-90,[350])
# Ceramic frit on the corridor side of each pane
for o in S.copy():
 if o['material']!='glass' or o['name']=='Glazed gate':continue
 frame(*o['center'][:2],o['yaw'],o['seconds']);w=o['size'][0];f=[]
 for z,scale in [(.687,.056),(.78,.106),(.874,.056)]:
  count=max(1,round(w/scale));step=(w-.012)/count
  for j in range(count):
   x=-step*count/2+j*step
   for a,d,c,e in [(0,0,.16,1),(0,.84,.84,1),(.68,.32,.84,1),(.34,.32,.84,.48),(.33,0,.49,.48),(.33,0,1, .16)]:
    f.extend(grid([[(x+step*t,-.0072,z+scale*(v-.5)) for t in [a,c]] for v in [d,e]]))
 mesh('Key pattern film','etch',f)
frame(0,0,0,[120,129])
for i in range(6):b('Iris wall print',-3.39+i*.5,-1.999,1.79,.5,.008,1.68,'IrisPrint','Decorations')
for i in range(42):b('Tongue and groove',-3.61+i*.071,-1.988,.473,.07,.019,.946,'larch','Decorations')
b('Capping',-2.14,-1.96,.953,3,.052,.035,'honey')
frame(0,0,0,[171,174,177])
b('Sofa plinth',-4.23,3.09,.157,1.93,.73,.247,'taupe',group,.04)
for x in [-4.665,-3.795]:
 b('Seat cushion',x,3.045,.378,.86,.696,.196,'linen',group,.08)
 b('Back pillow',x,3.345,.681,.864,.207,.545,'linen',group,.085)
for x in [-5.16,-3.3]:b('Arm bolster',x,3.05,.398,.158,.74,.555,'linen',group,.066)
for x,y,h in [(-3.88,2.23,.45),(-3.475,2.04,.365)]:
 b('Tray top',x,y,h,.386,.386,.019,'Veneer' if h>.4 else 'trim',group)
 for i in [-.186,.186]:
  for j in [-.186,.186]:rod('Tubular frame',x+i,y+j,h/2,.012,h,'trim',group)
  for z in [.012,h+.04]:
   rod('Tray rail',x+i,y,z,.011,.38,'trim',group,'y');rod('Tray rail',x,y+i,z,.011,.38,'trim',group,'x')
  for j in [-.186,.186]:rod('Support',x+i,y+j,h+.02,.011,.04,'trim',group)
plant(-3.92,2.14,.46,.39);plant(-3.78,2.32,.46,.29)
for i,m in enumerate(['ink','paper','wood','paper']):b('Journal',-3.48,2.03,.385+.022*i,.22,.28,.021,m,group);S[-1]['yaw']=i*4
for x,y in [(-5.65,2.3),(-8.4,2.38),(-8.33,-.78),(1.92,-7.6),(-1.88,-10.85),(1.91,-12.85)]:
 frame(x,y,0,[174,350,354]);b('Work surface',0,0,.744,2.04 if y>0 or x<-5 else 1.19,.59,.041,'larch',group,.012)
 for i in [-.51,.51]:
  for j in [-.24,.24]:rod('Desk post',i,j,.362,.037,.724,'black',group)
 b('Screen',0,.14,1.094,.49,.041,.296,'rubber',group,.015);rod('Neck',0,.14,.88,.043,.25,'steel',group)
 b('Task seat',0,-.491,.474,.49,.477,.088,'black',group,.041)
 b('Mesh back',0,-.69,.759,.47,.062,.481,'taupe',group,.022)
 rod('Gas lift',0,-.491,.247,.055,.421,'steel',group)
 for a in np.arange(5)*2*pi/5:
  q=(.273*cos(a),-.491+.273*sin(a),.06);mesh('Caster arm','rubber',tube([(0,-.491,.106),q],.017));ball('Caster',*q,.088,'black',group)
for x in [-1.72,1.72]:
 for y in [-6.4,-9.55,-12.4,-14.55]:
  frame(x,y,0,[350,354]);b('Office light',0,0,2.627,.36,.95,.035,'opal');lights.append([x,y,2.5,46])
for x in [-6.1,-8.3,-9.8]:
 frame(x,0,0,[144,171]);b('Office mullion',0,2.47,1.31,.04,1.97,2.62,'ivory')
# Rectified faces are mapped on the physical front only.
for m,t,quad,w,h in [
 ('KeySwitch',402,[(44,222),(69,221),(70,263),(45,263)],128,192),
 ('BreakGlass',402,[(77,225),(113,225),(113,260),(78,261)],180,180),
 ('Reader',393,[(584,169),(598,169),(598,196),(584,196)],80,152),
 ('Release',393,[(607,174),(632,174),(631,197),(607,197)],124,120),
 ('Chime',399,[(462,92),(536,91),(535,128),(463,131)],320,166),
 ('Instructions',402,[(401,57),(473,54),(475,169),(406,170)],306,445)]:
 crop(m,t,quad,w,h,True)
im=cv.imread(str(root/'Office/frames/283.2_2816.jpg'))
# Inverse projection of the cylindrical wrap from four pairs of corner marks
rows=np.float32([[324,194,278,247],[343,225,287,279],[362,236,306,289],[388,242,329,293],[400,242,351,286]])
coord=CubicSpline(np.linspace(0,1,len(rows)),rows)(np.linspace(0,1,440))
t=np.linspace(0,1,364)[:,None,None];uv=4.4*((1-t)*coord[:,:2]+t*coord[:,2:])
cv.imwrite(str(maps/'CylinderLabel.jpg'),cv.remap(im,np.float32(uv),None,cv.INTER_CUBIC))
colors.update(graphite='292c2d',meshcloth='45474a',lcd='152128',enamel='e0dfd9',satin='828784',canvas='dbcab7',led='e80b13',webbing='252525')
frame(0,0,0,[393,402])
for x,face,w,h,mat in [(-.653,'KeySwitch',.063,.106,'satin'),(-.559,'BreakGlass',.087,.087,'tank'),(.68,'Reader',.051,.102,'graphite'),(.785,'Release',.089,.087,'green')]:
 y=1.388 if x<0 else 1.42
 b('Mount recess',x,y-.004,1.123,w+.01,.009,h+.01,'enamel','Doors',.002)
 b('Bevel housing',x,y-.024,1.123,w,.036,h,mat,'Doors',.006)
 b(face,x,y-.0423,1.123,w-.004,.001,h-.004,face,'Doors',0)
 if face=='KeySwitch':
  rod('Switch bezel',x,y-.046,1.122,.023,.007,'chrome','Doors','y')
  b('Key slot',x,y-.05,1.122,.012,.001,.003,'rubber','Doors')
 if face=='Reader':b('Status strip',x,y-.0435,1.169,.022,.001,.003,'led','Doors')
 if face=='BreakGlass':b('Reset lip',x,y-.044,1.087,.061,.005,.005,'rubber','Doors')
b('Alarm grille',.34,1.358,2.245,.179,.002,.084,'Chime','Doors')
b('Maglock',.338,1.369,2.069,.224,.032,.041,'satin','Doors',.004)
b('Lock indicator',.261,1.352,2.058,.013,.002,.005,'green','Doors')
for x in [-.318,.478]:
 rod('Pivot washer',x,1.341,1.139,.024,.013,'satin','Doors','y')
 b('Slot',x,1.333,1.139,.003,.002,.013,'rubber','Doors')
for o in S.copy():
 if o['name'] in ['Rule','Access control','Socket']:S.remove(o)
 elif o['name']=='Schedule':o['material']='Instructions'
 elif o['name'].endswith('stretcher'):o['material']='canvas'
 elif o['name']=='Outlet plate':
  frame(*o['center'][:2],o['yaw'],o['seconds'])
  b('Outlet surround',0,-.006,0.27,.069,.005,.063,'enamel','Structure',.002)
  for x,z,d0 in [(0,.282,.009),(-.012,.263,.006),(.012,.263,.006)]:
   rod('Socket rim',x,-.009,z,d0+.003,.002,'satin','Structure','y')
   rod('Socket core',x,-.0103,z,d0,.001,'rubber','Structure','y')
 elif o['name']=='Work surface':
  x,y,z=o['center'];frame(x,y,0,[350,354])
  b('Desk edge',0,0,.723,o['size'][0]-.008,.585,.009,'wood',group)
  o['material']='Veneer'
  b('Monitor surround',0,.116,1.094,.47,.01,.276,'graphite',group,.004)
  b('Display',0,.109,1.099,.456,.005,.25,'lcd',group,.002)
  b('Footplate',0,.135,.773,.225,.16,.014,'satin',group,.006)
  b('Cable slot',.351,.222,.766,.078,.036,.004,'graphite',group)
  mesh('Braided lead','rubber',tube([(.1,.173,1.02),(.19,.23,.837),(.351,.222,.763)],.004,6,14))
  b('Keyboard',-.054,-.114,.772,.357,.129,.015,'graphite',group,.005)
  for i in range(5):b('Keys',-.054,-.162+.024*i,.782,.343,.021,.008,'meshcloth',group,.002)
  b('Mouse',.226,-.14,.781,.062,.11,.042,'graphite',group,0,'sphere')
  for i in [-1,1]:
   mesh('Armrest','graphite',tube([(i*.183,-.5,.453),(i*.257,-.49,.516),(i*.253,-.465,.652)],.016,8,11))
   b('Arm pad',i*.251,-.483,.662,.058,.227,.029,'rubber',group,.012)
  def curve(t,z0):return (t*.222,-.737+.054*t*t+.027*cos(6*z0),z0-.044*t*t)
  for z0 in [.539,.603,.977]:mesh('Lumbar support','graphite',tube([curve(t,z0) for t in np.linspace(-1,1,17)],.018))
  for i in [-1,1]:mesh('Upright','graphite',tube([curve(i,h) for h in np.linspace(.49,.977,12)],.017))
  mesh('Chair fabric','meshcloth',grid([[curve(t,z0) for t in np.linspace(-1,1,19)] for z0 in np.linspace(.539,.977,12)]))
  b('Drawer body',.39,.057,.292,.301,.427,.558,'graphite',group,.009)
  for i in range(3):
   b('Drawer front',.39,-.163,.119+.179*i,.292,.018,.171,'meshcloth',group,.004)
   b('Pull rail',.39,-.18,.168+.179*i,.171,.022,.011,'satin',group)
 elif o['name']=='Mesh back':S.remove(o)
 elif o['name']=='Task seat':o['material']='meshcloth'

office=len(S)
group='Lift lobby'
frame(0,0,0,[378,396,480,528])
# Vestibule x 2.16..9.16, y -.29..1.71. Bank x 7.16..9.16
for j in range(14):
 for k in range(4):b('Checker',2.41+j*.5,-.04+k*.5,-.026,.499,.499,.05,'slate' if (j+k)%2 else 'silk',group,.0008)
b('Lobby ceiling',5.66,.71,2.7,7,2,.1,'chalk',group)
for y in [-.15,1.56]:b('Gate reveal',2.14,y,1.325,.1,.31,2.65,'chalk',group)
for x,w in [(2.375,.43),(4.69,.21),(6.79,.74),(8.89,.54)]:
 b('Recess return',x,-.681,1.325,w,.79,2.65,'ivory',group)
for x,w in [(3.5875,1.995),(5.6075,1.625)]:
 b('Booth panel',x,-.995,1.325,w,.11,2.65,'wood',group)
 b('Geometric upholstery',x,-.931,1.22,w,.015,1.87,'Jacquard',group)
 b('Overhead box',x,-.644,2.391,w,.712,.518,'taupe',group)
 b('Seat base',x,-.63,.19,w,.65,.38,'Veneer',group)
 b('Leather bench',x,-.61,.431,w-.006,.662,.109,'taupe',group,.043)
 b('Padded back',x,-.879,.701,w-.008,.122,.461,'taupe',group,.045)
 b('Oak laptop table',x,-.091,.668,.476,.467,.028,'Veneer',group,.005)
 for i in [-.222,.222]:
  b('Cantilever',x+i,.129,.331,.017,.017,.655,'black',group)
  for z in [.011,.648]:b('Table rail',x+i,-.097,z,.017,.47,.016,'black',group)
 for z in [.011,.648]:b('Table rail',x,.129,z,.46,.017,.016,'black',group)
for x,w in [(2.49,.66),(6.37,1.58)]:
 b('Hall return',x,1.755,1.325,w,.09,2.65,'chalk',group)
b('Map mount',6.41,1.689,1.51,.38,.022,.31,'paper',group)
for x in [6.24,6.58]:
 for z in [1.38,1.64]:rod('Standoff',x,1.67,z,.016,.024,'steel',group,'y')
for i in range(3):
 x=3.28+.92*i;glass_y=1.71
 b('Sliding pane',x,glass_y,1.17,.908,.012,2.34,'glass',group)
 for j,h in enumerate([.035,.065,.098,.157,.45,.156,.1,.071,.04]):
  z=[.52,.602,.723,.885,1.23,1.575,1.74,1.87,1.968][j]
  b('Sandblast stripe',x,1.701,z,.901,.003,h,'mist',group,0)
 for u in [-.45,.45]:b('Slider stile',x+u,1.71,1.17,.023,.06,2.34,'trim',group)
 for z in [.022,2.318]:b('Slider track',x,1.71,z,.92,.07,.044,'steel',group)
rod('Slider grip',4.55,1.642,1.037,.025,.61,'chrome',group)
for z in [.77,1.304]:rod('Grip fastener',4.55,1.678,z,.02,.072,'chrome',group,'y')
b('Head',4.2,1.75,2.496,2.76,.1,.308,'chalk',group)
backing(2.82,5.58,0.01+3.11,'Marble')
# move inferred return to the back of slider
for o in S[-5:]:o['center'][1]+=1.71
lights[-1][1]+=1.71
plant(2.62,1.46,0,.74,True)
frame(0,0,0,[294,312,336,588,600])
b('Electric feature',7.89,-.353,1.325,1.46,.126,2.65,'Mountains',group)
from skimage.morphology import skeletonize
art=cv.imread(str(maps/'Electric.jpg'));mask=(art[:,:,1]>159)&(art[:,:,2]>192)
mask[480:]=False;mask[450:,550:]=False
pts=set(zip(*np.where(skeletonize(cv.morphologyEx(mask.astype('uint8'),cv.MORPH_CLOSE,np.ones((4,4),np.uint8))))))
f=[]
while pts:
 path=[pts.pop()]
 for j in range(2):
  path.reverse()
  while True:
   y,x=path[-1];q=next(((y+i,x+k) for i,k in [(0,1),(0,-1),(1,0),(-1,0),(-1,-1),(1,1),(1,-1),(-1,1)] if (y+i,x+k) in pts),None)
   if q is None:break
   path.append(q);pts.remove(q)
 if len(path)>6:
  pp=[(7.89-(x-425)*.00177,-.246,1.55-(y-263)*.00177) for y,x in path[::3]]
  if len(pp)>2:f.extend(tube(pp,.0056,7))
mesh('Stay Electric tubing','tube',f)
crop('Coir',594,[(300,247),(394,216),(491,307),(364,352)],416,384)

for x,s in [(7.38,.92),(7.72,.81),(8.35,1.01)]:plant(x,-.067,0,s)
b('Entry mat',8.498,.822,.006,1.291,1.48,.012,'Coir',group)
frame(9.16,.71,-90,[588,600,618])
glass(-1,-.55);glass(-.55,.55,1);glass(.55,1)
backing(-1,1,2.18,'ivory')
for x in [-.61,0,.64]:
 lathe('Shade','black',x,1,2.13,[(0,.148),(.016,.14),(.048,.042),(.073,.026)])
for x in [-.7,-.35,0,.35,.7]:
 b('Lockers',x,1.97,1.052,.342,.33,2.10,'taupe',group)
 b('Latch',x+.115,1.794,1.1,.022,.018,.137,'black',group)
rod('Pipe',0,1.39,2.463,.047,1.98,'tank',group,'x')
b('Directory',.32,-.013,1.57,.336,.009,.266,'wood',group)
for i in range(8):b('Lettering',.3,-.019,1.677-.029*i,.24 if i%2 else .19,.003,.007,'ink',group)
for j in range(6):
 f=[];z=.17+j*.227;r=.395-j*.052
 for a in np.arange(40)*pi/20:
  t=rand(.83,1.11)*r
  f.append([[.36,1.1,z+.43],[.36+t*cos(a),1.1+t*sin(a),z],[.36+t*cos(a+.22),1.1+t*sin(a+.22),z+.03]])
 mesh('Seasonal fir','forest',f)
 for a in np.arange(6)*pi/3+j:ball('Bauble',.36+r*cos(a),1.1+r*sin(a),z+.04,.063,rng.choice(['tank','chrome','brass']),group)

for x in [-.61,0,.64]:
 ball('Entry pendant',x,1,2.06,.182,'opal',group);rod('Drop',x,1,2.35,.009,.58,'black',group)
rod('Pull',-.445,-.071,1.08,.025,.8,'chrome',group)
frame(0,0,0,[0,120,174,216,294])
for j in range(10):
 for k in range(3):b('Porcelain',7.4933+k*2/3,2.04+j*.66,-.022,.6655,.659,.042,'silk',group,.0007)
b('Lift soffit',8.16,5.01,2.7,2,6.6,.1,'chalk',group)
b('Lintel',8.16,1.735,2.49,2,.09,.32,'chalk',group)
for x,y,ang,w in [(8.16,8.31,0,2),(9.16,5.01,-90,6.6)]:
 frame(x,y,ang,[0,216,282])
 for i in range(round(w/2)):
  xx=-w/2+(i+.5)*w/round(w/2)
  b('Sunset mural',xx,.04,1.768,w/round(w/2),.08,1.764,'Mountains',group)
  b('Sandstone dado',xx,.038,.44,w/round(w/2),.076,.89,'honey',group)
  b('Kick strip',xx,-.004,.027,w/round(w/2),.009,.054,'steel',group)
frame(9.16,5.01,-90,[0,282,294])
exec((root/'sign.inc').read_text(), globals().copy())
from PIL import ImageFont,ImageDraw
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf',230)
for i in range(3):
 frame(7.16,2.81+2.2*i,90,[0,60,120,150,174])
 for a in [-1,1]:
  b('Steel landing door',a*.264,.176,1.089,.525,.041,2.178,'metal',group,.004)
  b('Marble reveal',a*.601,.083,1.105,.141,.25,2.21,'Marble',group)
  b('Jamb',a*.536,.137,1.085,.024,.059,2.17,'chrome',group)
  for z,h,m in [(.38,.76,'Travertine'),(.815,.11,'Marble'),(1.29,.84,'Breccia'),(1.77,.12,'Marble'),(2.077,.494,'Travertine'),(2.487,.326,'chalk')]:
   b('Stone pier',a*.885,.053,z,.43,.105,h,m,group,.001)
 b('Header',0,.081,2.255,1.34,.25,.18,'Marble',group)
 b('Pelmet',0,.052,2.495,1.34,.104,.31,'chalk',group)
 b('Threshold',0,.092,.007,1.075,.212,.015,'steel',group)
 for y in [.045,.07,.095]:b('Door track',0,y,.016,1.04,.006,.002,'rubber',group)
 for x,z,w,h,label,mat in [(0,2.248,.32,.093,'FIRE LIFT P1' if i==0 else 'P'+str(i+1),'red' if i==0 else 'ink'),(.602,1.322,.124,.121,'3','black')]:
  b('Plaque',x,-.056,z,w,.017,h,mat,group)
  pic=Image.new('RGB',(512,160) if w>.2 else (160,160),'#b52822' if mat=='red' else '#161922')
  ImageDraw.Draw(pic).text((pic.width/2,80),label,font=font.font_variant(size=70 if len(label)>3 else 117),fill='white',anchor='mm')
  name=label.replace(' ','');pic.save(maps/(name+'.jpg'));sign(name,x,-.067,z,w,h)
 b('Indicator housing',-.8,-.039,1.32,.144,.078,.651,'rubber',group,.008)
 b('Call plate',-.8,-.082,1.21,.111,.012,.38,'metal',group)
 for z in [1.135,1.231]:rod('Push button',-.8,-.092,z,.043,.011,'chrome',group,'y')
 for z in [1.487,1.515,1.543]:b('LED',-.8,-.082,z,.039,.005,.005,'amber',group)
 sign('Stairs',-1.014,-.008,1.428,.165,.28)
frame(0,0,0,[0,120,222,228])
plant(7.427,3.93,0,.94,True);plant(7.418,6.085,0,1.02);plant(7.68,8.04,0,1.01,True)
fire(7.35,7.926,58,[222,228])
for x,y in [(8.16,.79),(8.16,3.56),(8.16,6.73),(5.39,.72),(3.43,.72)]:
 frame(x,y,0,[0,528,552])
 rod('Rose',0,0,2.633,.094,.033,'rubber',group)
 for i in range(6):mesh('Chain link','black',tube([(.014*cos(a)*(i%2),.014*cos(a)*(1-i%2),2.604-i*.035+.026*sin(a)) for a in np.linspace(0,2*pi,17)],.0027,5))
 lathe('Lantern crown','rubber',0,0,0,[(2.321,.126),(2.333,.128),(2.374,.065),(2.404,.048),(2.417,.018)],6)
 lathe('Milk glass','opal',0,0,0,[(2.085,.062),(2.32,.117)],6)
 lathe('Finial','black',0,0,0,[(2.014,.005),(2.03,.037),(2.067,.031),(2.079,.074),(2.101,.074)],6)
 for a in np.arange(6)*pi/3:mesh('Lantern rib','black',tube([(.067*cos(a),.067*sin(a),2.088),(.121*cos(a),.121*sin(a),2.327)],.008))
 lights.append([x,y,2.19,39])
for x,y in [(8.75,2.55),(7.54,5.19),(8.71,7.84),(6.65,.63)]:
 frame(x,y,0,[528]);rod('Downlight',0,0,2.64,.09,.019,'opal',group);lights.append([x,y,2.53,26])
for o in S:
 if o['material']=='glass':o['material']='mist'
 if o['name']=='Sandblast stripe':o['material']='etch'
 if o['name']=='Sandstone dado':o['material']='limestone'
colors.update(limestone='dfc796',mist='e6eeec')
lights.extend([[-3.86,2.33,2.12,34],[8.13,.31,2.45,24],[1.67,.69,2.42,14]])
for o in S[office:]:o['group']='Lift / '+o['group']
json.dump(S,open(root/'inventory.json','w'),indent=1)
json.dump(lights,open(root/'lights.json','w'))
nav=json.load(open('08_Navigation_Data/navigation.json'))
nav['areas'].update(booths=[2.16,.22,9.16,1.71],lifts=[7.16,1.71,9.16,8.31])
nav['bounds'] += [[2.16,1.71,7.16,1.71],[2.16,-.29,9.16,-.29],[9.16,-.29,9.16,8.31],[7.16,1.71,7.16,8.31],[7.16,8.31,9.16,8.31],[2.16,-.29,2.16,1.71],[7.16,7.74,7.9,8.31],[2.42,1.32,2.83,1.71]]+[[7.16,y-.19,7.62,y+.19] for y in [3.93,6.085]]
nav['pins'].update({'Lift P1':[7.16,2.81,1.48,0],'COWRKS':[9.15,5.01,1.54,282],'Booths':[3.58,-.46,1.02,396]})
json.dump(nav,open(root/'navigation.json','w'),indent=2)
ex=ex[ex.index('def save('):ex.index("save('walk'")].replace('05_Final_Model/','V3/').replace("if s=='box':","if s in custom:xyz,N=custom[s]\n   elif s=='box':").replace("Path('04_Textures/'+m+'.'+ext)",'pathmap(m)').replace("if alpha<1 or m=='Juspay':", """if m in ['Carpet','Cross']:p['baseColorFactor']=[.57,.61,.68,1]
  if m in ['glass','mist']:
   D['extensionsUsed']=['KHR_materials_transmission','KHR_materials_ior']
   p['baseColorFactor'][3]=1;p['roughnessFactor']=.035 if m=='glass' else .305
   a['extensions']=dict(KHR_materials_transmission=dict(transmissionFactor=.99 if m=='glass' else .91),KHR_materials_ior=dict(ior=1.5))
  if m=='Marble':p['baseColorFactor']=[.75,1,1,1]
  if m=='led':a['emissiveFactor']=[1,.018,.01]
  if m=='tube':a['emissiveFactor']=[.56,.32,.18]
  if m=='metal':p.update(metallicFactor=.49,roughnessFactor=.68)
  if m in ['chrome','brass']:p.update(metallicFactor=.91,roughnessFactor=.145)
  if m=='signage':p.update(metallicFactor=.02,roughnessFactor=.57)
  p['roughnessFactor']=dict(tank=.24,silk=.29,slate=.33,Marble=.24,Breccia=.37,Travertine=.35,Mountains=.34,taupe=.52,fern=.38,forest=.39,lime=.39,Veneer=.44).get(m,p['roughnessFactor'])
  if m in ['etch','Juspay']:""")
ex=ex.replace("   cache[key]=", "   if s in wrap:uv=wrap[s]\n   cache[key]=")
exec(ex)
save('Powai',S); save('Lifts',S[office:]+[o for o in S[:office] if o['seconds'] in [[156,225,274],[225,264]]]);save('Office',S[:office]);save('walkthrough',S,True)

import math,json
P=json.load(open('02_Floor_Plan/layout.json'))
S=[];lights=[];H=2.65
def frame(x,y,a,ref):
 global X,Y,A,R
 X,Y,A,R=x,y,a,ref
def at(u,v):
 a=math.radians(A);return round(X+math.cos(a)*u-math.sin(a)*v,5),round(Y+math.sin(a)*u+math.cos(a)*v,5)
def b(n,x,y,z,w,d,h,m,g='Structure',r=.003,shape='box'):
 S.append(dict(name=n,group=g,center=[*at(x,y),z],size=[w,d,h],yaw=A,material=m,edge=r,shape=shape,seconds=R,status='inferred' if g=='Inferred' else 'estimated'))
def rod(n,x,y,z,d,h,m='steel',g='Structure',axis='z'):b(n,x,y,z,d,d,h,m,g,.001,axis)
def ball(n,x,y,z,d,m,g='Structure'):b(n,x,y,z,d,d,d,m,g,0,'sphere')
def sign(n,x,y,z,w,h,m=None):b(n,x,y,z,w,.006,h,m or n,'Signs',.001)
def lamp(x,y,t):
 frame(x,y,0,t)
 rod('Canopy',0,0,H-.015,.105,.03);rod('Stem',0,0,H-.096,.012,.155);rod('Socket',0,0,H-.16,.048,.072)
 ball('Opal pendant',0,0,H-.323,.26,'opal')
 lights.append([x,y,H-.335,33])
def wall(l,u):
 x=(u+l)/2;w=u-l
 for z,h,m in [(.54,1.08,'sand'),(1.865,1.57,'chalk')]:b('Dado' if z<1 else 'Plaster',x,.055,z,w,.11,h,m,'Walls',.0005)
 b('Skirting',x,-.006,.025,w,.012,.05,'trim')
def art(n,x,w,h,col):
 b(n+' stretcher',x,-.023,1.42,w,.046,h,col,'Decorations',.004)
 b(n,x,-.047,1.42,w-.004,.003,h-.004,n,'Decorations',.0006)
 sign('Caption',x-w/2-.115,-.005,.98,.124,.082,'Label' if n=='Balcony' else 'paper')
 b('Outlet plate',x+w/2+.15,-.005,.27,.082,.01,.075,'trim')
 for k in [-1,1]:rod('Socket',x+w/2+.15+k*.011,-.011,.27,.006,.003,'black',axis='y')
def glass(l,u,door=False,frost=False,bar=False):
 x=(l+u)/2;w=u-l
 b('Transom',x,.048,2.525,w,.096,.25,'chalk','Walls',.001)
 b('Glass leaf' if door else 'Glazing',x,.025,1.2,w-.028,.012,2.34,'mist' if frost else 'glass','Doors' if door else 'Glass',.001)
 for i in [l+.009,u-.009]:b('Mullion',i,.025,1.2,.018,.065,2.4,'black','Glass')
 for z in [.017,2.383]:b('Rail',x,.025,z,w-.036,.065,.034,'black','Glass')
 if bar:
  for z in [.73,.84,.95]:b('Etching',x,.017,z,w-.035,.002,.043,'etch','Glass',0)
 if door:
  p=l+.11 if door==1 else u-.11
  rod('Pull',p,-.071,1.08,.025,.8,'black','Doors')
  for z in [.79,1.37]:rod('Standoff',p,-.026,z,.022,.10,'black','Doors','y')
  for z in [.12,2.27]:b('Pivot',u-.05 if door==1 else l+.05,-.02,z,.06,.03,.084,'black','Doors')
def ext(x,y):
 rod('Extinguisher',x,y,.284,.16,.48,'red')
 for z in [.074,.494]:ball('Tank cap',x,y,z,.153,'red')
 rod('Foot',x,y,.026,.17,.05,'black');rod('Valve',x,y,.575,.041,.06)
 b('Lever',x+.03,y,.61,.125,.025,.023,'red')
 rod('Hose',x-.115,y,.36,.023,.42,'black');rod('Nozzle',x-.115,y,.147,.04,.09,'black')
 rod('Hose elbow',x-.064,y,.562,.022,.125,'black',axis='x')
 b('Band',x,y-.08,.31,.085,.006,.145,'paper')
 b('Stand',x,y,.006,.29,.29,.012,'black')
 for k in [-1,0,1]:b('Caution',x+k*.098,y-.124,.013,.05,.037,.002,'yellow',r=0)
def table(x,y):
 rod('Cafe pedestal',x,y,.36,.066,.72,'black','Furniture')
 rod('Cafe base',x,y,.022,.4,.04,'black','Furniture')
 rod('Cafe top',x,y,.738,.62,.04,'walnut','Furniture')
def bench(x,y,w,m):
 b('Base',x,y,.22,w,.57,.38,m,'Furniture',.035)
 b('Cushion',x,y,.45,w,.59,.107,m,'Furniture',.035)
 b('Back',x,y+.26,.72,w,.13,.56,m,'Furniture',.045)
def backing(l,u,d,m='chalk'):
 x=(l+u)/2
 b('Backdrop',x,d,1.325,u-l,.06,H,m,'Inferred')
 for z in [-.044,H+.044]:b('Return',x,d/2,z,u-l,d,.088,'stone' if z<0 else 'chalk','Inferred')
 for k in [l+.025,u-.025] if l!=.63 else [u-.025]:b('Reveal',k,d/2,1.325,.05,d-.11,H,'chalk','Inferred')
 lights.append([*at(x,d*.52),2.24,52])
frame(0,0,0,[0,11,113,350,414])
for i,(n,(x,y,u,v)) in enumerate(P['areas'].items()):
 b(n,(x+u)/2,(y+v)/2,-.045,u-x,v-y,.09,'Carpet','Floor',0)
 b('Soffit',(x+u)/2,(y+v)/2,H+.05,u-x,v-y,.1,'chalk','Ceiling',0)
for y in [-4.14,-5.54]:b('Transition',0,y,.002,1.28 if y==-4.14 else 1.54,.027,.004,'steel')
frame(-.63,-2.07,90,[33,36,42,72]);wall(-2.07,2.07);art('Boxers',0,1.32,.94,'blue')
frame(.63,-2.07,-90,[312,315,327]);wall(-2.07,2.07);art('Fans',0,1.29,.94,'pink')
frame(0,1.42,0,[204,228,393,402,405])
wall(-2.96,-.395);wall(.555,2.08);art('Balcony',-1.56,.58,1.04,'pink')
b('Lintel',.08,.055,2.395,.95,.11,.51,'chalk','Walls')
for x in [-.397,.557]:b('Jamb',x,.038,1.07,.054,.11,2.14,'trim','Doors')
b('Header',.08,.038,2.122,.905,.11,.047,'trim','Doors')
# vision cutout
for x,z,w,h in [(-.193,1.06,.35,2.08),(.353,1.06,.35,2.08),(.08,.659,.196,1.278),(.08,1.834,.196,.532)]:
 b('Emergency leaf',x,.062,z,w,.046,h,'Oak','Doors',.0008)
b('Vision panel',.08,.062,1.433,.196,.012,.27,'mist','Glass')
b('Light well',.08,.16,1.43,.3,.01,.4,'aqua','Inferred')
for x in [-.318,.478]:b('Panic bracket',x,-.017,1.14,.049,.116,.125,'steel','Doors',.011)
rod('Panic bar',.08,-.083,1.088,.022,.798,'steel','Doors','x')
rod('Handle',.463,-.054,.936,.017,.20,'steel','Doors')
for z in [.836,1.036]:rod('Mount',.463,-.008,z,.017,.10,'steel','Doors','y')
sign('Push',.08,.034,1.214,.55,.07);sign('Alarm',.08,.034,1.68,.144,.198)
sign('Schedule',.275,.034,1.43,.17,.29,'paper')
for i in range(18):b('Rule',.275,.030,1.55-i*.013,.14,.001,.002,'blue','Signs',0)
b('Closer',.36,-.008,2.096,.25,.067,.05,'steel')
b('Alarm speaker',.34,-.03,2.245,.18,.06,.084,'trim')
b('Call panel',-.605,-.015,1.84,.218,.03,1.62,'trim')
sign('Fire',-.605,-.034,1.42,.144,.193)
for x,m in [(-.65,'steel'),(-.56,'red'),(.684,'black'),(.79,'green')]:b('Access control',x,-.053,1.12,.077,.05,.09,m)
for i in range(14):b('Threshold',-.338+.064*i,.006,.01,.064,.065,.02,'yellow' if i%2 else 'black',r=0)
ext(1.87,-.19)
frame(2.08,.71,-90,[156,225,274])
for x in [-.6,.6]:wall(x-.11,x+.11)
for x in [-.47,.47]:b('Gate stile',x,.038,1.1,.065,.08,2.2,'trim','Doors')
for z in [.062,2.155]:b('Gate rail',0,.038,z,.88,.08,.09,'trim','Doors')
b('Glazed gate',0,.036,1.092,.88,.018,2.036,'glass','Glass')
b('Overdoor',0,.05,2.425,.98,.1,.45,'chalk','Walls')
rod('Gate pull',-.385,-.065,1.14,.026,.55,'steel','Doors')
for z in [.87,1.41]:rod('Mount',-.385,-.018,z,.025,.11,'steel','Doors','y')
backing(-.52,.52,1.55,'aqua')
for i in range(2):
 for j in range(3):b('Checker',-.25+i*.5,.31+j*.5,.001,.5,.5,.002,'stone' if (i+j)%2 else 'trim','Inferred',0)
frame(.16,.71,-90,[225,249,297]);sign('Exit',-.36,0,2.22,.46,.11)
for x in [-.5,-.22]:rod('Wire',x,0,2.461,.003,.373)
frame(0,1.42,0,[102,144,164,171,188,417])
glass(-3.425,-2.96,False,True);glass(-4.335,-3.425,1)
for i in range(7):glass(-10.35+i*.859285714,-10.35+(i+1)*.859285714,False,True)
sign('Plate',-3.216,.012,1.485,.216,.324);sign('PS9',-4.192,.012,1.71,.194,.091)
sign('Juspay',-3.858,.011,1.51,.47,.181)
for z in [.69,.76,.83]:b('Film',-3.88,.017,z,.867,.002,.031,'etch','Glass')
backing(-10.35,-2.96,2.15)
bench(-4.22,1.62,1.9,'linen')
b('Coffee top',-3.84,.87,.46,.55,.45,.026,'trim','Furniture')
for x in [-4.08,-3.60]:
 for y in [.68,1.06]:rod('Leg',x,y,.226,.015,.45,'trim','Furniture')
rod('Pot',-3.82,.89,.526,.12,.11,'trim','Furniture')
for i in range(11):
 a=2.4*i;b('Foliage',-3.82+.067*math.cos(a),.89+.068*math.sin(a),.64+.04*math.sin(5*a),.055,.054,.145,'leaf','Furniture',0,'sphere')
frame(-5.11,1.42,90,[144,147]);sign('Wayfinding',-.154,0,2.057,.3,.421)
frame(0,0,180,[111,120,135,141,429]);glass(.747,1.93,1,False,True);glass(1.93,3.65,False,False,True)
sign('Iris',2.06,.011,1.51,.224,.122);backing(.63,3.65,2.04,'pattern');bench(1.86,1.61,2.18,'honey');table(2.35,.66)
for i in range(4):
 x=3.95+i*.60
 b('Utility cupboard',x,.045,1.18,.597,.09,2.36,'ivory','Doors')
 for z in [.1,2.14]:
  for j in range(5):b('Louvre',x,-.002,z+.025*j,.257,.005,.011,'walnut')
 b('Latch',x+(-1 if i%2 else 1)*.173,-.006,1.08,.032,.013,.155,'steel')
b('Bulkhead',4.85,.055,2.505,2.4,.11,.29,'chalk','Walls')
wall(6.05,6.74);glass(6.74,7.7,2);glass(7.7,10.35,False,True);backing(6.74,10.35,1.7)
frame(-10.35,.71,90,[144,430]);glass(-.71,-.36);glass(-.36,.57,2);glass(.57,.71);b('Privacy',.105,.014,1.07,.874,.004,1.23,'mist','Glass')
backing(-.71,.71,1.45,'walnut');sign('PS-8',.409,.009,1.61,.21,.087,'blue')
for s in [-1,1]:
 frame(s*.77,-5.54,-90*s,[348,350,351,354])
 l,u=(0,9.46) if s==1 else (-9.46,0)
 for j in range(10):glass(l+j*.946,l+(j+1)*.946,1 if j in [1,5] else 0,j in [4,6],True)
 backing(l,u,1.9,'stone')
 if s==-1:bench(-2.17,1.27,3.84,'yellow');table(-.78,.58)
 else:table(1.24,1.12);ext(1.6,-.165)
 frame(0,-4.14,0,[0,3,6]);glass(min(s*.747,s*1.9),max(s*.747,s*1.9))
 frame(0,-5.54,180,[0,350]);glass(min(s*.77,s*1.9),max(s*.77,s*1.9))
frame(0,-15,180,[350]);glass(-.77,0,0,True);glass(0,.77,0,True)
frame(0,0,0,[30,348,375])
for y in [-.7,-2.56,-4.85]:
 b('Access hatch',.32,y,2.641,.45,.46,.018,'trim','Ceiling')
for x,y in [(-3,.71),(.77,.71),(0,-3.81)]:
 b('Vent',x,y,2.642,.168,.49,.014,'trim','Ceiling')
 for i in range(10):b('Slot',x-.065+i*.014,y,2.633,.006,.44,.006,'black','Ceiling')
rod('Fire sensor',-.32,.35,2.626,.112,.048,'red','Ceiling')
for y in [-2.05,-4.71,-6.91,-8.94,-11.1,-13.4]:lamp(0,y,[6,11,350])
for x in [0,-2.16,-4.32,-6.48,-8.64]:lamp(x,.71,[111,144,417])
# observed furnishings behind crossing
for side in [-1,1]:
 frame(side*1.9,-4.84,-90*side,[0,3,6])
 glass(-.70,.70,False,False,True)
 frame(0,-4.14,0,[0,3,6])
 backing(.75,1.90,1.63,'walnut') if side==1 else backing(-1.90,-.75,1.63,'honey')
 if side==1:
  b('Timber table',1.38,.82,.754,.84,1.05,.07,'walnut','Furniture')
  for x in [1.06,1.7]:
   for y in [.43,1.21]:
    rod('Turned leg',x,y,.36,.076,.72,'walnut','Furniture')
    for z in [.12,.53,.61]:ball('Turned bead',x,y,z,.102,'walnut','Furniture')
 else:bench(-1.36,1.02,.96,'yellow')
frame(0,0,180,[120,429])
for row in range(4):
 for j in range(7):
  rod('Iris motif',.86+j*.37,1.992,.85+row*.37,.255,.01,'stone','Decorations','y')
frame(0,1.42,0,[171,174])
for x in [-3.69,-4.03]:
 ball('Lobby globe',x,.91,2.12,.218,'opal')
 rod('Cord',x,.91,2.43,.008,.44,'black')
frame(2.08,.71,-90,[225,264])
b('Closer',.34,-.032,2.15,.24,.074,.052,'steel')
for j in range(3):b('Hinge',.475,-.013,.31+.76*j,.023,.034,.089,'steel','Doors')
frame(0,.71,90,[297])
sign('Reverse',.36,-.167,2.22,.46,.11,'Reverse')
frame(-10.35,.71,90,[144,430])
for x in [-.33,-.23]:b('Yellow trim',x,.55,1.53,.039,.07,1.74,'yellow','Inferred')
json.dump(S,open('01_Source_Analysis/inventory.json','w'),indent=1)
json.dump(lights,open('03_Geometry/lights.json','w'))
